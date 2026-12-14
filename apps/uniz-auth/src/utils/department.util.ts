import axios from "axios";
import { redis } from "./redis.util";
import { UserRole } from "../shared/roles.enum";

const DEPARTMENT_LOOKUP_MS = 500;

function getUserServiceBase(): string {
  const rawUserUrl = (
    process.env.USER_SERVICE_URL || "http://localhost:3002"
  ).trim();
  return rawUserUrl.endsWith("/health") ? rawUserUrl.slice(0, -7) : rawUserUrl;
}

/** Resolve a mailbox to a login username via the user service. */
export async function resolveUsernameFromEmail(
  email: string,
): Promise<string | null> {
  const USER_SERVICE = getUserServiceBase();
  const INTERNAL_SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

  try {
    const res = await axios.get(`${USER_SERVICE}/internal/resolve-login`, {
      params: { email: email.trim().toLowerCase() },
      headers: { "x-internal-secret": INTERNAL_SECRET },
      timeout: 3000,
    });
    if (res.data?.username) {
      return String(res.data.username).trim();
    }
  } catch (e) {
    // Fall through — caller treats unresolved email as invalid credentials
  }
  return null;
}

function inferDepartmentFromUsername(uname: string): string {
  const parts = uname.toUpperCase().split("_");
  const commonBranches = [
    "CSE",
    "ECE",
    "ME",
    "CE",
    "MME",
    "CHEM",
    "EEE",
    "CIVIL",
    "MET",
    "MEC",
  ];
  if (parts.length > 1) {
    const lastPart = parts[parts.length - 1];
    if (commonBranches.includes(lastPart)) return lastPart;
  }
  return "";
}

/** Department claim for the JWT. Cached so repeat logins skip the lookup. */
export async function resolveDepartmentForLogin(
  normalizedUsername: string,
  role: UserRole,
): Promise<string> {
  const inferred = inferDepartmentFromUsername(normalizedUsername);
  const USER_SERVICE = getUserServiceBase();
  const INTERNAL_SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

  // Department rarely changes per user — cache it so we don't hit user-service
  // on every login. Cache non-empty results for 1h, unknowns briefly.
  const cacheKey = `login:dept:${normalizedUsername}`;
  try {
    const cached = await redis.get(cacheKey);
    if (cached) return cached;
  } catch {
    /* Redis optional */
  }

  const endpoints =
    role === UserRole.STUDENT
      ? [`student/${normalizedUsername}`]
      : [`faculty/${normalizedUsername}`, `admin/${normalizedUsername}`];

  const lookup = async (): Promise<string> => {
    for (const endpoint of endpoints) {
      try {
        const userRes = await axios.get(`${USER_SERVICE}/admin/${endpoint}`, {
          headers: { "x-internal-secret": INTERNAL_SECRET },
          timeout: DEPARTMENT_LOOKUP_MS,
        });
        const data =
          userRes.data?.student ||
          userRes.data?.faculty ||
          userRes.data?.data ||
          userRes.data;
        const foundDept = data?.department || data?.branch;
        if (foundDept) return foundDept;
      } catch {
        /* try next endpoint */
      }
    }
    return "";
  };

  const fromService = await Promise.race([
    lookup(),
    new Promise<string>((resolve) =>
      setTimeout(() => resolve(""), DEPARTMENT_LOOKUP_MS),
    ),
  ]);

  const resolved = fromService || inferred;
  try {
    // Only cache a resolved department from the service; don't pin a fallback
    // guess for long in case the profile lookup was just slow.
    if (fromService) await redis.setex(cacheKey, 3600, resolved);
  } catch {
    /* Redis optional */
  }
  return resolved;
}
