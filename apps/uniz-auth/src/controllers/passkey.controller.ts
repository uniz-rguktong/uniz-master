import { Response } from "express";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { accessRole, institutionalEmail } from "@uniz/shared";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { prisma } from "../utils/prisma";
import { UserRole } from "../shared/roles.enum";
import {
  PASSKEY_ORIGINS,
  PASSKEY_RP_ID,
  PASSKEY_RP_NAME,
} from "../utils/passkey-config.util";
import {
  loginChallengeKey,
  PASSKEY_CHALLENGE_TTL_SECONDS,
  registrationChallengeKey,
  storeChallenge,
  takeChallenge,
} from "../utils/challenge-store.util";
import { resolveDepartmentForLogin } from "../utils/department.util";
import { loginResponsePayload } from "../utils/login-response.util";
import { chooseOtpEmail } from "../utils/otp-delivery";
import { sendLoginNotification } from "../utils/email.util";
import {
  describeUserAgent,
  startLoginSession,
  type SessionUser,
} from "../utils/session.util";

const MAX_PASSKEYS_PER_USER = 10;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERIFICATION_FAILED = {
  code: "PASSKEY_VERIFICATION_FAILED",
  message:
    "That passkey could not be verified. Try again or use your password.",
};

function splitTransports(value?: string | null): AuthenticatorTransportFuture[] {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean) as AuthenticatorTransportFuture[];
}

function cleanLabel(value: unknown, fallback: string): string {
  const text = String(value || "")
    .replace(/[^\p{L}\p{N} ._()·-]/gu, "")
    .trim()
    .slice(0, 40);
  return text || fallback;
}

function requireUserId(req: AuthenticatedRequest, res: Response) {
  const id = req.user?.id;
  if (!id || id === "internal") {
    res.status(401).json({
      code: "AUTH_UNAUTHORIZED",
      message: "Sign in to manage passkeys.",
    });
    return null;
  }
  return id;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

/** Pull the challenge out of clientDataJSON so the verify call can look it up. */
function challengeFromAuthenticationResponse(
  response: AuthenticationResponseJSON,
): string | null {
  try {
    const clientData = decodeClientDataJSON(response.response.clientDataJSON);
    return typeof clientData.challenge === "string"
      ? clientData.challenge
      : null;
  } catch {
    return null;
  }
}

export const listPasskeys = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const userId = requireUserId(req, res);
  if (!userId) return;

  try {
    const rows = await prisma.authPasskey.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        label: true,
        deviceType: true,
        backedUp: true,
        createdAt: true,
        lastUsedAt: true,
      },
    });
    return res.json({
      success: true,
      data: {
        passkeys: rows.map((row) => ({
          id: row.id,
          label: row.label,
          deviceType: row.deviceType,
          backedUp: row.backedUp,
          createdAt: row.createdAt.toISOString(),
          lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        })),
      },
    });
  } catch (error) {
    console.error("[PASSKEYS] list failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to load passkeys right now.",
    });
  }
};

export const registrationOptions = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const userId = requireUserId(req, res);
  if (!userId) return;

  try {
    const user = await prisma.authCredential.findUnique({
      where: { id: userId },
      select: { id: true, username: true },
    });
    if (!user) {
      return res.status(404).json({
        code: "RESOURCE_NOT_FOUND",
        message: "Account not found.",
      });
    }

    const existing = await prisma.authPasskey.findMany({
      where: { userId },
      select: { credentialId: true, transports: true },
    });
    if (existing.length >= MAX_PASSKEYS_PER_USER) {
      return res.status(409).json({
        code: "PASSKEY_LIMIT_REACHED",
        message: `You can add up to ${MAX_PASSKEYS_PER_USER} passkeys. Remove one first.`,
      });
    }

    const options = await generateRegistrationOptions({
      rpName: PASSKEY_RP_NAME,
      rpID: PASSKEY_RP_ID,
      userID: new TextEncoder().encode(user.id),
      userName: user.username,
      userDisplayName: user.username,
      attestationType: "none",
      excludeCredentials: existing.map((row) => ({
        id: row.credentialId,
        transports: splitTransports(row.transports),
      })),
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
    });

    await storeChallenge(
      registrationChallengeKey(userId),
      options.challenge,
      PASSKEY_CHALLENGE_TTL_SECONDS,
    );

    return res.json({ success: true, data: { options } });
  } catch (error) {
    console.error("[PASSKEYS] registration options failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to start passkey setup right now.",
    });
  }
};

export const verifyRegistration = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const response = req.body?.response as RegistrationResponseJSON | undefined;
  if (!isObject(response) || typeof response.id !== "string") {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Passkey response is required.",
    });
  }

  const challenge = await takeChallenge(registrationChallengeKey(userId));
  if (!challenge) {
    return res.status(400).json({
      code: "PASSKEY_CHALLENGE_EXPIRED",
      message: "Passkey setup expired. Start again.",
    });
  }

  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: PASSKEY_ORIGINS,
      expectedRPID: PASSKEY_RP_ID,
      requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json(VERIFICATION_FAILED);
    }

    const { credential, credentialDeviceType, credentialBackedUp } =
      verification.registrationInfo;
    const user = await prisma.authCredential.findUnique({
      where: { id: userId },
      select: { username: true },
    });
    if (!user) {
      return res.status(404).json({
        code: "RESOURCE_NOT_FOUND",
        message: "Account not found.",
      });
    }

    const count = await prisma.authPasskey.count({ where: { userId } });
    const fallbackLabel = `Passkey ${count + 1} · ${describeUserAgent(req.headers["user-agent"]).browser}`;
    const label = cleanLabel(req.body?.label, fallbackLabel);

    await prisma.authPasskey.create({
      data: {
        credentialId: credential.id,
        userId,
        username: user.username.toUpperCase(),
        publicKey: Buffer.from(credential.publicKey),
        counter: BigInt(credential.counter),
        transports: (response.response?.transports || []).join(","),
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        label,
      },
    });

    return res.status(201).json({
      success: true,
      data: { registered: true, label },
    });
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({
        code: "PASSKEY_ALREADY_REGISTERED",
        message: "This passkey is already registered to your account.",
      });
    }
    console.warn(
      "[PASSKEYS] registration verification failed:",
      error?.message || error,
    );
    return res.status(400).json(VERIFICATION_FAILED);
  }
};

export const deletePasskey = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const userId = requireUserId(req, res);
  if (!userId) return;

  const passkeyId = String(req.params.id || "").trim();
  if (!UUID_PATTERN.test(passkeyId)) {
    return res.status(404).json({
      code: "RESOURCE_NOT_FOUND",
      message: "That passkey no longer exists.",
    });
  }

  try {
    const result = await prisma.authPasskey.deleteMany({
      where: { id: passkeyId, userId },
    });
    if (result.count === 0) {
      return res.status(404).json({
        code: "RESOURCE_NOT_FOUND",
        message: "That passkey no longer exists.",
      });
    }
    return res.json({ success: true, data: { deleted: true } });
  } catch (error) {
    console.error("[PASSKEYS] delete failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to remove that passkey right now.",
    });
  }
};

export const authenticationOptions = async (
  _req: AuthenticatedRequest,
  res: Response,
) => {
  try {
    // No allowCredentials: discoverable credentials pick the account on the
    // device, so sign-in works without typing a username first.
    const options = await generateAuthenticationOptions({
      rpID: PASSKEY_RP_ID,
      userVerification: "required",
    });
    await storeChallenge(
      loginChallengeKey(options.challenge),
      "1",
      PASSKEY_CHALLENGE_TTL_SECONDS,
    );
    return res.json({ success: true, data: { options } });
  } catch (error) {
    console.error("[PASSKEYS] authentication options failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to start passkey sign-in right now.",
    });
  }
};

export const verifyAuthentication = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const response = req.body?.response as AuthenticationResponseJSON | undefined;
  if (!isObject(response) || typeof response.id !== "string") {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Passkey response is required.",
    });
  }

  const challenge = challengeFromAuthenticationResponse(response);
  if (!challenge) {
    return res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Passkey response is invalid.",
    });
  }

  const stored = await takeChallenge(loginChallengeKey(challenge));
  if (!stored) {
    return res.status(400).json({
      code: "PASSKEY_CHALLENGE_EXPIRED",
      message: "Passkey sign-in expired. Try again.",
    });
  }

  try {
    const passkey = await prisma.authPasskey.findUnique({
      where: { credentialId: response.id },
    });
    if (!passkey) {
      return res.status(401).json({
        code: "AUTH_INVALID_CREDENTIALS",
        message: "This passkey is not registered. Sign in with your password.",
      });
    }

    const user = await prisma.authCredential.findUnique({
      where: { id: passkey.userId },
    });
    if (!user) {
      return res.status(401).json({
        code: "AUTH_INVALID_CREDENTIALS",
        message: "This passkey is not registered. Sign in with your password.",
      });
    }
    if (user.isDisabled) {
      return res.status(403).json({
        code: "AUTH_SUSPENDED",
        message:
          "Your account is currently suspended. Please contact the administrator for assistance.",
      });
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: PASSKEY_ORIGINS,
      expectedRPID: PASSKEY_RP_ID,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: splitTransports(passkey.transports),
      },
    });
    if (!verification.verified) {
      return res.status(401).json(VERIFICATION_FAILED);
    }

    await prisma.authPasskey.update({
      where: { id: passkey.id },
      data: {
        counter: BigInt(verification.authenticationInfo.newCounter),
        lastUsedAt: new Date(),
      },
    });

    const normalizedUsername = user.username.toUpperCase();
    const email = institutionalEmail(user.username);
    const grantedRole = accessRole({
      id: user.id,
      username: user.username,
      role: user.role,
      email,
    });
    const department = await resolveDepartmentForLogin(
      normalizedUsername,
      user.role as UserRole,
    );
    const sessionUser: SessionUser = {
      id: user.id,
      username: normalizedUsername,
      role: grantedRole,
      tokenVersion: user.tokenVersion,
    };
    const { token } = await startLoginSession({
      user: sessionUser,
      claims: { email, department },
      req: req as any,
    });

    const deliveryEmail =
      chooseOtpEmail(null, user.username, user.realEmail) ||
      institutionalEmail(user.username);
    sendLoginNotification(
      deliveryEmail,
      normalizedUsername,
      req.ip || "Unknown IP",
      describeUserAgent(req.headers["user-agent"]).device,
    ).catch((error) => {
      console.error("[PASSKEYS] login notification failed:", error);
    });

    return res.json(
      loginResponsePayload({
        token,
        role: grantedRole,
        username: normalizedUsername,
        mustChangePassword: Boolean(user.mustChangePassword),
        isStudent: user.role === UserRole.STUDENT,
      }),
    );
  } catch (error: any) {
    console.warn(
      "[PASSKEYS] authentication verification failed:",
      error?.message || error,
    );
    return res.status(401).json(VERIFICATION_FAILED);
  }
};
