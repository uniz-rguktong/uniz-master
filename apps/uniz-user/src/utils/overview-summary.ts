/**
 * SQL for the webadmin overview and the student home.
 * Aggregates stay in the database (COUNT / GROUP BY / AVG). Callers pass a
 * schema name that has already passed schemaIdent — never interpolate raw input.
 */

const SCHEMA_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function schemaIdent(
  name: string | undefined,
  fallback: string,
): string {
  const value = (name || "").trim();
  if (SCHEMA_RE.test(value)) return value;
  return fallback;
}

export const ACADEMICS_SCHEMA = schemaIdent(
  process.env.ACADEMICS_DB_SCHEMA,
  "uniz_academics",
);
export const AUTH_SCHEMA = schemaIdent(process.env.AUTH_DB_SCHEMA, "uniz_auth");
export const USER_SCHEMA = schemaIdent(process.env.USER_DB_SCHEMA, "uniz_user");

export function num(value: unknown): number {
  if (typeof value === "bigint") return Number(value);
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function campusSnapshotSql(): string {
  return `
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE "isSuspended" = false)::int AS active,
      COUNT(*) FILTER (WHERE "isSuspended" = false AND "isPresentInCampus" = true)::int AS on_campus,
      COUNT(*) FILTER (WHERE "isSuspended" = false AND "isPresentInCampus" = false)::int AS off_campus,
      COUNT(*) FILTER (WHERE "isSuspended" = true)::int AS suspended,
      COUNT(*) FILTER (WHERE "isApplicationPending" = true)::int AS pending_requests,
      COUNT(*) FILTER (WHERE "totalBacklogs" > 0 AND "isSuspended" = false)::int AS with_backlogs,
      COUNT(*) FILTER (WHERE "profileUrl" <> '' AND "isSuspended" = false)::int AS with_photo,
      ROUND(AVG(cgpa) FILTER (WHERE "isSuspended" = false AND cgpa > 0)::numeric, 2)::float AS avg_cgpa
    FROM "StudentProfile"
  `;
}

export function branchDistributionSql(): string {
  return `
    SELECT branch, COUNT(*)::int AS count
    FROM "StudentProfile"
    WHERE "isSuspended" = false AND branch <> ''
    GROUP BY branch
    ORDER BY count DESC
    LIMIT 8
  `;
}

export function grievanceSummarySql(): string {
  return `
    SELECT category, status, COUNT(*)::int AS count
    FROM "Grievance"
    GROUP BY category, status
    ORDER BY count DESC
  `;
}

export function authAccountsSql(schema: string): string {
  return `
    SELECT
      role,
      COUNT(*) FILTER (WHERE "isDisabled" = false)::int AS active,
      COUNT(*) FILTER (WHERE "isDisabled" = true)::int AS disabled,
      COUNT(*) FILTER (
        WHERE "isDisabled" = false AND "mustChangePassword" = true
      )::int AS pending,
      COUNT(*) FILTER (
        WHERE "isDisabled" = false AND "mustChangePassword" = false
      )::int AS registered
    FROM ${schema}."AuthCredential"
    GROUP BY role
  `;
}

/** Students who finished first-login setup and are not disabled. */
export function registeredStudentCountSql(schema: string): string {
  return `
    SELECT COUNT(*)::int AS count
    FROM ${schema}."AuthCredential"
    WHERE role = 'student'
      AND "isDisabled" = false
      AND "mustChangePassword" = false
  `;
}

/**
 * First-login onboarding for every imported student batch. StudentProfile is
 * the cohort list; AuthCredential carries the issued-password gate, so a
 * credential with mustChangePassword = false has completed the first reset.
 */
export function studentOnboardingSql(
  userSchema: string,
  authSchema: string,
): string {
  return `
    SELECT
      sp.batch,
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE ac.username IS NULL)::int AS missing_account,
      COUNT(*) FILTER (WHERE ac."isDisabled" = true)::int AS disabled,
      COUNT(*) FILTER (
        WHERE ac.username IS NOT NULL
          AND ac."isDisabled" = false
          AND ac."mustChangePassword" = true
      )::int AS pending,
      COUNT(*) FILTER (
        WHERE ac.username IS NOT NULL
          AND ac."isDisabled" = false
          AND ac."mustChangePassword" = false
      )::int AS registered
    FROM ${userSchema}."StudentProfile" sp
    LEFT JOIN ${authSchema}."AuthCredential" ac
      ON lower(ac.username) = lower(sp.username)
     AND ac.role = 'student'
    WHERE sp.batch <> ''
    GROUP BY sp.batch
    ORDER BY sp.batch DESC
  `;
}

/**
 * Student-level rows for the onboarding drawer. The caller supplies batch,
 * status, search, and pagination; batch/status are validated before they
 * reach the query and the search term is passed as a parameter.
 */
export function studentOnboardingListSql(
  userSchema: string,
  authSchema: string,
): string {
  return `
    SELECT
      sp.username,
      sp.name,
      sp.branch,
      sp.section,
      sp.year,
      (ac.username IS NOT NULL) AS has_account,
      COALESCE(ac."isDisabled", false) AS is_disabled,
      COALESCE(ac."mustChangePassword", true) AS must_change_password,
      COUNT(*) OVER()::int AS filtered_total
    FROM ${userSchema}."StudentProfile" sp
    LEFT JOIN ${authSchema}."AuthCredential" ac
      ON lower(ac.username) = lower(sp.username)
     AND ac.role = 'student'
    WHERE upper(sp.batch) = upper($1)
      AND (
        $2 = ''
        OR sp.username ILIKE '%' || $2 || '%'
        OR sp.name ILIKE '%' || $2 || '%'
      )
      AND (
        $3 = 'all'
        OR ($3 = 'pending' AND ac.username IS NOT NULL AND ac."isDisabled" = false AND ac."mustChangePassword" = true)
        OR ($3 = 'registered' AND ac.username IS NOT NULL AND ac."isDisabled" = false AND ac."mustChangePassword" = false)
        OR ($3 = 'disabled' AND ac.username IS NOT NULL AND ac."isDisabled" = true)
        OR ($3 = 'missing' AND ac.username IS NULL)
      )
    ORDER BY sp.name ASC, sp.username ASC
    LIMIT $4 OFFSET $5
  `;
}

export function academicsOverviewSql(schema: string): {
  semester: string;
  counts: string;
} {
  return {
    semester: `
      SELECT id, name
      FROM ${schema}."AcademicSemester"
      WHERE status::text <> 'DRAFT'
      ORDER BY "createdAt" DESC
      LIMIT 1
    `,
    counts: `
      SELECT
        (SELECT COUNT(*)::int FROM ${schema}."AcademicSemester" WHERE status::text <> 'DRAFT') AS active_semesters,
        (SELECT ROUND(AVG("grade")::numeric, 2)::float
           FROM ${schema}."Grade"
          WHERE ($1::text IS NULL OR "semesterId" = $1)) AS avg_gpa,
        (SELECT COUNT(*)::int
           FROM ${schema}."Grade"
          WHERE "grade" < 5
            AND ($1::text IS NULL OR "semesterId" = $1)) AS backlog_count,
        (SELECT COUNT(DISTINCT "studentId")::int
           FROM ${schema}."Registration"
          WHERE status = 'REGISTERED'
            AND ($1::text IS NULL OR "semesterId" = $1)) AS registered_students
    `,
  };
}

export function studentAttendanceSql(schema: string): string {
  return `
    SELECT CASE
      WHEN COALESCE(SUM("totalClasses"), 0) > 0
        THEN ROUND((SUM("attendedClasses")::numeric / SUM("totalClasses")) * 100, 1)::float
      ELSE NULL
    END AS pct
    FROM ${schema}."Attendance"
    WHERE "studentId" = $1
  `;
}

export function studentLatestSgpaSql(schema: string): string {
  return `
    WITH ranked AS (
      SELECT
        g."semesterId",
        g.grade,
        s.credits,
        ROW_NUMBER() OVER (
          PARTITION BY g."subjectId", g."semesterId"
          ORDER BY g."attemptNumber" DESC, COALESCE(g."passDate", g."updatedAt") DESC
        ) AS attempt_rank
      FROM ${schema}."Grade" g
      JOIN ${schema}."Subject" s ON s.id = g."subjectId"
      WHERE g."studentId" = $1
    )
    SELECT "semesterId" AS semester,
           ROUND(
              (SUM(grade::numeric * credits::numeric)
                / NULLIF(SUM(credits::numeric), 0::numeric))::numeric,
             2
           )::float AS sgpa
    FROM ranked
    WHERE attempt_rank = 1
    GROUP BY "semesterId"
    ORDER BY
         CASE
           WHEN upper("semesterId") ~ '(^|-)E[0-9]+-SEM-?[12]$'
           THEN
             ((substring("semesterId" FROM 'E([0-9]+)-SEM')::int - 1) * 2)
             + (substring("semesterId" FROM 'SEM-?([12])$')::int - 1)
        ELSE -1
      END DESC,
      "semesterId" DESC
    LIMIT 1
  `;
}

export function studentLatestResultsSql(schema: string): string {
  return `
    WITH latest_semester AS (
      SELECT "semesterId"
      FROM ${schema}."Grade"
      WHERE "studentId" = $1
      GROUP BY "semesterId"
      ORDER BY
         CASE
           WHEN upper("semesterId") ~ '(^|-)E[0-9]+-SEM-?[12]$'
           THEN
             ((substring("semesterId" FROM 'E([0-9]+)-SEM')::int - 1) * 2)
             + (substring("semesterId" FROM 'SEM-?([12])$')::int - 1)
          ELSE -1
        END DESC,
        "semesterId" DESC
      LIMIT 1
    ),
    ranked AS (
      SELECT
        g.*,
        ROW_NUMBER() OVER (
          PARTITION BY g."subjectId"
          ORDER BY g."attemptNumber" DESC, COALESCE(g."passDate", g."updatedAt") DESC
        ) AS attempt_rank
      FROM ${schema}."Grade" g
      JOIN latest_semester ls ON ls."semesterId" = g."semesterId"
      WHERE g."studentId" = $1
    )
    SELECT
      COALESCE(
        NULLIF("subjectName", ''),
        NULLIF("subjectNameOverride", ''),
        NULLIF("subjectCode", ''),
        'Subject'
      ) AS subject,
      "grade"::float AS grade
    FROM ranked
    WHERE attempt_rank = 1
    ORDER BY COALESCE("subjectCode", ''), subject
    LIMIT 4
  `;
}

export function studentRegistrationSql(schema: string): string {
  return `
    SELECT sem.name AS semester_name,
           sem.status::text AS semester_status,
           COUNT(r.id) FILTER (WHERE r.status = 'REGISTERED')::int AS subject_count
    FROM ${schema}."AcademicSemester" sem
    LEFT JOIN ${schema}."Registration" r
      ON r."semesterId" = sem.id AND r."studentId" = $1
    WHERE sem.status::text <> 'DRAFT'
    GROUP BY sem.id, sem.name, sem.status, sem."academicYear", sem."createdAt"
    ORDER BY sem."academicYear" DESC,
             CASE WHEN sem.name ILIKE '%SEM-2%' THEN 2 ELSE 1 END DESC,
             sem."createdAt" DESC
    LIMIT 1
  `;
}

export function visibleNotificationsSql(): string {
  return `
    SELECT id::text AS id, title, content, link, "createdAt"
    FROM "PublicNotification"
    WHERE "isVisible" = true
    ORDER BY "createdAt" DESC
    LIMIT 5
  `;
}

export type RegistrationInput = {
  semesterName: string | null;
  semesterStatus: string | null;
  subjectCount: number;
};

export function registrationStatus(input: RegistrationInput): {
  label: string;
  detail: string;
  registered: boolean;
  empty: boolean;
} {
  if (!input.semesterName) {
    return {
      label: "Not open",
      detail: "No semester is open for registration.",
      registered: false,
      empty: true,
    };
  }
  if (input.subjectCount > 0) {
    const subjects =
      input.subjectCount === 1 ? "1 subject" : `${input.subjectCount} subjects`;
    return {
      label: "Registered",
      detail: `${input.semesterName} · ${subjects}`,
      registered: true,
      empty: false,
    };
  }
  const status = (input.semesterStatus || "").toUpperCase();
  if (status === "REGISTRATION_OPEN") {
    return {
      label: "Action needed",
      detail: `${input.semesterName} is open and you have not registered.`,
      registered: false,
      empty: false,
    };
  }
  if (status === "REGISTRATION_CLOSED") {
    return {
      label: "Closed",
      detail: `${input.semesterName} registration is closed.`,
      registered: false,
      empty: false,
    };
  }
  if (status === "APPROVED") {
    return {
      label: "Awaiting registration",
      detail: `Awaiting registration for ${input.semesterName}.`,
      registered: false,
      empty: false,
    };
  }
  return {
    label: "Awaiting registration",
    detail: `Awaiting registration for ${input.semesterName}.`,
    registered: false,
    empty: false,
  };
}

/** Per-semester grade points and attendance totals for one student. */
export function studentSemesterTrendSql(schema: string): string {
  return `
    WITH ranked AS (
      SELECT
        g."semesterId",
        g.grade,
        s.credits,
        ROW_NUMBER() OVER (
          PARTITION BY g."subjectId", g."semesterId"
          ORDER BY g."attemptNumber" DESC, COALESCE(g."passDate", g."updatedAt") DESC
        ) AS attempt_rank
      FROM ${schema}."Grade" g
      JOIN ${schema}."Subject" s ON s.id = g."subjectId"
      WHERE g."studentId" = $1
    ),
    sg AS (
      SELECT "semesterId",
             SUM(grade::numeric * credits::numeric)::float AS points,
             SUM(credits::numeric)::float AS credits
      FROM ranked
      WHERE attempt_rank = 1
      GROUP BY "semesterId"
    ),
    att AS (
      SELECT "semesterId",
             SUM("attendedClasses")::float AS attended,
             SUM("totalClasses")::float AS total
      FROM ${schema}."Attendance"
      WHERE "studentId" = $1
      GROUP BY "semesterId"
    )
    SELECT COALESCE(sg."semesterId", att."semesterId") AS semester,
           sg.points, sg.credits, att.attended, att.total
    FROM sg
    FULL OUTER JOIN att ON att."semesterId" = sg."semesterId"
  `;
}

export type SemesterTrendRow = {
  semester: string;
  points: number | string | null;
  credits: number | string | null;
  attended: number | string | null;
  total: number | string | null;
};

export type SemesterTrendPoint = {
  semesterId: string;
  label: string;
  sgpa: number | null;
  cgpa: number | null;
  attendancePct: number | null;
  inProgress: boolean;
};

/** Chronological order key and short label for a semester id. */
export function semesterOrder(id: string): { key: number; label: string } {
  const value = String(id || "").toUpperCase();
  const e = value.match(/E(\d+)-SEM-?([12])$/);
  if (e) {
    return {
      key: (Number(e[1]) - 1) * 2 + (Number(e[2]) - 1),
      label: `E${e[1]} · S${e[2]}`,
    };
  }
  const ay = value.match(/AY-(\d{4})-(\d{2})-SEM-?([12])$/);
  if (ay) {
    return {
      key: 100 + (Number(ay[1]) - 2000) * 2 + (Number(ay[3]) - 1),
      label: `${ay[1].slice(2)}-${ay[2]} · S${ay[3]}`,
    };
  }
  return { key: 1000, label: value };
}

/** Per-semester SGPA, running CGPA and attendance, oldest first. */
export function buildSemesterTrend(rows: SemesterTrendRow[]): SemesterTrendPoint[] {
  const ordered = rows
    .filter((row) => row.semester)
    .map((row) => ({ row, order: semesterOrder(row.semester) }))
    .sort((a, b) => a.order.key - b.order.key);

  let points = 0;
  let credits = 0;
  return ordered.map(({ row, order }) => {
    const rowCredits = numOrNull(row.credits);
    const rowPoints = numOrNull(row.points);
    const graded = rowCredits !== null && rowCredits > 0 && rowPoints !== null;
    if (graded) {
      points += rowPoints as number;
      credits += rowCredits as number;
    }
    const total = numOrNull(row.total);
    const attended = numOrNull(row.attended);
    const attendancePct =
      total !== null && total > 0 && attended !== null
        ? Math.round((attended / total) * 1000) / 10
        : null;
    return {
      semesterId: row.semester,
      label: order.label,
      sgpa: graded
        ? Math.round(((rowPoints as number) / (rowCredits as number)) * 100) / 100
        : null,
      cgpa: graded && credits > 0 ? Math.round((points / credits) * 100) / 100 : null,
      attendancePct,
      inProgress: !graded,
    };
  });
}
