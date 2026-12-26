/** Roles that may add or upload grades and attendance. Matches addGrades. */
const ACADEMIC_WRITE_ROLES = new Set([
  "webadmin",
  "dean",
  "director",
  "results_editor",
]);

export function canWriteAcademicRecords(role: string): boolean {
  return ACADEMIC_WRITE_ROLES.has(String(role || ""));
}
