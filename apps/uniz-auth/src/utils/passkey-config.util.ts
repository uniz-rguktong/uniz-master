const isProduction = process.env.NODE_ENV === "production";

/** Shown in the browser's passkey prompt. */
export const PASSKEY_RP_NAME =
  (process.env.PASSKEY_RP_NAME || "uniZ").trim() || "uniZ";

/**
 * Effective domain for WebAuthn. The portal host is the exact RP ID so
 * credentials cannot be replayed on another subdomain; local development
 * runs on localhost.
 */
export const PASSKEY_RP_ID = (
  process.env.PASSKEY_RP_ID || (isProduction ? "uniz.rguktong.in" : "localhost")
).trim();

const DEFAULT_ORIGINS = isProduction
  ? ["https://uniz.rguktong.in"]
  : ["http://localhost:5173", "http://localhost:4173", "http://127.0.0.1:5173"];

/** Exact browser origins allowed to create/use a passkey. */
export const PASSKEY_ORIGINS: string[] = (() => {
  const configured = String(process.env.PASSKEY_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_ORIGINS;
})();
