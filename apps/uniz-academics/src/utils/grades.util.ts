/**
 * Grade summary maths shared by the results API and the PDF generator.
 *
 * RGUKT regulations define:
 *   SGPA = sum(credit * grade point) / sum(credit) for a semester
 *   CGPA = sum(SGPA * semester credit) / sum(semester credit) up to a semester
 *
 * When a course is cleared in a later remedial attempt, the better attempt
 * replaces the original one and the semester it was first registered in is
 * recomputed. Only the latest attempt per subject therefore counts.
 */

export interface GradeWithSubject {
  subjectId: string;
  semesterId: string;
  grade: number;
  attemptNumber?: number | null;
  isRemedial?: boolean | null;
  passDate?: Date | string | null;
  subject?: {
    code?: string | null;
    credits?: number | null;
  } | null;
}

/**
 * Identity of a course across attempts. The catalogue code wins over the row
 * id, so a remedial pass stored under another subject id (for example a
 * HIST- legacy id and the current catalogue id) still replaces the failed
 * grade instead of leaving a phantom backlog.
 */
function courseKey(grade: GradeWithSubject): string {
  const code = String(grade.subject?.code || "")
    .trim()
    .toUpperCase();
  return code || grade.subjectId;
}

export interface SemesterGpa {
  gpa: number;
  credits: number;
  status: "PASSED" | "FAILED (R)";
}

export interface GradeSummary {
  gpaBySemester: Record<string, SemesterGpa>;
  cgpa: number;
  totalCredits: number;
  totalBacklogs: number;
  effectiveGrades: GradeWithSubject[];
}

const YEAR_SEMESTER = /(?:^|-)E(\d+)-SEM-?(\d+)$/i;

/**
 * Academic-year semester ids such as `AY-2026-27-O21-SEM-1`. The batch's year
 * of study follows from the calendar: E1 starts two years after the batch's
 * admission year (O21 -> E1 in 2023-24, E4 in 2026-27).
 */
const ACADEMIC_YEAR_SEMESTER = /^AY-(\d{4})-\d{2}-[A-Z](\d{2})-SEM-?(\d+)$/i;

/** Zero-based rank of an `O21-E3-SEM-2` or `AY-2026-27-O21-SEM-1` semester id. */
export function semesterRank(semesterId: string): number | null {
  const id = semesterId || "";
  const match = YEAR_SEMESTER.exec(id);
  if (match) return (Number(match[1]) - 1) * 2 + (Number(match[2]) - 1);

  const academic = ACADEMIC_YEAR_SEMESTER.exec(id);
  if (!academic) return null;
  const studyYear = Number(academic[1]) - (2000 + Number(academic[2])) - 1;
  if (studyYear < 1) return null;
  return (studyYear - 1) * 2 + (Number(academic[3]) - 1);
}

/**
 * Zero-based rank represented by the API's separate `year=E4&semester=SEM-1`
 * filters. A year without a semester covers both semesters of that year.
 */
export function semesterRankFromSelection(
  year?: string | null,
  semester?: string | null,
): number | null {
  const yearMatch = /E?(\d+)/i.exec(year || "");
  if (!yearMatch) {
    return semester ? semesterRank(semester) : null;
  }

  const rank = (Number(yearMatch[1]) - 1) * 2;
  if (!semester) return rank + 1;

  const semesterMatch = /SEM-?(\d+)/i.exec(semester);
  if (!semesterMatch) return null;
  return rank + (Number(semesterMatch[1]) - 1);
}

export function matchesSemesterSelection(
  semesterId: string,
  year?: string | null,
  semester?: string | null,
): boolean {
  if (!year && !semester) return true;

  const selectedRank = semesterRankFromSelection(year, semester);
  const gradeRank = semesterRank(semesterId);
  if (selectedRank != null && gradeRank != null) {
    // A year without a semester ranks as its second semester (the CGPA
    // cutoff), but the selection itself covers both semesters of that year.
    if (year && !semester) {
      return gradeRank === selectedRank || gradeRank === selectedRank - 1;
    }
    return selectedRank === gradeRank;
  }

  // An id we cannot place on the E1..E4 timeline must not leak into every
  // year's view through the semester-suffix fallback below.
  if (selectedRank != null && year) return false;

  const normalizedSemester = String(semester || "").toUpperCase();
  if (normalizedSemester) {
    const id = semesterId.toUpperCase();
    return id === normalizedSemester || id.endsWith(`-${normalizedSemester}`);
  }

  return true;
}

function attemptKey(value?: Date | string | null): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function latestAttempt(attempts: GradeWithSubject[]): GradeWithSubject {
  return attempts.reduce((latest, current) => {
    const latestNumber = Number(latest.attemptNumber ?? 1);
    const currentNumber = Number(current.attemptNumber ?? 1);
    if (currentNumber !== latestNumber) {
      return currentNumber > latestNumber ? current : latest;
    }
    return attemptKey(current.passDate) >= attemptKey(latest.passDate)
      ? current
      : latest;
  });
}

function earliestSemester(attempts: GradeWithSubject[]): string {
  return attempts.reduce((earliest, current) => {
    const earliestRank = semesterRank(earliest);
    const currentRank = semesterRank(current.semesterId);
    if (currentRank == null) return earliest;
    if (earliestRank == null) return current.semesterId;
    return currentRank < earliestRank ? current.semesterId : earliest;
  }, attempts[0].semesterId);
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Collapse repeated attempts to one effective grade per subject. The grade
 * comes from the latest attempt, while the credit stays attached to the
 * semester where the course was first registered.
 */
export function effectiveGrades(grades: GradeWithSubject[]): GradeWithSubject[] {
  const bySubject = new Map<string, GradeWithSubject[]>();

  for (const grade of grades) {
    const key = courseKey(grade);
    if (!key) continue;
    const attempts = bySubject.get(key);
    if (attempts) attempts.push(grade);
    else bySubject.set(key, [grade]);
  }

  return Array.from(bySubject.values()).map((attempts) => {
    const latest = latestAttempt(attempts);
    return { ...latest, semesterId: earliestSemester(attempts) };
  });
}

/**
 * Summarise a transcript. When `cutoffRank` is passed, only semesters up to
 * and including that rank contribute to the CGPA and total credits; backlog
 * counts always reflect the whole transcript.
 */
export function summarizeGrades(
  grades: GradeWithSubject[],
  cutoffRank: number | null = null,
): GradeSummary {
  const effective = effectiveGrades(grades);
  const pointsBySemester: Record<string, number> = {};
  const creditsBySemester: Record<string, number> = {};
  const failedBySemester: Record<string, boolean> = {};
  let totalPoints = 0;
  let totalCredits = 0;

  for (const grade of effective) {
    const credits = Number(grade.subject?.credits ?? 0);
    if (credits <= 0) continue;

    const rank = semesterRank(grade.semesterId);
    if (cutoffRank != null && (rank == null || rank > cutoffRank)) continue;

    const points = Number(grade.grade) || 0;
    const semesterId = grade.semesterId;

    pointsBySemester[semesterId] =
      (pointsBySemester[semesterId] || 0) + points * credits;
    creditsBySemester[semesterId] =
      (creditsBySemester[semesterId] || 0) + credits;
    if (points === 0) failedBySemester[semesterId] = true;

    totalPoints += points * credits;
    totalCredits += credits;
  }

  const gpaBySemester: Record<string, SemesterGpa> = {};
  for (const semesterId of Object.keys(creditsBySemester)) {
    const credits = creditsBySemester[semesterId];
    if (credits <= 0) continue;
    gpaBySemester[semesterId] = {
      gpa: round2(pointsBySemester[semesterId] / credits),
      credits: round2(credits),
      status: failedBySemester[semesterId] ? "FAILED (R)" : "PASSED",
    };
  }

  return {
    gpaBySemester,
    cgpa: totalCredits > 0 ? round2(totalPoints / totalCredits) : 0,
    totalCredits: round2(totalCredits),
    totalBacklogs: effective.filter((grade) => Number(grade.grade) === 0).length,
    effectiveGrades: effective,
  };
}
