/** Minimum attendance a student needs in every subject, in percent. */
export const ATTENDANCE_TARGET = 75;

export type AttendanceCounts = {
  totalClasses: number;
  attendedClasses: number;
};

function toCount(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * Semester totals. The percentage is weighted by classes held, so a subject
 * with 60 classes counts more than one with 6.
 */
export function attendanceTotals(records: AttendanceCounts[]) {
  let held = 0;
  let attended = 0;
  for (const record of records) {
    held += toCount(record.totalClasses);
    attended += toCount(record.attendedClasses);
  }
  const percent = held > 0 ? (attended / held) * 100 : null;
  return { held, attended, percent };
}

export type TargetGap =
  | { kind: "none" }
  | { kind: "attend"; count: number }
  | { kind: "spare"; count: number };

/**
 * How far a subject is from the 75% line.
 * - attend: classes in a row the student must attend to reach 75%.
 * - spare: classes the student can miss and still stay at or above 75%.
 */
export function classesToTarget(record: AttendanceCounts): TargetGap {
  const held = toCount(record.totalClasses);
  const attended = Math.min(toCount(record.attendedClasses), held);
  if (held === 0) return { kind: "none" };
  // attended / held >= 3/4  <=>  4 * attended >= 3 * held
  const deficit = 3 * held - 4 * attended;
  if (deficit > 0) return { kind: "attend", count: deficit };
  return { kind: "spare", count: Math.floor((4 * attended - 3 * held) / 3) };
}

export function isBelowTarget(percent: number | null | undefined) {
  return percent == null || !Number.isFinite(percent) || percent < ATTENDANCE_TARGET;
}
