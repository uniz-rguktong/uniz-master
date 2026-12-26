import {
  accessRole,
  isWebadmin,
  resolveEffectiveRole,
  resolveHodBranch,
} from "@uniz/shared";

export const DIRECTORY_ROLES = ["webadmin", "dean", "director"] as const;

export const DIRECTORY_PERMISSIONS = [
  "manage_banners",
  "send_notifications",
  "assign_roles",
  "manage_users",
  "manage_curriculum",
  "view_reports",
] as const;

type RoleUser = {
  id?: string;
  role?: string;
  username?: string;
  email?: string | null;
};

export function canReadStaffBatches(user: RoleUser | undefined): boolean {
  if (!user) return false;
  return resolveEffectiveRole(user) !== "student";
}

/** The roles whose portal pages offer the student export. */
const STUDENT_EXPORT_ROLES = ["webadmin", "coe", "director", "dean", "hod"];

export function canExportStudents(user: RoleUser | undefined): boolean {
  if (!user) return false;
  return STUDENT_EXPORT_ROLES.includes(resolveEffectiveRole(user));
}

/** Only the webadmin may suspend or otherwise lock the webadmin account. */
export function webadminTargetBlocked(
  requester: RoleUser | undefined,
  targetUsername: string,
): boolean {
  return (
    String(targetUsername || "").trim().toLowerCase() === "webadmin" &&
    !isWebadmin(requester)
  );
}

/** Roles only the webadmin may grant, or edit on someone else. */
const PROTECTED_STAFF_ROLES = ["webadmin", "dean", "director", "coe", "results_editor"];
const HOD_MANAGED_ROLES = ["teacher", "faculty"];

function branchKey(department: string): string {
  const upper = department.trim().toUpperCase();
  return ({ CIVIL: "CE", MECH: "ME" } as Record<string, string>)[upper] || upper;
}

/**
 * Why a staff create, edit or delete is refused, or null when it is allowed.
 * `target` is null for a new account.
 */
export function staffChangeBlocked(
  requester: (RoleUser & { department?: string }) | undefined,
  target: { username: string; role?: string | null; department?: string | null } | null,
  change: { role?: string; department?: string; username?: string } = {},
): string | null {
  if (!requester) return "Access denied";
  if (isWebadmin(requester)) return null;

  const isHod = resolveEffectiveRole(requester) === "hod";
  const isSelf =
    !!target &&
    target.username.toLowerCase() === String(requester.username || "").toLowerCase();
  const current = String(target?.role || "").toLowerCase();
  const next = String(change.role || "").toLowerCase();

  if (
    target &&
    change.username &&
    change.username.toLowerCase() !== target.username.toLowerCase()
  ) {
    return "Only webadmin can change a username.";
  }
  if (target && !isSelf && PROTECTED_STAFF_ROLES.includes(current)) {
    return "Only webadmin can change this account.";
  }
  if (
    next &&
    next !== current &&
    (PROTECTED_STAFF_ROLES.includes(next) || (isHod && !HOD_MANAGED_ROLES.includes(next)))
  ) {
    return "Only webadmin can assign this role.";
  }
  if (isHod) {
    const branch = branchKey(resolveHodBranch(requester));
    const outside = (department: string) => branchKey(department) !== branch;
    if (target && !isSelf) {
      if (!HOD_MANAGED_ROLES.includes(current)) return "HODs can only manage teaching staff.";
      if (outside(target.department || "")) return "HODs can only manage their own department.";
    }
    if (change.department ? outside(change.department) : !target) {
      return "HODs can only manage their own department.";
    }
  }
  return null;
}

export function isDirectoryWebadmin(user: RoleUser | undefined): boolean {
  return isWebadmin(user);
}

/** Role management page is linked for director-level admins. Reads stay with that set. */
export function canReadAdminDirectory(user: RoleUser | undefined): boolean {
  if (!user) return false;
  return isDirectoryRole(accessRole(user));
}

export function isDirectoryRole(role: string): boolean {
  return (DIRECTORY_ROLES as readonly string[]).includes(role);
}

export const WEBADMIN_PERMISSION_LOCK_MESSAGE =
  "The webadmin role cannot be edited";

/** Webadmin's permission set is fixed. Dean and director can still be written. */
export function directoryPermissionWriteBlocked(role: string | undefined): boolean {
  return String(role || "").trim().toLowerCase() === "webadmin";
}

/** Returns the cleaned list, or null when any entry is not a known permission. */
export function sanitizeDirectoryPermissions(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const allowed = new Set<string>(DIRECTORY_PERMISSIONS);
  const next: string[] = [];
  for (const item of input) {
    if (typeof item !== "string" || !allowed.has(item) || next.includes(item)) {
      return null;
    }
    next.push(item);
  }
  return next;
}
