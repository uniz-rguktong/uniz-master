import { Response } from "express";
import prisma from "../utils/prisma.util";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import {
  BASE_DEPARTMENTS,
  buildSubjectWorkbook,
  parseSubjectWorkbook,
  validateSubjects,
} from "../services/subject-import.service";

// The same roles that can add a subject one at a time.
const ALLOWED = ["webadmin", "dean", "director", "hod"];

function allowed(req: AuthenticatedRequest): boolean {
  return Boolean(req.user && ALLOWED.includes(req.user.role as string));
}

const denied = { success: false, message: "Required role: Dean or HOD" };

/** GET /academics/subjects/template */
export const getSubjectTemplate = async (req: AuthenticatedRequest, res: Response) => {
  if (!allowed(req)) return res.status(403).json(denied);
  try {
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", 'attachment; filename="uniz-subjects-template.xlsx"');
    await buildSubjectWorkbook().xlsx.write(res);
    res.end();
  } catch (e) {
    console.error("[Academics] getSubjectTemplate Error:", e);
    res.status(500).json({ success: false, message: "Could not build the template." });
  }
};

/**
 * POST /academics/subjects/import (multipart: file).
 * `?dryRun=true` only checks. Otherwise every row is saved, or none are.
 */
export const importSubjects = async (req: AuthenticatedRequest, res: Response) => {
  if (!allowed(req)) return res.status(403).json(denied);
  const file = req.file;
  if (!file?.buffer || !/\.xlsx$/i.test(file.originalname)) {
    return res.status(400).json({ success: false, message: "Upload the subject template (.xlsx)." });
  }
  const dryRun = String(req.query.dryRun) === "true";

  try {
    const parsed = await parseSubjectWorkbook(file.buffer);
    const codes = parsed.rows.map((r) => r.Code.toUpperCase());
    const [existing, known] = await Promise.all([
      prisma.subject.findMany({
        where: { code: { in: codes } },
        select: { code: true, department: true },
      }),
      prisma.subject.findMany({ distinct: ["department"], select: { department: true } }),
    ]);
    const ownDepartment =
      req.user!.role === "hod" ? req.user!.username.split("_")[1]?.toUpperCase() || "" : null;
    const result = validateSubjects(parsed.rows, {
      existing: new Map(existing.map((s) => [s.code, { department: s.department }])),
      departments: new Set([
        ...BASE_DEPARTMENTS,
        ...known.map((k) => k.department.toUpperCase()),
      ]),
      ownDepartment,
    });
    const errors = [...parsed.errors, ...result.errors];
    const summary = { create: result.create, update: result.update, total: parsed.rows.length };

    if (errors.length) {
      return res.status(dryRun ? 200 : 400).json({
        success: false,
        ok: false,
        message: "The file needs fixes before it can be imported.",
        summary,
        errors: errors.slice(0, 500),
        errorCount: errors.length,
      });
    }
    if (dryRun) return res.json({ success: true, ok: true, summary, errors: [] });

    await prisma.$transaction(
      result.subjects.map((s) =>
        prisma.subject.upsert({
          where: { code: s.code },
          update: { name: s.name, credits: s.credits, department: s.department, semester: s.semester },
          create: { id: s.code, ...s },
        }),
      ),
    );
    return res.status(201).json({
      success: true,
      ok: true,
      summary,
      created: result.create,
      updated: result.update,
    });
  } catch (e) {
    console.error("[Academics] importSubjects Error:", e);
    return res.status(500).json({ success: false, message: "The import failed. Nothing was saved." });
  }
};
