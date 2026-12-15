import { Router, Request, Response } from "express";
import {
  login,
  studentLogin,
  adminLogin,
  requestOtp,
  requestOtpEmail,
  resetPassword,
  verifyOtp,
  signup,
  toggleSuspension,
  getUserStatus,
  changePassword,
  requestFirstLoginOtp,
  adminResetPassword,
  globalAdminResetPassword,
  deleteUserByUsername,
} from "../controllers/auth.controller";
import {
  rateLimiter,
  otpRequestLimiter,
  otpEmailLimiter,
  otpHourLimiter,
} from "../middlewares/ratelimit.middleware";
import { routerRateLimiter } from "../middlewares/router-limiter";
import { authMiddleware } from "../middlewares/auth.middleware";
import { validateRequest } from "../middlewares/validation.middleware";
import { z } from "zod";
import {
  deleteOtherSessions,
  deleteSession,
  getSessions,
} from "../controllers/session.controller";
import {
  authenticationOptions,
  deletePasskey,
  listPasskeys,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from "../controllers/passkey.controller";

const router = Router();
router.use(routerRateLimiter);

const LoginSchema = z.object({
  username: z.string(),
  password: z.string(),
});

const OtpRequestSchema = z.object({
  username: z.string(),
});

const OtpVerifySchema = z.object({
  username: z.string(),
  otp: z.string().length(6),
});

const PasswordResetSchema = z.object({
  username: z.string(),
  resetToken: z.string(),
  newPassword: z.string().min(6),
});

const PasswordChangeSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8),
  confirmPassword: z.string().optional(),
  otp: z.string().length(6).optional(),
});

const AdminResetPasswordSchema = z.object({
  username: z.string(),
  password: z.string(),
  new_password: z.string().min(6),
});

const SignupSchema = z.object({
  username: z.string(),
  password: z.string().min(6),
  role: z.string().default("student"),
  email: z.string().email().optional(),
});

const GlobalAdminResetSchema = z.object({
  targetUsername: z.string(),
  newPassword: z.string().min(6),
});

const PasskeyResponseSchema = z.object({
  response: z.any(),
  label: z.string().max(40).optional(),
});

router.post("/login", rateLimiter, validateRequest(LoginSchema), login); // Keep for compatibility if needed, but better to use specific ones
router.post(
  "/login/student",
  rateLimiter,
  validateRequest(LoginSchema),
  studentLogin,
);
router.post(
  "/login/admin",
  rateLimiter,
  validateRequest(LoginSchema),
  adminLogin,
);
router.post("/signup", validateRequest(SignupSchema), signup);
router.post(
  "/otp/request",
  otpHourLimiter,
  otpRequestLimiter,
  validateRequest(OtpRequestSchema),
  requestOtp,
);
router.post(
  "/otp/request-email",
  otpHourLimiter,
  otpEmailLimiter,
  validateRequest(OtpRequestSchema),
  requestOtpEmail,
);
router.post(
  "/otp/verify",
  rateLimiter,
  validateRequest(OtpVerifySchema),
  verifyOtp,
);
router.post(
  "/password/reset",
  rateLimiter,
  validateRequest(PasswordResetSchema),
  resetPassword,
);
function bindSessionUsername(req: Request, _res: Response, next: () => void) {
  const username = (req as { user?: { username?: string } }).user?.username;
  if (username) {
    req.body = { ...(req.body || {}), username };
  }
  next();
}

router.post(
  "/password/change/otp",
  authMiddleware,
  bindSessionUsername,
  otpHourLimiter,
  otpRequestLimiter,
  requestFirstLoginOtp,
);
router.post(
  "/password/change",
  authMiddleware,
  // Caps guesses at the first-login email code per account.
  bindSessionUsername,
  rateLimiter,
  validateRequest(PasswordChangeSchema),
  changePassword,
);
router.post(
  "/admin/reset-password",
  rateLimiter,
  validateRequest(AdminResetPasswordSchema),
  adminResetPassword,
);
router.post(
  "/admin/global-reset-password",
  authMiddleware,
  validateRequest(GlobalAdminResetSchema),
  globalAdminResetPassword,
);
router.post("/admin/suspend", authMiddleware, toggleSuspension);

// Account security: signed-in devices and optional passkeys.
router.get("/sessions", authMiddleware, getSessions);
router.post("/sessions/revoke-others", authMiddleware, deleteOtherSessions);
router.delete("/sessions/:id", authMiddleware, deleteSession);

router.get("/passkeys", authMiddleware, listPasskeys);
router.post(
  "/passkeys/registration/options",
  authMiddleware,
  registrationOptions,
);
router.post(
  "/passkeys/registration/verify",
  authMiddleware,
  validateRequest(PasskeyResponseSchema),
  verifyRegistration,
);
router.delete("/passkeys/:id", authMiddleware, deletePasskey);
router.post(
  "/passkeys/authentication/options",
  rateLimiter,
  authenticationOptions,
);
router.post(
  "/passkeys/authentication/verify",
  rateLimiter,
  validateRequest(PasskeyResponseSchema),
  verifyAuthentication,
);

router.post("/logout", (req: Request, res: Response) => {
  res.json({ success: true });
});

router.get("/internal/user/status/:id", getUserStatus);
router.delete("/internal/user/:username", deleteUserByUsername);

export default router;
