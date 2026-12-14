import { redis } from "./redis.util";

/**
 * Short-lived WebAuthn challenges. Redis is shared across replicas; the
 * in-memory map keeps local development (and a Redis blip) working.
 */
const memory = new Map<string, { value: string; expiresAt: number }>();
const CHALLENGE_TTL_SECONDS = 5 * 60;

function pruneMemory(now: number) {
  for (const [key, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(key);
  }
}

export async function storeChallenge(
  key: string,
  value: string,
  ttlSeconds: number = CHALLENGE_TTL_SECONDS,
): Promise<void> {
  const now = Date.now();
  pruneMemory(now);
  memory.set(key, { value, expiresAt: now + ttlSeconds * 1000 });
  try {
    await redis.setex(key, ttlSeconds, value);
  } catch {
    /* memory fallback already written */
  }
}

/** Read once. A consumed challenge can never be replayed. */
export async function takeChallenge(key: string): Promise<string | null> {
  const fallback = memory.get(key);
  memory.delete(key);

  try {
    const value = await redis.get(key);
    if (value) {
      await redis.del(key).catch(() => undefined);
      return value;
    }
  } catch {
    /* fall back to memory */
  }

  if (fallback && fallback.expiresAt > Date.now()) return fallback.value;
  return null;
}

export function registrationChallengeKey(userId: string): string {
  return `passkey:register:${userId}`;
}

export function loginChallengeKey(challenge: string): string {
  return `passkey:login:${challenge}`;
}

export const PASSKEY_CHALLENGE_TTL_SECONDS = CHALLENGE_TTL_SECONDS;
