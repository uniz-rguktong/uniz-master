import { randomUUID } from "crypto";
import * as webpush from "web-push";
import { sanitizeLog } from "@uniz/shared";
import prisma from "../utils/prisma.util";
import { createInboxEntry } from "./inbox.service";

const publicVapidKey = process.env.VAPID_PUBLIC_KEY;
const privateVapidKey = process.env.VAPID_PRIVATE_KEY;

if (!publicVapidKey || !privateVapidKey) {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.UNIZ_LOCAL_COMPOSE !== "true"
  ) {
    throw new Error("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are required");
  }
  console.warn(
    "[Push] VAPID keys missing — push notifications disabled in dev",
  );
} else {
  webpush.setVapidDetails(
    "mailto:admin@uniz.rguktong.in",
    publicVapidKey,
    privateVapidKey,
  );
}

export { publicVapidKey };

async function persistInboxAndPath(
  username: string,
  payload: {
    title: string;
    body: string;
    data?: Record<string, unknown>;
    rawBody?: boolean;
  },
): Promise<{ notificationId?: string; path: string }> {
  try {
    const type = String(payload.data?.type || "GENERIC");
    // Pre-generate the id so we can set the final path in the initial insert —
    // one write instead of insert + update.
    const id = randomUUID();
    const path = `/notifications?n=${id}`;
    const entry = await createInboxEntry(username, {
      id,
      title: payload.title,
      body: payload.rawBody
        ? payload.body
        : `Dear ${payload.data?.name || username},\n\n${payload.body}`,
      type,
      path,
    });
    return { notificationId: entry.id, path };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      "[Push] Inbox persist failed for %s: %s",
      sanitizeLog(username),
      sanitizeLog(message),
    );
    return { path: "/notifications" };
  }
}

export const sendWebPush = async (
  username: string,
  payload: {
    title: string;
    body: string;
    data?: Record<string, unknown>;
    name?: string;
    image?: string;
    rawBody?: boolean;
  },
): Promise<number> => {
  if (!publicVapidKey || !privateVapidKey) return 0;

  try {
    const subscriptions = await prisma.pushSubscription.findMany({
      where: { username: { equals: username, mode: "insensitive" } },
      orderBy: { updatedAt: "desc" },
      take: 3,
    });

    if (subscriptions.length === 0) return 0;

    const recipientName = payload.name || username;
    const { notificationId, path } = await persistInboxAndPath(username, {
      ...payload,
      data: { ...payload.data, name: recipientName },
    });

    const pushPayload = JSON.stringify({
      title: payload.title,
      body: payload.rawBody
        ? payload.body
        : `Dear ${recipientName},\n\n${payload.body}`,
      image: payload.image,
      icon: "/assets/ongole_logo.png",
      badge: "/assets/ongole_logo.png",
      tag:
        (payload.data?.tag as string) ||
        `uniz-${username}-${notificationId || Date.now()}`,
      data: {
        ...(payload.data || {}),
        notificationId,
        path,
        type: payload.data?.type || "GENERIC",
      },
    });

    const results = await Promise.allSettled(
      subscriptions.map(
        async (sub: { endpoint: string; p256dh: string; auth: string }) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              pushPayload,
              { TTL: 86400, urgency: "high" },
            );
          } catch (pushErr: any) {
            const statusCode = pushErr.statusCode || pushErr.status;
            if (statusCode === 410 || statusCode === 404) {
              await prisma.pushSubscription.delete({
                where: { endpoint: sub.endpoint },
              });
            } else {
              throw pushErr;
            }
          }
        },
      ),
    );

    return results.filter((r) => r.status === "fulfilled").length;
  } catch (err: any) {
    console.error(
      "[Push] Error for %s: %s",
      sanitizeLog(username),
      sanitizeLog(err.message),
    );
    return 0;
  }
};
