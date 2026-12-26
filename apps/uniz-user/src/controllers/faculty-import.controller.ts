import { Response } from "express";
import axios from "axios";
import { randomUUID } from "crypto";
import { prisma } from "../utils/prisma";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import { ErrorCode } from "../shared/error-codes";
import { UserRole } from "../shared/roles.enum";
import {
  FacultyRow,
  buildFacultyWorkbook,
  parseFacultyWorkbook,
  planSummary,
  validateFaculty,
} from "../services/faculty-import.service";

const GATEWAY_URL = (
  (process.env.DOCKER_ENV === "true"
    ? "http://uniz-gateway-api:3000/api/v1"
    : process.env.GATEWAY_URL) || "http://localhost:3000/api/v1"
).replace(/\/$/, "");
const AUTH_SERVICE_URL = (
  process.env.AUTH_SERVICE_URL || `${GATEWAY_URL}/auth`
).replace(/\/$/, "");
const SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();

const ALLOWED = [UserRole.WEBADMIN, UserRole.DIRECTOR, UserRole.COE];

function allowed(req: AuthenticatedRequest): boolean {
  return Boolean(req.user && ALLOWED.includes(req.user.role as UserRole));
}

/** GET /profile/admin/faculty/template — the strict workbook, prefilled with current staff. */
export const downloadFacultyTemplate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!allowed(req)) {
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN, message: "Access denied" });
  }
  try {
    const rows = await prisma.facultyProfile.findMany({ orderBy: { username: "asc" } });
    const wb = await buildFacultyWorkbook(
      rows.map((r) => ({
        Username: r.username,
        Name: r.name,
        Email: r.email,
        Department: r.department,
        Designation: r.designation,
        Role: r.role,
        Contact: r.contact,
      })),
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", 'attachment; filename="uniz-faculty-template.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("[faculty-import] template failed:", error);
    res.status(500).json({ message: "Could not build the template. Try again." });
  }
};

async function createLogin(row: FacultyRow): Promise<string | null> {
  try {
    await axios.post(
      `${AUTH_SERVICE_URL}/signup`,
      {
        username: row.username,
        password: `${row.username}@rguktong`,
        role: row.role,
        email: row.email,
      },
      { headers: { "x-internal-secret": SECRET }, timeout: 8000 },
    );
    return null;
  } catch (error) {
    const e = error as { response?: { data?: { message?: string } }; message?: string };
    return e.response?.data?.message || e.message || "login could not be created";
  }
}

/** POST /profile/admin/faculty/import (multipart: file, dryRun?) */
export const importFacultyWorkbook = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  if (!allowed(req)) {
    return res.status(403).json({ code: ErrorCode.AUTH_FORBIDDEN, message: "Access denied" });
  }
  const file = (req as unknown as { file?: { buffer: Buffer; originalname: string } }).file;
  if (!file?.buffer) {
    return res.status(400).json({ message: "Upload the faculty template (.xlsx)." });
  }
  if (!/\.xlsx$/i.test(file.originalname)) {
    return res.status(400).json({
      message: "Only the .xlsx faculty template is accepted. CSV and .xls files are rejected.",
    });
  }
  const dryRun = req.body?.dryRun === true || req.body?.dryRun === "true";

  try {
    const parsed = await parseFacultyWorkbook(file.buffer);

    const usernames = parsed.rows.map((r) => r.username);
    const emails = parsed.rows.map((r) => r.email).filter(Boolean);
    const [existingProfiles, emailOwners, students] = await Promise.all([
      prisma.facultyProfile.findMany({
        where: { username: { in: usernames } },
        select: { username: true, email: true, role: true },
      }),
      prisma.facultyProfile.findMany({
        where: { email: { in: emails } },
        select: { username: true, email: true },
      }),
      prisma.studentProfile.findMany({
        where: { username: { in: usernames.map((u) => u.toUpperCase()) } },
        select: { username: true },
      }),
    ]);

    const { errors, warnings, plan } = validateFaculty(parsed, {
      existing: new Map(existingProfiles.map((r) => [r.username.toLowerCase(), r])),
      emails: new Map(emailOwners.map((r) => [r.email.toLowerCase(), r.username.toLowerCase()])),
      studentUsernames: new Set(students.map((s) => s.username.toLowerCase())),
    });
    const summary = planSummary(plan);

    if (errors.length > 0) {
      return res.status(dryRun ? 200 : 400).json({
        success: false,
        ok: false,
        dryRun,
        message: "The file needs fixes before it can be imported.",
        summary,
        errors: errors.slice(0, 500),
        errorCount: errors.length,
        warnings: warnings.slice(0, 200),
      });
    }
    if (dryRun) {
      return res.json({ success: true, ok: true, dryRun: true, summary, errors: [], warnings: warnings.slice(0, 200) });
    }

    const failed: Array<{ username: string; message: string }> = [];
    let created = 0;
    let updated = 0;

    for (const r of plan.create) {
      const profile = await prisma.facultyProfile.create({
        data: {
          id: randomUUID(),
          username: r.username,
          name: r.name,
          email: r.email,
          department: r.department,
          designation: r.designation || "Faculty",
          role: r.role,
          contact: r.contact,
        },
      });
      const authError = await createLogin(r);
      if (authError) {
        // Never leave a profile without a login.
        await prisma.facultyProfile.delete({ where: { id: profile.id } }).catch(() => undefined);
        failed.push({ username: r.username, message: `Login was not created: ${authError}` });
      } else {
        created += 1;
      }
    }
    for (const r of plan.update) {
      await prisma.facultyProfile.update({
        where: { username: r.username },
        data: {
          name: r.name,
          department: r.department,
          designation: r.designation || "Faculty",
          contact: r.contact,
        },
      });
      updated += 1;
    }

    return res.status(failed.length ? 207 : 201).json({
      success: failed.length === 0,
      ok: failed.length === 0,
      created,
      updated,
      failed,
      warnings: warnings.slice(0, 200),
      summary,
    });
  } catch (error) {
    console.error("[faculty-import] import failed:", error);
    return res.status(500).json({ message: "The import failed. Check the file and try again." });
  }
};
