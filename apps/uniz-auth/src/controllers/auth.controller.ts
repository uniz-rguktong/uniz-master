import { Request, Response } from "express";
import axios from "axios";
import { prisma } from "../utils/prisma";
import { signToken, verifyToken } from "../utils/token.util";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { redis } from "../utils/redis.util";
import {
  sendOtpEmail,
  sendLoginNotification,
  sendPasswordChangeNotification,
  resolveProfileEmail,
  resolveStoredMailbox,
} from "../utils/email.util";
import {
  OTP_CHANNEL_EMAIL,
  OTP_EMAIL_MISSING_MESSAGE,
  OTP_TTL_MS,
  chooseOtpEmail,
  deliverEmailOtp,
  isDeliverableEmail,
  isEmailOtpAcceptable,
  maskEmailAddress,
} from "../utils/otp-delivery";
import {
  assessFirstLoginPasswordChange,
  FIRST_LOGIN_EMAIL_MISSING_MESSAGE,
  firstLoginOtpCooldownSeconds,
} from "../utils/first-login-otp";
import {
  comparePassword,
  comparePasswordForUser,
  hashPassword,
  isIssuedPasswordTemplate,
} from "../utils/password.util";
import { ErrorCode } from "../shared/error-codes";
import { sanitizeLog } from "@uniz/shared";
import { UserRole, ADMIN_ROLES } from "../shared/roles.enum";
import {
  accessRole,
  institutionalEmail,
  isValidInternalSecret,
  webadminAssignmentRejection,
} from "@uniz/shared";
import { UAParser } from "ua-parser-js";
import { verifyTurnstileToken } from "../utils/turnstile.util";

function getUserServiceBase(): string {
  const rawUserUrl = (
    process.env.USER_SERVICE_URL || "http://localhost:3002"
  ).trim();
  return rawUserUrl.endsWith("/health") ? rawUserUrl.slice(0, -7) : rawUserUrl;
}

async function resolveUsernameFromEmail(email: string): Promise<string | null> {
  const USER_SERVICE = getUserServiceBase();
  const INTERNAL_SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

  try {
    const res = await axios.get(`${USER_SERVICE}/internal/resolve-login`, {
      params: { email: email.trim().toLowerCase() },
      headers: { "x-internal-secret": INTERNAL_SECRET },
      timeout: 3000,
    });
    if (res.data?.username) {
      return String(res.data.username).trim();
    }
  } catch (e) {
    // Fall through — caller treats unresolved email as invalid credentials
  }
  return null;
}

function inferDepartmentFromUsername(uname: string): string {
  const parts = uname.toUpperCase().split("_");
  const commonBranches = [
    "CSE",
    "ECE",
    "ME",
    "CE",
    "MME",
    "CHEM",
    "EEE",
    "CIVIL",
    "MET",
    "MEC",
  ];
  if (parts.length > 1) {
    const lastPart = parts[parts.length - 1];
    if (commonBranches.includes(lastPart)) return lastPart;
  }
  return "";
}

const DEPARTMENT_LOOKUP_MS = 500;

/** Cap user-service lookup so login is not blocked on slow profile fetches. */
async function resolveDepartmentForLogin(
  normalizedUsername: string,
  role: UserRole,
): Promise<string> {
  const inferred = inferDepartmentFromUsername(normalizedUsername);
  const USER_SERVICE = getUserServiceBase();
  const INTERNAL_SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

  // Department rarely changes per user — cache it so we don't hit user-service
  // on every login. Cache non-empty results for 1h, unknowns briefly.
  const cacheKey = `login:dept:${normalizedUsername}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) return cached;
  } catch {
    /* Redis optional */
  }

  const endpoints =
    role === UserRole.STUDENT
      ? [`student/${normalizedUsername}`]
      : [`faculty/${normalizedUsername}`, `admin/${normalizedUsername}`];

  const lookup = async (): Promise<string> => {
    for (const endpoint of endpoints) {
      try {
        const userRes = await axios.get(`${USER_SERVICE}/admin/${endpoint}`, {
          headers: { "x-internal-secret": INTERNAL_SECRET },
          timeout: DEPARTMENT_LOOKUP_MS,
        });
        const data =
          userRes.data?.student ||
          userRes.data?.faculty ||
          userRes.data?.data ||
          userRes.data;
        const foundDept = data?.department || data?.branch;
        if (foundDept) return foundDept;
      } catch {
        /* try next endpoint */
      }
    }
    return "";
  };

  const fromService = await Promise.race([
    lookup(),
    new Promise<string>((resolve) =>
      setTimeout(() => resolve(""), DEPARTMENT_LOOKUP_MS),
    ),
  ]);

  const resolved = fromService || inferred;
  try {
    // Only cache a resolved department from the service; don't pin a fallback
    // guess for long in case the profile lookup was just slow.
    if (fromService) await redis.setex(cacheKey, 3600, resolved);
  } catch {
    /* Redis optional */
  }
  return resolved;
}

const CAMPUS_MAIL_DOMAIN = "rguktong.ac.in";

function deliveryEmailFor(user: {
  username: string;
  realEmail?: string | null;
}): string {
  return (
    chooseOtpEmail(null, user.username, user.realEmail) ||
    institutionalEmail(user.username)
  );
}

async function clearCredentialCache(id: string, username?: string) {
  try {
    await redis.del(`user:status:${id}`);
    if (username) await redis.del(`otp:email:${username.toUpperCase()}`);
  } catch {
    /* Redis optional */
  }
}

/**
 * Login accepts the credential username, username@rguktong.ac.in, and the
 * stored real mailbox. It does not keep a separate alias for a retired username.
 */
async function findCredentialByIdentifier(identifier: string) {
  const trimmed = String(identifier || "").trim();
  if (!trimmed) return null;

  const direct = await prisma.authCredential.findFirst({
    where: { username: { equals: trimmed, mode: "insensitive" } },
  });
  if (direct) return direct;
  if (!trimmed.includes("@")) return null;

  const lower = trimmed.toLowerCase();
  const at = lower.lastIndexOf("@");
  const local = lower.slice(0, at);
  const domain = lower.slice(at + 1);
  if (domain === CAMPUS_MAIL_DOMAIN && local) {
    const byLocal = await prisma.authCredential.findFirst({
      where: { username: { equals: local, mode: "insensitive" } },
    });
    if (byLocal) return byLocal;
  }

  if (isDeliverableEmail(lower)) {
    const byReal = await prisma.authCredential.findFirst({
      where: { realEmail: { equals: lower, mode: "insensitive" } },
    });
    if (byReal) return byReal;
  }

  const resolved = await resolveUsernameFromEmail(lower);
  if (!resolved) return null;
  return prisma.authCredential.findFirst({
    where: { username: { equals: resolved, mode: "insensitive" } },
  });
}

export const login = async (req: Request, res: Response) => {
  const allowEmailLogin = Boolean((req as any).allowEmailLogin);
  const loginPortal = (req as any).loginPortal as string | undefined;
  const password = req.body.password;
  const captchaToken = req.body.captchaToken;

  const invalidCredentialsMessage = allowEmailLogin
    ? loginPortal === "student"
      ? "Invalid university ID, email, or password"
      : "Invalid staff ID, email, or password"
    : "Invalid username or password";

  // Verify captcha and resolve the account in parallel (Turnstile is the slow step).
  const [isHuman, user] = await Promise.all([
    verifyTurnstileToken(captchaToken, req.ip),
    findCredentialByIdentifier(req.body.username || ""),
  ]);

  if (!isHuman) {
    return res.status(400).json({
      code: "AUTH_CAPTCHA_FAILED",
      message: "Security verification failed. Please try again.",
    });
  }

  try {
    if (!user) {
      return res.status(401).json({
        code: ErrorCode.AUTH_INVALID_CREDENTIALS,
        message: invalidCredentialsMessage,
      });
    }

    if (user.isDisabled) {
      console.warn(
        "[AUTH-LOGIN] ⛔ Login blocked for suspended user: %s",
        user.username,
      );
      return res.status(403).json({
        code: "AUTH_SUSPENDED",
        message:
          "Your account is currently suspended. Please contact the administrator for assistance.",
      });
    }

    const normalizedUsername = user.username.toUpperCase();

    const [isValid, department] = await Promise.all([
      comparePasswordForUser(password, user.passwordHash, user.username),
      resolveDepartmentForLogin(normalizedUsername, user.role as UserRole),
    ]);
    if (!isValid) {
      return res.status(401).json({
        code: ErrorCode.AUTH_INVALID_CREDENTIALS,
        message: invalidCredentialsMessage,
      });
    }

    const email = institutionalEmail(user.username);
    const deliveryEmail = deliveryEmailFor(user);
    const grantedRole = accessRole({
      id: user.id,
      username: user.username,
      role: user.role,
      email,
    });

    const token = signToken({
      id: user.id,
      username: normalizedUsername,
      role: grantedRole as UserRole,
      email,
      department,
      tokenVersion: user.tokenVersion ?? 0,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
    });

    const response: any = {
      success: true,
      token,
      role: grantedRole,
      username: normalizedUsername,
      mustChangePassword: Boolean(user.mustChangePassword),
    };

    if (user.role === UserRole.STUDENT) {
      response.student_token = token;
    } else {
      // All non-student roles (faculty, hod, dean, webadmin, etc.) get admin_token
      // since they all log in via the admin portal
      response.admin_token = token;
    }

    // Parse User-Agent for device info
    const uaString = req.headers["user-agent"];
    const parser = new UAParser(uaString);
    const result = parser.getResult();
    const osName = result.os.name || "Unknown OS";
    const browserName = result.browser.name || "Unknown Browser";
    const deviceInfo = `${browserName} on ${osName}`;

    // Send login notification (Backgrounded for latency optimization)
    sendLoginNotification(
      deliveryEmail,
      normalizedUsername,
      req.ip || "Unknown IP",
      deviceInfo,
    ).catch((err) => {
      console.error("[AUTH] Background login notification failed:", err);
    });

    return res.json(response);
  } catch (error: any) {
    console.error("Login Error:", error);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Unable to login at the moment. Please try again later.",
    });
  }
};

export const studentLogin = async (req: Request, res: Response) => {
  (req as any).allowEmailLogin = true;
  (req as any).loginPortal = "student";
  return login(req, res);
};
export const adminLogin = async (req: Request, res: Response) => {
  (req as any).allowEmailLogin = true;
  (req as any).loginPortal = "admin";
  return login(req, res);
};

export const requestOtp = async (req: Request, res: Response) => {
  const rawIdentifier = String(req.body.username || "").trim();
  const captchaToken = req.body.captchaToken;

  // Cloudflare Turnstile Verification
  const isHuman = await verifyTurnstileToken(captchaToken, req.ip);

  if (!isHuman) {
    return res.status(400).json({
      code: "AUTH_CAPTCHA_FAILED",
      message: "Security verification failed. Please try again.",
    });
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  try {
    const user = await findCredentialByIdentifier(rawIdentifier);
    if (!user) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "User not found",
      });
    }
    const username = user.username;

    const email = await resolveProfileEmail(username, user.realEmail);
    if (!email) {
      return res.status(400).json({
        success: false,
        code: "OTP_EMAIL_MISSING",
        message: OTP_EMAIL_MISSING_MESSAGE,
      });
    }

    await prisma.otpLog.create({
      data: { username, otp, expiresAt, channel: OTP_CHANNEL_EMAIL },
    });

    const delivery = await deliverEmailOtp(
      { email, username, otp },
      sendOtpEmail,
    );
    if (!delivery.ok) {
      return res.status(delivery.status).json({
        success: false,
        code: delivery.code,
        message: delivery.message,
      });
    }

    console.log("[AUTH] OTP email queued for %s.", username);
    return res.json({
      success: true,
      deliveryMethod: "email",
      email: delivery.email,
      message: delivery.message,
    });
  } catch (error) {
    console.error("[AUTH] Security OTP Request Error:", error);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message:
        "Security infrastructure encountered an error. Please try again.",
    });
  }
};

// Resend the active email code. Does not issue a new code or use push.
export const requestOtpEmail = async (req: Request, res: Response) => {
  const rawIdentifier = String(req.body.username || "").trim();

  try {
    const user = await findCredentialByIdentifier(rawIdentifier);
    if (!user) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "User not found",
      });
    }
    const username = user.username;

    // Resend the active email code. Push-issued rows are not eligible.
    const lastOtp = await prisma.otpLog.findFirst({
      where: {
        // username stored already-normalized → exact match uses the index.
        username,
        channel: OTP_CHANNEL_EMAIL,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!lastOtp || !isEmailOtpAcceptable(lastOtp, lastOtp.otp, new Date())) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "No active OTP found. Please request a new one first.",
      });
    }

    // Active OTP session means the user already passed Turnstile on /otp/request.
    // Email resend is rate-limited separately and does not need a fresh captcha.
    const email = await resolveProfileEmail(username, user.realEmail);
    const delivery = await deliverEmailOtp(
      { email, username, otp: lastOtp.otp },
      sendOtpEmail,
    );
    if (!delivery.ok) {
      return res.status(delivery.status).json({
        success: false,
        code: delivery.code,
        message: delivery.message,
      });
    }

    return res.json({
      success: true,
      deliveryMethod: "email",
      email: delivery.email,
      message: delivery.message,
    });
  } catch (error) {
    console.error("[AUTH] OTP Email Request Error:", error);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Unable to send email. Please try again later.",
    });
  }
};

export const verifyOtp = async (req: Request, res: Response) => {
  const { otp } = req.body;
  const rawIdentifier = String(req.body.username || "").trim();
  const user = await findCredentialByIdentifier(rawIdentifier);
  // Unknown accounts use the same 400 as a bad code. Smoke expects 400.
  const username = user?.username || rawIdentifier;

  try {
    const now = new Date();
    const validOtp = await prisma.otpLog.findFirst({
      where: {
        // username is the credential's stored value, so exact match uses the index.
        username,
        otp,
        channel: OTP_CHANNEL_EMAIL,
        expiresAt: { gt: now },
        consumedAt: null,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!validOtp || !isEmailOtpAcceptable(validOtp, otp, now)) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "Invalid or expired OTP",
      });
    }

    await prisma.otpLog.update({
      where: { id: validOtp.id },
      data: { consumedAt: new Date() },
    });

    // Generate a short-lived reset token (5 minutes)
    const resetToken = signToken({
      username: validOtp.username,
      role: "system_reset_intent",
      jti: validOtp.id,
      exp: Math.floor(Date.now() / 1000) + 5 * 60, // 5 minutes validity
    });

    return res.json({ success: true, message: "OTP Verified", resetToken });
  } catch (error) {
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Verification failed due to a server error.",
    });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  const { newPassword, resetToken } = req.body;
  const rawIdentifier = String(req.body.username || "").trim();

  // Validate Reset Token First
  if (!resetToken) {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Reset token missing. Please verify OTP first.",
    });
  }

  // Verify Token
  const decoded = verifyToken(resetToken);

  if (!rawIdentifier) {
    return res
      .status(400)
      .json({ code: "VALIDATION_ERROR", message: "Username is required." });
  }

  const identified = await findCredentialByIdentifier(rawIdentifier);
  if (
    !decoded ||
    !identified ||
    decoded.username.toLowerCase() !== identified.username.toLowerCase() ||
    decoded.role !== "system_reset_intent"
  ) {
    return res.status(403).json({
      code: "AUTH_FORBIDDEN",
      message: "Invalid or expired reset token.",
    });
  }

  // Check if token was already used (Redis Blacklist)
  const jti = decoded.jti;
  if (jti) {
    const isUsed = await redis.get(`blacklist:reset:${jti}`);
    if (isUsed) {
      return res.status(403).json({
        code: "AUTH_FORBIDDEN",
        message: "Reset token has already been used.",
      });
    }
  }

  try {
    const targetUser = identified;

    if (isIssuedPasswordTemplate(newPassword, targetUser.username)) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "Choose a password that is not the issued campus password.",
      });
    }

    const hashedPassword = await hashPassword(newPassword);

    await prisma.authCredential.update({
      where: { id: targetUser.id },
      data: {
        passwordHash: hashedPassword,
        mustChangePassword: false,
        tokenVersion: { increment: 1 },
      },
    });
    await clearCredentialCache(targetUser.id, targetUser.username);

    // Mark token as used in Redis
    if (jti) {
      const now = Math.floor(Date.now() / 1000);
      const ttl = (decoded.exp || now + 300) - now;
      if (ttl > 0) {
        await redis.setex(`blacklist:reset:${jti}`, ttl, "true");
      }
    }

    // Send password change notification email (Backgrounded for latency optimization)
    const email = deliveryEmailFor(targetUser);
    sendPasswordChangeNotification(email, targetUser.username).catch((err) => {
      console.error(
        "[AUTH] Background password change notification failed:",
        err,
      );
    });

    return res.json({ success: true, message: "Password updated" });
  } catch (e) {
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to reset password. Please try again.",
    });
  }
};

export const requestFirstLoginOtp = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user || user.id === "internal") {
    return res.status(401).json({
      code: ErrorCode.AUTH_UNAUTHORIZED,
      message: "Please login to change your password.",
    });
  }

  try {
    const credential = await prisma.authCredential.findUnique({
      where: { id: user.id },
    });
    if (!credential || !credential.mustChangePassword) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "A code is only sent when a new password is required.",
      });
    }

    const email = await resolveStoredMailbox(
      credential.username,
      credential.realEmail,
    );
    if (!email) {
      return res.status(400).json({
        success: false,
        code: "OTP_EMAIL_MISSING",
        message: FIRST_LOGIN_EMAIL_MISSING_MESSAGE,
      });
    }

    const now = new Date();
    const latest = await prisma.otpLog.findFirst({
      where: {
        username: credential.username,
        channel: OTP_CHANNEL_EMAIL,
        consumedAt: null,
      },
      orderBy: { createdAt: "desc" },
    });
    const retryAfterSeconds = firstLoginOtpCooldownSeconds(
      latest?.createdAt,
      now,
    );
    if (retryAfterSeconds > 0) {
      return res.status(429).json({
        success: false,
        code: "OTP_REQUEST_LIMIT",
        message: "Wait a minute before requesting another code.",
        maskedEmail: maskEmailAddress(email),
        retryAfterSeconds,
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
    await prisma.otpLog.create({
      data: {
        username: credential.username,
        otp,
        expiresAt,
        channel: OTP_CHANNEL_EMAIL,
      },
    });
    const delivery = await deliverEmailOtp(
      { email, username: credential.username, otp },
      sendOtpEmail,
    );
    if (!delivery.ok) {
      return res.status(delivery.status).json({
        success: false,
        code: delivery.code,
        message: delivery.message,
      });
    }

    return res.json({
      success: true,
      maskedEmail: delivery.maskedEmail,
      retryAfterSeconds: 60,
      expiresInMinutes: 10,
      message: delivery.message,
    });
  } catch (error) {
    console.error("[AUTH] First-login OTP error");
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Could not send the email code. Please try again.",
    });
  }
};

export const changePassword = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { currentPassword, newPassword, confirmPassword, otp } = req.body;
  const user = req.user;

  if (!user || user.id === "internal") {
    return res.status(401).json({
      code: ErrorCode.AUTH_UNAUTHORIZED,
      message: "Please login to change your password.",
    });
  }

  try {
    const targetUser = await prisma.authCredential.findUnique({
      where: { id: user.id },
    });

    if (!targetUser) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "User account not found.",
      });
    }

    if (confirmPassword !== undefined && confirmPassword !== newPassword) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "New passwords do not match.",
      });
    }
    if (isIssuedPasswordTemplate(newPassword, targetUser.username)) {
      return res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "Choose a password that is not the issued campus password.",
      });
    }

    let firstLoginOtpId: string | null = null;
    if (targetUser.mustChangePassword) {
      const latestOtp = await prisma.otpLog.findFirst({
        where: { username: targetUser.username, channel: OTP_CHANNEL_EMAIL },
        orderBy: { createdAt: "desc" },
      });
      const decision = assessFirstLoginPasswordChange({
        otp,
        row: latestOtp,
        now: new Date(),
        newPassword,
        username: targetUser.username,
      });
      if (!decision.ok) {
        return res.status(400).json({
          code: decision.code,
          message: decision.message,
        });
      }
      firstLoginOtpId = latestOtp?.id ?? null;
    }

    // Verify current password
    // The forced screen has no current-password field: the login just proved it.
    if (currentPassword) {
      const isValid = await comparePasswordForUser(
        currentPassword,
        targetUser.passwordHash,
        targetUser.username,
      );
      if (!isValid) {
        return res.status(401).json({
          code: ErrorCode.AUTH_INVALID_CREDENTIALS,
          message: "Incorrect current password.",
        });
      }
    } else if (!targetUser.mustChangePassword) {
      return res.status(401).json({
        code: ErrorCode.AUTH_INVALID_CREDENTIALS,
        message: "Incorrect current password.",
      });
    }

    const hashedPassword = await hashPassword(newPassword);
    const nextVersion = (targetUser.tokenVersion ?? 0) + 1;

    await prisma.authCredential.update({
      where: { id: targetUser.id },
      data: {
        passwordHash: hashedPassword,
        mustChangePassword: false,
        tokenVersion: nextVersion,
      },
    });
    await clearCredentialCache(targetUser.id, targetUser.username);
    if (firstLoginOtpId) {
      await prisma.otpLog.update({
        where: { id: firstLoginOtpId },
        data: { consumedAt: new Date() },
      });
    }

    const email = institutionalEmail(targetUser.username);
    const grantedRole = accessRole({
      id: targetUser.id,
      username: targetUser.username,
      role: targetUser.role,
      email,
    });
    const token = signToken({
      id: targetUser.id,
      username: targetUser.username.toUpperCase(),
      role: grantedRole as UserRole,
      email,
      department: user.department,
      tokenVersion: nextVersion,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
    });

    // Send password change notification email
    sendPasswordChangeNotification(
      deliveryEmailFor(targetUser),
      targetUser.username,
    ).catch((err) => {
      console.error(
        "[AUTH] Background password change notification failed:",
        err,
      );
    });

    return res.json({
      success: true,
      message: "Password updated successfully",
      mustChangePassword: false,
      token,
    });
  } catch (e) {
    console.error("[AUTH] Change Password Error:", e);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to update password. Please try again.",
    });
  }
};
export const toggleSuspension = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { username, suspended } = req.body;
  const requester = req.user;

  if (
    !requester ||
    (requester.id !== "internal" &&
      !ADMIN_ROLES.includes(String(requester.role)))
  ) {
    return res.status(403).json({
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Access denied. Administrative clearance required.",
    });
  }

  try {
    const targetUser = await prisma.authCredential.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });

    if (!targetUser) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "User not found",
      });
    }

    await prisma.authCredential.update({
      where: { id: targetUser.id },
      data: { isDisabled: suspended },
    });

    // Invalidate/Update Redis cache for immediate effect
    const cacheKey = `user:status:${targetUser.id}`;
    await redis.setex(cacheKey, 600, suspended ? "true" : "false");

    // Log notification (Actual email util could be called here)
    console.log(
      "[AUTH] Student %s suspension status set to: %s",
      sanitizeLog(targetUser.username),
      suspended ? "true" : "false",
    );

    return res.json({
      success: true,
      message: `Suspension status updated to ${suspended}`,
    });
  } catch (e) {
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Operation failed. Please try again later.",
    });
  }
};

export const adminResetPassword = async (req: Request, res: Response) => {
  const { username, password, new_password } = req.body;

  try {
    const user = await prisma.authCredential.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });

    if (!user) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "Account not found.",
      });
    }

    // Verify current password
    const isValid = await comparePassword(password, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({
        code: ErrorCode.AUTH_INVALID_CREDENTIALS,
        message: "Incorrect current password.",
      });
    }

    const hashedPassword = await hashPassword(new_password);
    await prisma.authCredential.update({
      where: { id: user.id },
      data: {
        passwordHash: hashedPassword,
        mustChangePassword: false,
        tokenVersion: { increment: 1 },
      },
    });
    await clearCredentialCache(user.id, user.username);

    // Send password change notification email as a courtesy
    if (!username.startsWith("O") && !username.startsWith("o")) {
      sendPasswordChangeNotification(
        deliveryEmailFor(user),
        user.username,
      ).catch(() => {});
    }

    return res.json({
      success: true,
      message: "Admin password updated successfully",
    });
  } catch (e) {
    console.error("[AUTH] Admin Reset Password Error:", e);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to reset password. Please try again.",
    });
  }
};

export const signup = async (req: Request, res: Response) => {
  const { username, password, role, email } = req.body;
  const isInternal = isValidInternalSecret(req.headers["x-internal-secret"]);

  if (!isInternal) {
    return res.status(403).json({
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Account registration is restricted to internal services.",
    });
  }

  // Credential identity is the username only. webadmin@rguktong.ac.in is an
  // email, not a second username that may hold the webadmin role.
  const assignmentError = webadminAssignmentRejection({ username }, role);
  if (assignmentError) {
    return res.status(403).json({
      code: ErrorCode.AUTH_FORBIDDEN,
      message: assignmentError,
    });
  }

  try {
    const existing = await prisma.authCredential.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });

    if (existing) {
      if (isInternal) {
        // For internal bulk-upload calls: NEVER reset the password of an
        // existing user. Only update the role if it changed.
        // Resetting the password would lock out students who already changed theirs.
        const data: { role?: string; realEmail?: string } = {};
        if (role && role !== existing.role) data.role = role;
        const syncedEmail =
          email && isDeliverableEmail(email)
            ? String(email).trim().toLowerCase()
            : "";
        if (
          syncedEmail &&
          syncedEmail !== String(existing.realEmail || "").toLowerCase()
        ) {
          data.realEmail = syncedEmail;
        }
        if (Object.keys(data).length) {
          await prisma.authCredential.update({
            where: { id: existing.id },
            data,
          });
          await clearCredentialCache(existing.id, existing.username);
        }
        return res.json({
          success: true,
          message: "Credential already exists (skipped password reset)",
          id: existing.id,
        });
      }

      return res.status(409).json({
        code: ErrorCode.VALIDATION_ERROR,
        message: "Username already exists",
      });
    }

    // Only hash the password if we are actually creating a new credential
    const hashedPassword = await hashPassword(password);

    const realEmail =
      email && isDeliverableEmail(email)
        ? String(email).trim().toLowerCase()
        : "";
    const user = await prisma.authCredential.create({
      data: {
        username,
        passwordHash: hashedPassword,
        role: role || UserRole.STUDENT,
        realEmail,
        mustChangePassword:
          String(username || "")
            .trim()
            .toLowerCase() !== "webadmin" &&
          isIssuedPasswordTemplate(password, username),
      },
    });

    // Call User Service to create profile (Backgrounded for latency optimization)
    const userServiceUrl = process.env.USER_SERVICE_URL;
    if (userServiceUrl) {
      const axios = require("axios");
      const SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

      const profilePromise =
        role === "faculty" || role === "teacher" || role === "hod"
          ? axios.post(
              `${userServiceUrl}/faculty/create`,
              {
                username: user.username,
                name: user.username,
                email: email || `${user.username}@rguktong.ac.in`,
                department: "GENERAL",
                designation: "Faculty",
              },
              { headers: { "x-internal-secret": SECRET }, timeout: 5000 },
            )
          : role === "student"
            ? axios.put(
                `${userServiceUrl}/admin/student/${user.username}`,
                {
                  email: email || `${user.username}@rguktong.ac.in`,
                },
                { headers: { "x-internal-secret": SECRET }, timeout: 5000 },
              )
            : Promise.resolve();

      profilePromise.catch((profileErr: any) => {
        console.error(
          "[AUTH] Background profile creation failed:",
          profileErr.message,
        );
      });
    }

    return res.status(201).json({
      success: true,
      data: {
        id: user.id,
        username: user.username,
        role: user.role,
      },
    });
  } catch (error: any) {
    if (error.code === "P2002") {
      return res.status(409).json({
        code: ErrorCode.RESOURCE_ALREADY_EXISTS,
        message: "This username is already taken.",
      });
    }
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Account creation failed. Please try again later.",
    });
  }
};

export const globalAdminResetPassword = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { targetUsername, newPassword } = req.body;
  const requester = req.user;

  // Security Check: Strictly WEBADMIN (and maybe DEAN/DIRECTOR) for this level of access
  const allowedRoles = [UserRole.WEBADMIN, UserRole.DEAN];
  if (!requester || !allowedRoles.includes(requester.role as UserRole)) {
    return res.status(403).json({
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Access denied. High-level administrative clearance required.",
    });
  }

  if (!targetUsername || !newPassword) {
    return res.status(400).json({
      code: ErrorCode.VALIDATION_ERROR,
      message: "Target username and new password are required.",
    });
  }

  try {
    const targetUser = await prisma.authCredential.findFirst({
      where: { username: { equals: targetUsername, mode: "insensitive" } },
    });

    if (!targetUser) {
      return res.status(404).json({
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "User not found in authentication registry.",
      });
    }

    const hashedPassword = await hashPassword(newPassword);

    await prisma.authCredential.update({
      where: { id: targetUser.id },
      data: {
        passwordHash: hashedPassword,
        tokenVersion: { increment: 1 },
        mustChangePassword: isIssuedPasswordTemplate(
          newPassword,
          targetUser.username,
        ),
      },
    });

    // Invalidate status cache to be safe
    await clearCredentialCache(targetUser.id, targetUser.username);

    // Send password change notification email (Silent failure if mail service unavailable)
    sendPasswordChangeNotification(
      deliveryEmailFor(targetUser),
      targetUser.username,
    ).catch((err) => {
      console.error(
        "[AUTH] Background notification failed for %s:",
        targetUser.username,
        err.message,
      );
    });

    console.log(
      "[AUTH] [ADMIN-RESET] Webadmin (%s) reset password for: %s",
      requester.username,
      targetUser.username,
    );

    return res.json({
      success: true,
      message: `Password for ${targetUser.username} has been successfully reset.`,
    });
  } catch (error: any) {
    console.error("[AUTH] Global Admin Reset Error:", error.message);
    return res.status(500).json({
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to perform reset operation.",
    });
  }
};

export const getUserStatus = async (req: Request, res: Response) => {
  if (!isValidInternalSecret(req.headers["x-internal-secret"])) {
    return res.status(403).json({
      success: false,
      message: "Forbidden",
    });
  }

  const { id } = req.params;
  try {
    const user = await prisma.authCredential.findUnique({
      where: { id },
      select: {
        isDisabled: true,
        role: true,
        username: true,
        tokenVersion: true,
        mustChangePassword: true,
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Account not found in auth records.",
      });
    }

    console.log(
      "[AUTH-INTERNAL] Providing status for %s (Disabled: %s)",
      user.username,
      user.isDisabled,
    );

    return res.json({
      success: true,
      data: {
        id,
        username: user.username,
        role: user.role,
        isDisabled: user.isDisabled,
        tokenVersion: user.tokenVersion,
        mustChangePassword: user.mustChangePassword,
      },
    });
  } catch (error: any) {
    console.error(
      "[AUTH-INTERNAL] Error fetching user status for %s:",
      sanitizeLog(id),
      sanitizeLog(error.message),
    );
    return res.status(500).json({
      success: false,
      message: "Internal server error during status verification.",
    });
  }
};

export const deleteUserByUsername = async (req: Request, res: Response) => {
  const internalSecret = req.headers["x-internal-secret"];
  const SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();
  if (internalSecret !== SECRET) {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  const username = String(req.params.username || "").trim();
  if (!username) {
    return res
      .status(400)
      .json({ success: false, message: "Username required" });
  }

  try {
    const existing = await prisma.authCredential.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });

    if (!existing) {
      return res.json({
        success: true,
        message: "No auth record found",
        deleted: false,
      });
    }

    await prisma.otpLog.deleteMany({
      where: { username: { equals: existing.username, mode: "insensitive" } },
    });
    await prisma.authCredential.delete({ where: { id: existing.id } });

    return res.json({
      success: true,
      message: "Auth credential deleted",
      deleted: true,
      username: existing.username,
    });
  } catch (error: any) {
    console.error(
      "[AUTH-INTERNAL] Delete user failed for %s:",
      sanitizeLog(username),
      sanitizeLog(error.message),
    );
    return res.status(500).json({
      success: false,
      message: "Failed to delete auth credential",
    });
  }
};
