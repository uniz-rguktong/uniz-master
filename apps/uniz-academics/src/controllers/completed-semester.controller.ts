import { Response } from "express";
import axios from "axios";
import prisma from "../utils/prisma.util";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import {
  SemesterMeta,
  TemplatePrefill,
  TemplateStudent,
  TemplateSubject,
  ValidationContext,
  applyCompletedSemester,
  buildCompletedSemesterWorkbook,
  parseCompletedSemesterWorkbook,
  semesterIdFor,
  summarize,
  validateCompletedSemester,
  validateMeta,
} from "../services/completed-semester.service";
import { invalidateStudentAcademicCaches } from "../utils/student-cache.util";

const GATEWAY_URL = (
  (process.env.DOCKER_ENV === "true"
    ? "http://uniz-gateway-api:3000/api/v1"
    : process.env.GATEWAY_URL) || "http://localhost:3000/api/v1"
).replace(/\/$/, "");
const USER_SERVICE_URL = (
  (process.env.DOCKER_ENV === "true"
    ? "http://uniz-user-service:3002"
    : process.env.USER_SERVICE_URL) || "http://localhost:3002"
).replace(/\/$/, "");
const INTERNAL_SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

/** Roles allowed to load or edit a whole semester of results. */
export const RESULTS_IMPORT_ROLES = [
  "webadmin",
  "coe",
  "director",
  "results_editor",
] as const;

function canImport(role?: string): boolean {
  return RESULTS_IMPORT_ROLES.includes(role as (typeof RESULTS_IMPORT_ROLES)[number]);
}

function readMeta(source: Record<string, unknown>): SemesterMeta {
  return {
    batch: String(source.batch || "").toUpperCase().trim(),
    year: String(source.year || "").toUpperCase().trim(),
    semester: String(source.semester || "").toUpperCase().trim(),
  };
}

async function fetchRoster(
  batch: string,
  authHeader: string | undefined,
): Promise<TemplateStudent[]> {
  try {
    const res = await axios.post(
      `${USER_SERVICE_URL}/student/search`,
      { batch, limit: 10000 },
      {
        headers: authHeader ? { Authorization: authHeader } : {},
        timeout: 60_000,
      },
    );
    const rows: Array<Record<string, unknown>> = res.data?.students || [];
    return rows
      .map((r) => ({
        id: String(r.username || r.id || "").toUpperCase(),
        name: String(r.name || ""),
        branch: String(r.branch || ""),
      }))
      .filter((s) => s.id)
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    console.warn("[completed-semester] roster lookup failed:", (error as Error).message);
    return [];
  }
}

async function fetchProfiles(usernames: string[]) {
  const out = new Map<string, { batch: string; branch: string; name: string }>();
  for (let i = 0; i < usernames.length; i += 500) {
    const part = usernames.slice(i, i + 500);
    const res = await axios.post(
      `${GATEWAY_URL}/profile/internal/bulk-profiles`,
      { usernames: part },
      { headers: { "x-internal-secret": INTERNAL_SECRET }, timeout: 60_000 },
    );
    for (const s of res.data?.students || []) {
      out.set(String(s.username || "").toUpperCase(), {
        batch: String(s.batch || ""),
        branch: String(s.branch || ""),
        name: String(s.name || ""),
      });
    }
  }
  return out;
}

/**
 * GET /academics/semester/completed/template?batch=O21&year=E3&semester=SEM-1
 * Prefilled with the subject catalogue, the batch roster and anything already stored.
 */
export const downloadCompletedSemesterTemplate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!canImport(req.user?.role as string)) {
    return res.status(403).json({ error: "Results import access required" });
  }
  const meta = readMeta(req.query as Record<string, unknown>);
  const metaError = validateMeta(meta);
  if (metaError) return res.status(400).json({ error: metaError });
  const semesterId = semesterIdFor(meta);

  try {
    const allocations = await prisma.branchAllocation.findMany({
      where: { semesterId },
      include: { subject: true },
    });
    let subjects: TemplateSubject[];
    if (allocations.length > 0) {
      subjects = allocations.map((a) => ({
        branch: a.subject.department,
        code: a.subject.code,
        name: a.subject.name,
        type: a.subjectType || "CORE",
        credits: Number(a.subject.credits),
      }));
    } else {
      const catalogue = await prisma.subject.findMany({
        where: { semester: `${meta.year}-${meta.semester}` },
        orderBy: [{ department: "asc" }, { code: "asc" }],
      });
      subjects = catalogue.map((s) => ({
        branch: s.department,
        code: s.code,
        name: s.name,
        type: "CORE",
        credits: Number(s.credits),
      }));
    }

    const students = await fetchRoster(meta.batch, req.headers.authorization);

    const [grades, attendance] = await Promise.all([
      prisma.grade.findMany({
        where: { semesterId },
        include: { subject: { select: { code: true } } },
      }),
      prisma.attendance.findMany({
        where: { semesterId },
        include: { subject: { select: { code: true } } },
      }),
    ]);
    const prefill: TemplatePrefill = {
      subjects,
      students,
      grades: new Map(),
      attendance: new Map(),
      remedials: [],
    };
    for (const g of grades) {
      if (g.attemptNumber === 1) {
        prefill.grades!.set(`${g.studentId}|${g.subject.code}`, g.grade);
      } else {
        prefill.remedials!.push({
          studentId: g.studentId,
          code: g.subject.code,
          attempt: g.attemptNumber,
          grade: g.grade,
          passDate: g.passDate ? g.passDate.toISOString().slice(0, 10) : "",
        });
      }
    }
    for (const a of attendance) {
      prefill.attendance!.set(`${a.studentId}|${a.subject.code}`, {
        total: a.totalClasses,
        attended: a.attendedClasses,
      });
    }

    const wb = await buildCompletedSemesterWorkbook(meta, prefill);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${semesterId}-completed-semester.xlsx"`,
    );
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("[completed-semester] template failed:", error);
    res.status(500).json({ error: "Could not build the template. Try again." });
  }
};

/**
 * POST /academics/semester/completed/import  (multipart: file, dryRun?)
 * Rejects anything that is not the current template; check-only by default
 * when `dryRun=true`.
 */
export const importCompletedSemester = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!canImport(req.user?.role as string)) {
    return res.status(403).json({ error: "Results import access required" });
  }
  if (!req.file?.buffer) {
    return res.status(400).json({ error: "Upload the completed-semester template (.xlsx)." });
  }
  if (!req.file.originalname.toLowerCase().endsWith(".xlsx")) {
    return res.status(400).json({
      error: "Only the .xlsx completed-semester template is accepted. CSV and .xls files are rejected.",
    });
  }
  const dryRun = req.body?.dryRun === true || req.body?.dryRun === "true";

  try {
    const parsed = await parseCompletedSemesterWorkbook(req.file.buffer);
    let ctx: ValidationContext = { profiles: new Map(), catalogue: new Map() };

    if (!parsed.issues.some((i) => i.sheet === "File" || i.sheet === "Semester")) {
      const ids = [
        ...new Set([
          ...parsed.results.map((r) => r.studentId),
          ...parsed.attendance.map((r) => r.studentId),
          ...parsed.remedials.map((r) => r.studentId),
        ]),
      ];
      const codes = [...new Set(parsed.subjects.map((s) => s.code))];
      const [profiles, subjects, base] = await Promise.all([
        fetchProfiles(ids),
        prisma.subject.findMany({ where: { code: { in: codes } } }),
        prisma.grade.findMany({
          where: { semesterId: parsed.semesterId, attemptNumber: 1 },
          select: { studentId: true, subject: { select: { code: true } } },
        }),
      ]);
      ctx = {
        profiles,
        catalogue: new Map(
          subjects.map((s) => [s.code, { id: s.id, name: s.name, credits: Number(s.credits) }]),
        ),
        existingBase: new Set(base.map((g) => `${g.studentId}|${g.subject.code}`)),
      };
    }

    const { errors, warnings } = validateCompletedSemester(parsed, ctx);
    const summary = errors.length === 0 || parsed.semesterId ? summarize(parsed) : null;

    if (errors.length > 0) {
      return res.status(dryRun ? 200 : 400).json({
        dryRun,
        ok: false,
        error: "The file needs fixes before it can be imported.",
        summary,
        errors: errors.slice(0, 500),
        errorCount: errors.length,
        warnings: warnings.slice(0, 200),
      });
    }
    if (dryRun) {
      return res.json({ dryRun: true, ok: true, summary, errors: [], warnings: warnings.slice(0, 200) });
    }

    const result = await applyCompletedSemester(parsed);
    const students = new Set<string>([
      ...parsed.results.map((r) => r.studentId),
      ...parsed.attendance.map((r) => r.studentId),
      ...parsed.remedials.map((r) => r.studentId),
    ]);
    await Promise.allSettled([...students].map((id) => invalidateStudentAcademicCaches(id)));

    return res.status(201).json({ ok: true, summary, warnings: warnings.slice(0, 200), ...result });
  } catch (error) {
    console.error("[completed-semester] import failed:", error);
    return res.status(500).json({ error: "The import failed and nothing was changed. Try again, or check the file." });
  }
};
