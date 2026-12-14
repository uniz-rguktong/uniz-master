import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import {
  listActiveSessions,
  revokeOtherSessions,
  revokeSession,
} from "../utils/session.util";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireUser(
  req: AuthenticatedRequest,
  res: Response,
): { id: string; jti?: string } | null {
  const user = req.user;
  if (!user?.id || user.id === "internal") {
    res.status(401).json({
      code: "AUTH_UNAUTHORIZED",
      message: "Sign in to manage your sessions.",
    });
    return null;
  }
  return { id: user.id, jti: user.jti };
}

export const getSessions = async (req: AuthenticatedRequest, res: Response) => {
  const user = requireUser(req, res);
  if (!user) return;

  try {
    const sessions = await listActiveSessions(
      user.id,
      user.jti,
      req.user?.tokenVersion,
    );
    return res.json({ success: true, data: { sessions } });
  } catch (error) {
    console.error("[AUTH-SESSIONS] list failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to load sessions right now.",
    });
  }
};

export const deleteSession = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = requireUser(req, res);
  if (!user) return;

  const sessionId = String(req.params.id || "").trim();
  if (!UUID_PATTERN.test(sessionId)) {
    return res.status(404).json({
      code: "RESOURCE_NOT_FOUND",
      message: "That session no longer exists.",
    });
  }

  try {
    const result = await revokeSession({
      userId: user.id,
      sessionId,
      currentJti: user.jti,
    });
    if (!result) {
      return res.status(404).json({
        code: "RESOURCE_NOT_FOUND",
        message: "That session no longer exists.",
      });
    }
    return res.json({
      success: true,
      data: { revoked: true, current: result.current },
    });
  } catch (error) {
    console.error("[AUTH-SESSIONS] revoke failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to end that session right now.",
    });
  }
};

export const deleteOtherSessions = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = requireUser(req, res);
  if (!user) return;

  try {
    const revoked = await revokeOtherSessions({
      userId: user.id,
      currentJti: user.jti,
    });
    return res.json({ success: true, data: { revoked } });
  } catch (error) {
    console.error("[AUTH-SESSIONS] revoke-others failed:", error);
    return res.status(500).json({
      code: "INTERNAL_SERVER_ERROR",
      message: "Unable to end the other sessions right now.",
    });
  }
};
