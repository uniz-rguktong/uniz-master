import { Request, Response } from "express";
import { prisma } from "../utils/prisma";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { ErrorCode } from "../shared/error-codes";
import { resolveEffectiveRole, UserRole } from "../shared/roles.enum";
import { redis } from "../utils/redis.util";
import { studentHomeSummaryKey } from "../utils/student-cache.util";
import {
  ACADEMICS_SCHEMA,
  AUTH_SCHEMA,
  USER_SCHEMA,
  academicsOverviewSql,
  authAccountsSql,
  branchDistributionSql,
  campusSnapshotSql,
  grievanceSummarySql,
  activeStudentCountSql,
  num,
  numOrNull,
  registrationStatus,
  buildSemesterTrend,
  studentSemesterTrendSql,
  type SemesterTrendRow,
  studentAttendanceSql,
  studentLatestResultsSql,
  studentLatestSgpaSql,
  studentOnboardingListSql,
  studentOnboardingSql,
  studentRegistrationSql,
  visibleNotificationsSql,
} from "../utils/overview-summary";

const OVERVIEW_CACHE_KEY = "admin:overview-summary:v3";
const CACHE_TTL_SEC = 60;

const OVERVIEW_ROLES = new Set([
  "webadmin",
  "dean",
  "director",
  "hod",
  "swo",
  "coe",
  "caretaker",
  "warden",
  "security",
  "ao",
  "dsw",
]);

async function readCache(key: string): Promise<string | null> {
  try {
    return await Promise.race([
      redis.get(key),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 200)),
    ]);
  } catch {
    return null;
  }
}

async function writeCache(key: string, value: string): Promise<void> {
  try {
    await Promise.race([
      redis.setex(key, CACHE_TTL_SEC, value),
      new Promise((resolve) => setTimeout(resolve, 200)),
    ]);
  } catch {
    /* Redis is optional. The SQL result is still returned. */
  }
}

async function queryRows<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params);
}

const STUDENT_COUNT_CACHE_KEY = "public:student-count:v2";

/**
 * GET /profile/public/student-count
 * Anonymous read for the public landing page. Returns the active student
 * cohort count as one aggregate number.
 */
export const getPublicStudentCount = async (
  _req: Request,
  res: Response,
) => {
  try {
    let count = Number(await readCache(STUDENT_COUNT_CACHE_KEY));
    if (!count) {
      const rows = await queryRows<{ count: number }>(
        activeStudentCountSql(USER_SCHEMA),
      );
      count = num(rows[0]?.count);
      await writeCache(STUDENT_COUNT_CACHE_KEY, String(count));
    }
    return res.json({ success: true, count });
  } catch (error) {
    console.error("[public-student-count] failed:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to count students" });
  }
};

/**
 * GET /profile/admin/overview-summary
 * One payload for the webadmin overview cards: campus counts, branch and
 * grievance aggregates, academic KPIs, and account counts. External schemas
 * are optional — a failure there marks that section partial instead of
 * failing the cards this service owns.
 */
export const getAdminOverviewSummary = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const role = resolveEffectiveRole({
    role: req.user?.role,
    username: req.user?.username,
  });
  if (!req.user || !OVERVIEW_ROLES.has(role)) {
    return res.status(403).json({
      success: false,
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Insufficient hierarchy for the overview summary",
    });
  }

  const fresh = req.query.fresh === "1";
  if (!fresh) {
    const cached = await readCache(OVERVIEW_CACHE_KEY);
    if (cached) {
      try {
        return res.json(JSON.parse(cached));
      } catch {
        /* recompute */
      }
    }
  }

  try {
    const academicSql = academicsOverviewSql(ACADEMICS_SCHEMA);
    const [
      campusRows,
      branchRows,
      grievanceRows,
      academicSettled,
      accountSettled,
      onboardingSettled,
    ] = await Promise.all([
      queryRows<Record<string, unknown>>(campusSnapshotSql()),
      queryRows<{ branch: string; count: number }>(branchDistributionSql()),
      queryRows<{ category: string; status: string; count: number }>(
        grievanceSummarySql(),
      ),
      queryRows<Record<string, unknown>>(academicSql.semester)
        .then(async (semesters) => {
          const semester = semesters[0] || null;
          const semesterId = semester ? String(semester.id) : null;
          const counts = await queryRows<Record<string, unknown>>(
            academicSql.counts,
            [semesterId],
          );
          return { semester, counts: counts[0] || {} };
        })
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        ),
      queryRows<{
        role: string;
        active: number;
        disabled: number;
        pending: number;
        registered: number;
      }>(authAccountsSql(AUTH_SCHEMA)).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<{
        batch: string;
        total: number;
        missing_account: number;
        disabled: number;
        pending: number;
        registered: number;
      }>(studentOnboardingSql(USER_SCHEMA, AUTH_SCHEMA)).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
    ]);

    const campus = campusRows[0] || {};
    const activeStudents = num(campus.active);
    let academics: Record<string, unknown> | null = null;
    if (academicSettled.ok) {
      const counts = academicSettled.value.counts;
      const registered = num(counts.registered_students);
      academics = {
        totalStudents: registered || activeStudents,
        avgGPA: numOrNull(counts.avg_gpa),
        backlogCount: num(counts.backlog_count),
        activeSemesters: num(counts.active_semesters),
        currentSemester: academicSettled.value.semester
          ? String(academicSettled.value.semester.name || "")
          : null,
      };
    } else {
      console.warn(
        "[overview-summary] academic aggregates skipped:",
        academicSettled.error,
      );
    }

    let accounts:
      | {
          role: string;
          active: number;
          disabled: number;
          pending: number;
          registered: number;
        }[]
      | null = null;
    if (accountSettled.ok) {
      accounts = accountSettled.value.map((row) => ({
        role: String(row.role || "unknown"),
        active: num(row.active),
        disabled: num(row.disabled),
        pending: num(row.pending),
        registered: num(row.registered),
      }));
    } else {
      console.warn(
        "[overview-summary] account aggregates skipped:",
        accountSettled.error,
      );
    }

    let onboarding: {
      batches: {
        batch: string;
        total: number;
        registered: number;
        pending: number;
        missingAccount: number;
        disabled: number;
        percent: number;
      }[];
      totals: {
        total: number;
        registered: number;
        pending: number;
        missingAccount: number;
        disabled: number;
        percent: number;
      };
    } | null = null;
    if (onboardingSettled.ok) {
      const batches = onboardingSettled.value.map((row) => {
        const total = num(row.total);
        const registered = num(row.registered);
        return {
          batch: String(row.batch || "unknown"),
          total,
          registered,
          pending: num(row.pending),
          missingAccount: num(row.missing_account),
          disabled: num(row.disabled),
          percent: total > 0 ? Math.round((registered / total) * 100) : 0,
        };
      });
      const totals = batches.reduce(
        (acc, row) => ({
          total: acc.total + row.total,
          registered: acc.registered + row.registered,
          pending: acc.pending + row.pending,
          missingAccount: acc.missingAccount + row.missingAccount,
          disabled: acc.disabled + row.disabled,
        }),
        { total: 0, registered: 0, pending: 0, missingAccount: 0, disabled: 0 },
      );
      onboarding = {
        batches,
        totals: {
          ...totals,
          percent:
            totals.total > 0
              ? Math.round((totals.registered / totals.total) * 100)
              : 0,
        },
      };
    } else {
      console.warn(
        "[overview-summary] onboarding aggregates skipped:",
        onboardingSettled.error,
      );
    }

    const payload = {
      success: true,
      data: {
        campus: {
          totalStudents: num(campus.total),
          activeStudents,
          onCampus: num(campus.on_campus),
          offCampus: num(campus.off_campus),
          suspended: num(campus.suspended),
          pendingRequests: num(campus.pending_requests),
          withBacklogs: num(campus.with_backlogs),
          withPhoto: num(campus.with_photo),
          avgCgpa: numOrNull(campus.avg_cgpa),
        },
        branches: branchRows.map((row) => ({
          branch: String(row.branch || ""),
          count: num(row.count),
        })),
        grievances: grievanceRows.map((row) => ({
          category: String(row.category || "Other"),
          status: String(row.status || "pending"),
          count: num(row.count),
        })),
        academics,
        accounts,
        onboarding,
        partial: {
          academics: !academicSettled.ok,
          accounts: !accountSettled.ok,
          onboarding: !onboardingSettled.ok,
        },
      },
    };

    if (academicSettled.ok && accountSettled.ok && onboardingSettled.ok) {
      await writeCache(OVERVIEW_CACHE_KEY, JSON.stringify(payload));
    }
    return res.json(payload);
  } catch (err) {
    console.error("[overview-summary] admin error:", err);
    return res.status(500).json({
      success: false,
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to load the overview summary",
    });
  }
};

const ONBOARDING_STATUSES = new Set([
  "pending",
  "registered",
  "disabled",
  "missing",
  "all",
]);

/**
 * GET /profile/admin/onboarding-students
 * Student-level drill-down for one imported batch. The batch card in the
 * overview links here so admins can see exactly who has not completed the
 * issued-password reset.
 */
export const getAdminOnboardingStudents = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const role = resolveEffectiveRole({
    role: req.user?.role,
    username: req.user?.username,
  });
  if (!req.user || !OVERVIEW_ROLES.has(role)) {
    return res.status(403).json({
      success: false,
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Insufficient hierarchy for student onboarding",
    });
  }

  const batch = String(req.query.batch || "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z][0-9]{2}$/.test(batch)) {
    return res.status(400).json({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "A valid batch is required",
    });
  }

  const requestedStatus = String(req.query.status || "pending").toLowerCase();
  const status = ONBOARDING_STATUSES.has(requestedStatus)
    ? requestedStatus
    : "pending";
  const q = String(req.query.q || "")
    .trim()
    .slice(0, 80);
  const page = Math.max(
    1,
    Number.parseInt(String(req.query.page || "1"), 10) || 1,
  );
  const requestedPageSize =
    Number.parseInt(String(req.query.pageSize || "25"), 10) || 25;
  // 2000 keeps CSV export to one request while the drawer uses 25 per page.
  const pageSize = Math.min(2000, Math.max(1, requestedPageSize));
  const offset = (page - 1) * pageSize;

  try {
    const [countRows, rows] = await Promise.all([
      queryRows<{
        batch: string;
        total: number;
        missing_account: number;
        disabled: number;
        pending: number;
        registered: number;
      }>(studentOnboardingSql(USER_SCHEMA, AUTH_SCHEMA)),
      queryRows<{
        username: string;
        name: string | null;
        branch: string | null;
        section: string | null;
        year: string | null;
        has_account: boolean;
        is_disabled: boolean;
        must_change_password: boolean;
        filtered_total: number;
      }>(studentOnboardingListSql(USER_SCHEMA, AUTH_SCHEMA), [
        batch,
        q,
        status,
        pageSize,
        offset,
      ]),
    ]);

    const countRow = countRows.find(
      (row) => String(row.batch || "").toUpperCase() === batch,
    );
    const counts = {
      total: num(countRow?.total),
      pending: num(countRow?.pending),
      registered: num(countRow?.registered),
      disabled: num(countRow?.disabled),
      missingAccount: num(countRow?.missing_account),
    };
    const filteredTotal = rows.length ? num(rows[0].filtered_total) : 0;

    return res.json({
      success: true,
      data: {
        batch,
        status,
        q,
        page,
        pageSize,
        counts,
        filteredTotal,
        students: rows.map((row) => ({
          username: String(row.username || ""),
          name: String(row.name || ""),
          branch: String(row.branch || ""),
          section: String(row.section || ""),
          year: String(row.year || ""),
          status: !row.has_account
            ? "missing"
            : row.is_disabled
              ? "disabled"
              : row.must_change_password
                ? "pending"
                : "registered",
        })),
      },
    });
  } catch (err) {
    console.error("[overview-summary] onboarding students error:", err);
    return res.status(500).json({
      success: false,
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to load student onboarding",
    });
  }
};

/**
 * GET /profile/student/home-summary
 * Compact home cards for the signed-in student. Cached per username for 60s.
 */
export const getStudentHomeSummary = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user || resolveEffectiveRole(user) !== UserRole.STUDENT) {
    return res.status(403).json({
      success: false,
      code: ErrorCode.AUTH_FORBIDDEN,
      message: "Students only",
    });
  }

  const username = String(user.username || "")
    .replace(/"/g, "")
    .trim()
    .toUpperCase();
  if (!username) {
    return res.status(401).json({ code: ErrorCode.AUTH_UNAUTHORIZED });
  }

  const cacheKey = studentHomeSummaryKey(username);
  const cached = await readCache(cacheKey);
  if (cached) {
    try {
      return res.json(JSON.parse(cached));
    } catch {
      /* recompute */
    }
  }

  try {
    const profile = await prisma.studentProfile.findUnique({
      where: { username },
      select: {
        cgpa: true,
        totalBacklogs: true,
        branch: true,
        year: true,
        name: true,
        batch: true,
      },
    });
    if (!profile) {
      return res.status(404).json({
        success: false,
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: "Profile not found",
      });
    }

    const [
      attendanceSettled,
      sgpaSettled,
      resultsSettled,
      registrationSettled,
      trendSettled,
      notices,
    ] = await Promise.all([
      queryRows<{ pct: number | null }>(
        studentAttendanceSql(ACADEMICS_SCHEMA),
        [username],
      ).then(
        (rows) => ({ ok: true as const, pct: numOrNull(rows[0]?.pct) }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<{ semester: string; sgpa: number }>(
        studentLatestSgpaSql(ACADEMICS_SCHEMA),
        [username],
      ).then(
        (rows) => ({ ok: true as const, row: rows[0] || null }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<{ subject: string; grade: number }>(
        studentLatestResultsSql(ACADEMICS_SCHEMA),
        [username],
      ).then(
        (rows) => ({ ok: true as const, rows }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<{
        semester_name: string;
        semester_status: string;
        subject_count: number;
      }>(studentRegistrationSql(ACADEMICS_SCHEMA), [
        username,
        String(profile.batch || "").toUpperCase(),
      ]).then(
        (rows) => ({ ok: true as const, row: rows[0] || null }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<SemesterTrendRow>(
        studentSemesterTrendSql(ACADEMICS_SCHEMA),
        [username],
      ).then(
        (rows) => ({ ok: true as const, trend: buildSemesterTrend(rows) }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
      queryRows<{
        id: string;
        title: string;
        content: string;
        link: string | null;
        createdAt: Date | string;
      }>(visibleNotificationsSql()).catch(() => []),
    ]);

    if (!attendanceSettled.ok) {
      console.warn(
        "[overview-summary] student attendance skipped:",
        attendanceSettled.error,
      );
    }
    if (!sgpaSettled.ok) {
      console.warn(
        "[overview-summary] student sgpa skipped:",
        sgpaSettled.error,
      );
    }
    if (!resultsSettled.ok) {
      console.warn(
        "[overview-summary] student results skipped:",
        resultsSettled.error,
      );
    }
    if (!registrationSettled.ok) {
      console.warn(
        "[overview-summary] student registration skipped:",
        registrationSettled.error,
      );
    }

    const registration = registrationStatus({
      semesterName: registrationSettled.ok
        ? registrationSettled.row?.semester_name || null
        : null,
      semesterStatus: registrationSettled.ok
        ? registrationSettled.row?.semester_status || null
        : null,
      subjectCount: registrationSettled.ok
        ? num(registrationSettled.row?.subject_count)
        : 0,
    });

    const payload = {
      success: true,
      data: {
        name: profile.name || "",
        branch: profile.branch || "",
        year: profile.year || "",
        cgpa: profile.cgpa > 0 ? Number(profile.cgpa.toFixed(2)) : null,
        backlogs: profile.totalBacklogs || 0,
        attendancePct: attendanceSettled.ok ? attendanceSettled.pct : null,
        latestSemester:
          sgpaSettled.ok && sgpaSettled.row
            ? String(sgpaSettled.row.semester)
            : null,
        latestSgpa:
          sgpaSettled.ok && sgpaSettled.row
            ? numOrNull(sgpaSettled.row.sgpa)
            : null,
        latestResults: resultsSettled.ok
          ? resultsSettled.rows.map((row) => ({
              subject: String(row.subject || "Subject"),
              grade: num(row.grade),
            }))
          : [],
        registration: {
          semesterName: registrationSettled.ok
            ? registrationSettled.row?.semester_name || null
            : null,
          status: registrationSettled.ok
            ? registrationSettled.row?.semester_status || null
            : null,
          registered: registration.registered,
          subjectCount: registrationSettled.ok
            ? num(registrationSettled.row?.subject_count)
            : 0,
          label: registration.label,
          detail: registration.detail,
          empty: registration.empty || !registrationSettled.ok,
        },
        trend: trendSettled.ok ? trendSettled.trend : [],
        notifications: notices.map((row) => ({
          id: String(row.id),
          title: String(row.title || "Campus update"),
          content: String(row.content || ""),
          link: row.link || null,
          createdAt:
            row.createdAt instanceof Date
              ? row.createdAt.toISOString()
              : String(row.createdAt || ""),
        })),
        partial: {
          attendance: !attendanceSettled.ok,
          results: !sgpaSettled.ok || !resultsSettled.ok,
          registration: !registrationSettled.ok,
        },
      },
    };

    await writeCache(cacheKey, JSON.stringify(payload));
    return res.json(payload);
  } catch (err) {
    console.error("[overview-summary] student error:", err);
    return res.status(500).json({
      success: false,
      code: ErrorCode.INTERNAL_SERVER_ERROR,
      message: "Failed to load your overview",
    });
  }
};
