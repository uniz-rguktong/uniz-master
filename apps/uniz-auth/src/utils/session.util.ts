import { randomUUID } from "crypto";
import type { Request } from "express";
import { UAParser } from "ua-parser-js";
import {
  sessionRevocationKey,
  sessionRevocationTtlSeconds,
} from "@uniz/shared";
import { prisma } from "./prisma";
import { redis } from "./redis.util";
import { signToken } from "./token.util";

/** Matches the 7-day JWT lifetime in token.util. */
export const LOGIN_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const TOUCH_INTERVAL_SECONDS = 5 * 60;

export type SessionUser = {
  id: string;
  username: string;
  role: string;
  tokenVersion?: number | null;
};

export function describeUserAgent(userAgent?: string | null): {
  device: string;
  browser: string;
  os: string;
} {
  const result = new UAParser(userAgent || "").getResult();
  const browser = result.browser.name || "Unknown browser";
  const os = result.os.name || "Unknown device";
  return { device: `${browser} on ${os}`, browser, os };
}

function normalizeIp(value?: string | null): string {
  const ip = String(value || "").trim();
  if (!ip) return "";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

/**
 * Mint the JWT and register the session in one step. The registry row is
 * written before the token leaves the service, so a revoked session always
 * has a row to resolve.
 */
export async function startLoginSession(input: {
  user: SessionUser;
  claims?: { email?: string; department?: string };
  req: Request;
}): Promise<{ token: string; expiresAt: Date }> {
  const { user, claims, req } = input;
  const jti = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const exp = now + LOGIN_SESSION_TTL_SECONDS;
  const expiresAt = new Date(exp * 1000);
  const username = user.username.toUpperCase();
  const userAgent = String(req.headers["user-agent"] || "").slice(0, 500);
  const { device } = describeUserAgent(userAgent);

  await prisma.authSession.create({
    data: {
      jti,
      userId: user.id,
      username,
      role: user.role,
      userAgent,
      device,
      ip: normalizeIp(req.ip),
      tokenVersion: user.tokenVersion ?? 0,
      expiresAt,
    },
  });

  const token = signToken({
    id: user.id,
    username,
    role: user.role as any,
    email: claims?.email,
    department: claims?.department,
    tokenVersion: user.tokenVersion ?? 0,
    jti,
    iat: now,
    exp,
  });

  return { token, expiresAt };
}

export async function isSessionRevoked(jti?: string | null): Promise<boolean> {
  if (!jti) return false;
  try {
    return Boolean(await redis.get(sessionRevocationKey(jti)));
  } catch {
    // Redis outage must not take authentication down; tokenVersion remains
    // the global revocation path.
    return false;
  }
}

/** Mark a revoked session so every service can reject it without a DB read. */
export async function markSessionRevoked(
  jti: string,
  expiresAt: Date,
): Promise<void> {
  const ttl = sessionRevocationTtlSeconds(
    Math.floor(expiresAt.getTime() / 1000),
  );
  if (ttl <= 0) return;
  try {
    await redis.setex(sessionRevocationKey(jti), ttl, "1");
  } catch {
    /* Redis optional — the DB row still blocks auth-service calls. */
  }
}

export type ActiveSession = {
  id: string;
  device: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
};

export async function listActiveSessions(
  userId: string,
  currentJti?: string | null,
  currentTokenVersion?: number | null,
): Promise<ActiveSession[]> {
  const now = new Date();
  const rows = await prisma.authSession.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: now },
      tokenVersion: Number.isFinite(currentTokenVersion)
        ? Number(currentTokenVersion)
        : 0,
    },
    orderBy: { lastSeenAt: "desc" },
    take: 100,
  });

  const current = currentJti
    ? rows.find((row) => row.jti === currentJti)
    : undefined;
  if (
    current &&
    Date.now() - current.lastSeenAt.getTime() > TOUCH_INTERVAL_SECONDS * 1000
  ) {
    current.lastSeenAt = now;
    await prisma.authSession
      .update({ where: { id: current.id }, data: { lastSeenAt: now } })
      .catch(() => undefined);
  }

  return rows.map((row) => ({
    id: row.id,
    device: row.device || "Unknown device",
    ip: row.ip,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    current: Boolean(currentJti && row.jti === currentJti),
  }));
}

export async function revokeSession(input: {
  userId: string;
  sessionId: string;
  currentJti?: string | null;
}): Promise<{ current: boolean } | null> {
  const row = await prisma.authSession.findFirst({
    where: { id: input.sessionId, userId: input.userId },
  });
  if (!row) return null;

  if (!row.revokedAt) {
    await prisma.authSession.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
    await markSessionRevoked(row.jti, row.expiresAt);
  }
  return { current: Boolean(input.currentJti && row.jti === input.currentJti) };
}

export async function revokeOtherSessions(input: {
  userId: string;
  currentJti?: string | null;
}): Promise<number> {
  const rows = await prisma.authSession.findMany({
    where: {
      userId: input.userId,
      revokedAt: null,
      jti: input.currentJti ? { not: input.currentJti } : undefined,
    },
    select: { jti: true, expiresAt: true },
  });
  if (rows.length === 0) return 0;

  await prisma.authSession.updateMany({
    where: {
      userId: input.userId,
      revokedAt: null,
      jti: { in: rows.map((row) => row.jti) },
    },
    data: { revokedAt: new Date() },
  });
  await Promise.all(
    rows.map((row) => markSessionRevoked(row.jti, row.expiresAt)),
  );
  return rows.length;
}
