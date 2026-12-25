import { Request, Response } from "express";
import { prisma } from "../utils/prisma";
import { redis } from "../utils/redis.util";
import {
  CMS_PUBLIC_CACHE_TTL_SEC,
  publicBannersCacheKey,
  publicNotificationsCacheKey,
} from "../utils/cms-cache.util";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { accessRole } from "@uniz/shared";
import { UserRole } from "../shared/roles.enum";
import { ErrorCode } from "../shared/error-codes";

/**
 * PUBLIC ENDPOINTS
 */

function publicReadCacheControl(req: Request): string {
  const authorization = String(req.headers.authorization || "").trim();
  const cookie = String(req.headers.cookie || "").trim();
  if (authorization || cookie) return "private, no-store";
  return "public, max-age=0, s-maxage=10, stale-while-revalidate=60";
}

function setPublicReadCache(req: Request, res: Response): void {
  res.setHeader("Cache-Control", publicReadCacheControl(req));
  res.setHeader("Vary", "Authorization, Cookie");
}

// Consolidated public banners
export const getPublicBanners = async (req: Request, res: Response) => {
  try {
    setPublicReadCache(req, res);

    const cacheKey = publicBannersCacheKey();
    const cached = await redis.get(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const banners = await prisma.banner.findMany({
      where: { isVisible: true },
      orderBy: { createdAt: "desc" },
    });
    const payload = { success: true, banners };
    await redis.setex(
      cacheKey,
      CMS_PUBLIC_CACHE_TTL_SEC,
      JSON.stringify(payload),
    );
    return res.json(payload);
  } catch (e) {
    console.error("[CMS-Public-Error] Failed to fetch banners:", e);
    // Fail-safe: Return empty array so landing page doesn't crash
    // Portal and landing already fall back when the response is not OK.
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch banners" });
  }
};

// Consolidated notifications (Updates only, Tenders removed)
export const getPublicNotifications = async (req: Request, res: Response) => {
  try {
    setPublicReadCache(req, res);

    const cacheKey = publicNotificationsCacheKey();
    const cached = await redis.get(cacheKey);
    if (cached) {
      return res.json(JSON.parse(cached));
    }

    const updates = await prisma.publicNotification.findMany({
      where: { isVisible: true },
      orderBy: { createdAt: "desc" },
    });

    const payload = {
      success: true,
      notifications: { updates, tenders: [] },
    };
    await redis.setex(
      cacheKey,
      CMS_PUBLIC_CACHE_TTL_SEC,
      JSON.stringify(payload),
    );
    return res.json(payload);
  } catch (e) {
    console.error("[CMS-Public-Error] Failed to fetch notifications:", e);
    // Fail-safe: Return empty structure
    // Portal and landing already fall back when the response is not OK.
    return res.status(500).json({
      success: false,
      message: "Failed to fetch notifications",
    });
  }
};

/**
 * ADMIN ENDPOINTS (Restricted via RBAC)
 */

const CMS_ALLOWED_ROLES = [UserRole.WEBADMIN, UserRole.DEAN, UserRole.DIRECTOR];

function hasCmsAccess(user?: {
  id?: string;
  role?: string;
  username?: string;
  email?: string | null;
}): boolean {
  if (!user) return false;
  const role = accessRole(user);
  return CMS_ALLOWED_ROLES.includes(role as UserRole);
}

// Banners
export const getAdminBanners = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  try {
    const banners = await prisma.banner.findMany({
      orderBy: { createdAt: "desc" },
    });
    return res.json({ success: true, banners });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const createBanner = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const { title, text, imageUrl, isVisible } = req.body;
  try {
    const banner = await prisma.banner.create({
      data: { title, text, imageUrl, isVisible: isVisible ?? true },
    });
    return res.json({ success: true, banner });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const updateBanner = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const id = String(req.params.id || "").trim();
  try {
    const banner = await prisma.banner.update({
      where: { id },
      data: req.body,
    });
    return res.json({ success: true, banner });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const deleteBanner = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const id = String(req.params.id || "").trim();
  try {
    await prisma.banner.delete({ where: { id } });
    return res.json({ success: true });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

// Notifications (Updates)
// Notifications (Updates)
export const createUpdate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const { title, content, link, isVisible } = req.body;
  try {
    const update = await prisma.publicNotification.create({
      data: { title, content, link, isVisible: isVisible ?? true },
    });
    return res.json({ success: true, update });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const updateUpdate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const id = String(req.params.id || "").trim();
  try {
    const update = await prisma.publicNotification.update({
      where: { id },
      data: req.body,
    });
    return res.json({ success: true, update });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const deleteUpdate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const id = String(req.params.id || "").trim();
  try {
    await prisma.publicNotification.delete({ where: { id } });
    return res.json({ success: true });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

// Tenders
export const createTender = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const { title, description, pdfUrl, deadline, isVisible } = req.body;
  try {
    const tender = await prisma.tender.create({
      data: {
        title,
        description,
        pdfUrl,
        deadline: deadline ? new Date(deadline) : null,
        isVisible: isVisible ?? true,
      },
    });
    return res.json({ success: true, tender });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

// Toggle Visibility (Generic for any CMS item)
export const toggleVisibility = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!hasCmsAccess(req.user))
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN });
  const type = String(req.params.type || "").trim();
  const id = String(req.params.id || "").trim();
  const { isVisible } = req.body;

  try {
    let updated;
    if (type === "banner") {
      updated = await prisma.banner.update({
        where: { id },
        data: { isVisible },
      });
    } else if (type === "update") {
      updated = await prisma.publicNotification.update({
        where: { id },
        data: { isVisible },
      });
    } else if (type === "tender") {
      updated = await prisma.tender.update({
        where: { id },
        data: { isVisible },
      });
    } else {
      return res.status(400).json({ success: false, message: "Invalid type" });
    }
    return res.json({ success: true, data: updated });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};
