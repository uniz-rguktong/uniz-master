-- Session registry: one row per sign-in so a single device can be revoked
-- without bumping tokenVersion (which signs every device out). Passkeys are
-- optional WebAuthn credentials, independent of the password login path.
CREATE TABLE IF NOT EXISTS "AuthSession" (
  "id" UUID NOT NULL,
  "jti" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "username" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'student',
  "userAgent" TEXT NOT NULL DEFAULT '',
  "device" TEXT NOT NULL DEFAULT '',
  "ip" TEXT NOT NULL DEFAULT '',
  "tokenVersion" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AuthSession_jti_key"
  ON "AuthSession" ("jti");
CREATE INDEX IF NOT EXISTS "AuthSession_userId_revokedAt_idx"
  ON "AuthSession" ("userId", "revokedAt");
CREATE INDEX IF NOT EXISTS "AuthSession_userId_lastSeenAt_idx"
  ON "AuthSession" ("userId", "lastSeenAt");
CREATE INDEX IF NOT EXISTS "AuthSession_expiresAt_idx"
  ON "AuthSession" ("expiresAt");

CREATE TABLE IF NOT EXISTS "AuthPasskey" (
  "id" UUID NOT NULL,
  "credentialId" TEXT NOT NULL,
  "userId" UUID NOT NULL,
  "username" TEXT NOT NULL,
  "publicKey" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL DEFAULT 0,
  "transports" TEXT NOT NULL DEFAULT '',
  "deviceType" TEXT NOT NULL DEFAULT '',
  "backedUp" BOOLEAN NOT NULL DEFAULT false,
  "label" TEXT NOT NULL DEFAULT 'Passkey',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "AuthPasskey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AuthPasskey_credentialId_key"
  ON "AuthPasskey" ("credentialId");
CREATE INDEX IF NOT EXISTS "AuthPasskey_userId_idx"
  ON "AuthPasskey" ("userId");
