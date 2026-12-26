import { NextFunction, Request, Response } from "express";
import { AuthenticatedRequest } from "./auth.middleware";
import { hasRole, isStaffRole } from "../utils/route-access";

function guard(allows: (role: unknown) => boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!allows((req as AuthenticatedRequest).user?.role)) {
      return res.status(403).json({ success: false, message: "Not authorized" });
    }
    next();
  };
}

export const requireRoles = (allowed: readonly string[]) =>
  guard((role) => hasRole(role, allowed));

export const requireStaff = guard(isStaffRole);
