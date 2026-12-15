import bcrypt from "bcryptjs";

const DEFAULT_CAMPUS_PASSWORD_SUFFIX = "@rguktong";
const CAMPUS_DEFAULT_PASSWORD_RE = /^[a-z]\d+@rguktong$/i;
const CAMPUS_ID_PASSWORD_RE = /^([a-z]\d+)(?:@rguktong)?$/i;

export const hashPassword = async (password: string): Promise<string> => {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
};

export const comparePassword = async (
  password: string,
  hash: string,
): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};

/** True only for the issued default format: letter + digits + @rguktong */
export function isCampusDefaultPassword(password: string): boolean {
  return CAMPUS_DEFAULT_PASSWORD_RE.test(password.trim());
}

/** Canonical default for new accounts: lowercase `{id}@rguktong` */
export function defaultCampusPassword(username: string): string {
  return `${username.trim().toLowerCase()}${DEFAULT_CAMPUS_PASSWORD_SUFFIX}`;
}

/** Issued student and faculty password, including firstname.lastname@rguktong. */
export function isIssuedPasswordTemplate(
  password: string,
  username: string,
): boolean {
  const issued = defaultCampusPassword(username);
  if (!issued) return false;
  const normalized = password.trim().toLowerCase();
  const idOnly = issued.slice(0, -DEFAULT_CAMPUS_PASSWORD_SUFFIX.length);
  return normalized === issued || normalized === idOnly;
}

/** Campus ID typed with or without the @rguktong suffix. */
function campusIdFromPassword(password: string): string | null {
  const match = CAMPUS_ID_PASSWORD_RE.exec(password.trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * Aliases for the issued password: `{ID}@rguktong`, `{ID}`, any letter case.
 * Only the account's own ID qualifies, so another ID never becomes a hit.
 */
export function campusDefaultPasswordCandidates(
  password: string,
  username: string,
): string[] {
  const trimmed = password.trim();
  const candidates = new Set<string>([trimmed]);
  const typedId = campusIdFromPassword(trimmed);
  const canonical = defaultCampusPassword(username);
  const accountId = canonical.slice(
    0,
    -DEFAULT_CAMPUS_PASSWORD_SUFFIX.length,
  );

  if (!typedId || !accountId || typedId !== accountId.toLowerCase()) {
    return [...candidates];
  }

  const suffix = DEFAULT_CAMPUS_PASSWORD_SUFFIX;
  for (const idCase of [accountId.toLowerCase(), accountId.toUpperCase()]) {
    candidates.add(idCase);
    candidates.add(`${idCase}${suffix}`);
    candidates.add(`${idCase}${suffix.toUpperCase()}`);
  }
  return [...candidates];
}

/**
 * Exact compare first. Aliases are considered only while the account still
 * uses the issued password, so custom passwords stay case-sensitive.
 */
export async function comparePasswordForUser(
  password: string,
  hash: string,
  username: string,
): Promise<boolean> {
  const trimmed = password.trim();
  if (await comparePassword(trimmed, hash)) return true;

  const issued = defaultCampusPassword(username);
  if (!(await comparePassword(issued, hash))) return false;

  for (const candidate of campusDefaultPasswordCandidates(trimmed, username)) {
    if (candidate === trimmed) continue;
    if (await comparePassword(candidate, hash)) return true;
  }
  return false;
}
