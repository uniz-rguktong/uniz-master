/**
 * Who may call the academics routes that change semesters, faculty and seating.
 * The router only proves a caller is signed in, so each of these needs a list.
 */
export const SEMESTER_MANAGE_ROLES = ["webadmin", "coe", "director"];
export const SEMESTER_REVIEW_ROLES = [...SEMESTER_MANAGE_ROLES, "dean", "hod"];
/** Approval moves a course list to HOD review, or opens registration. */
export const ALLOCATION_APPROVE_ROLES = ["webadmin", "dean", "hod"];

export const ELECTIVE_MANAGE_ROLES = [...SEMESTER_MANAGE_ROLES, "dean"];
export const SEATING_UPLOAD_ROLES = [...SEMESTER_MANAGE_ROLES, "dean"];
export const ATTENDANCE_PUBLISH_ROLES = ["webadmin", "director", "dean"];
export const FACULTY_ADMIN_ROLES = ["webadmin", "dean"];

export function hasRole(role: unknown, allowed: readonly string[]): boolean {
  return allowed.includes(String(role || ""));
}

export function isStaffRole(role: unknown): boolean {
  const value = String(role || "");
  return value !== "" && value !== "student";
}

/** HODs keep editing faculty; anyone else only their own entry. */
export function canEditFacultyEntry(
  user: { role?: string; username?: string },
  facultyEmail: string,
): boolean {
  if (hasRole(user.role, [...FACULTY_ADMIN_ROLES, "hod"])) return true;
  if (!isStaffRole(user.role)) return false;
  const owner = facultyEmail.split("@")[0].toLowerCase();
  return String(user.username || "").toLowerCase() === owner;
}
