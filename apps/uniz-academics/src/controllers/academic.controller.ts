import { Response, Request } from "express";
import { AuthenticatedRequest } from "../middlewares/auth.middleware";
import ExcelJS from "exceljs";
import axios from "axios";
import prisma from "../utils/prisma.util";
import { invalidateStudentAcademicCaches } from "../utils/student-cache.util";
import { ErrorCode } from "../shared/error-codes";
import { sanitizeLog } from "@uniz/shared";
import { canWriteAcademicRecords } from "../utils/academic-write-access";
import {
  ATTENDANCE_TEMPLATE_HEADERS,
  GRADES_TEMPLATE_HEADERS,
  LegacyTemplateKind,
  addTemplateMarker,
  checkTemplate,
  checkUploadExtension,
} from "../utils/strict-template.util";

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

const getHeaders = (token: string) => ({ headers: { Authorization: token } });
const getInternalHeaders = () => ({
  headers: { "x-internal-secret": process.env.INTERNAL_SECRET || "uniz-core" },
});

import { mapGradeToPoint, getGpaDialogue } from "../utils/helpers.util";
import {
  matchesSemesterSelection,
  semesterRank,
  semesterRankFromSelection,
  summarizeGrades,
} from "../utils/grades.util";
import { setNoStore } from "../utils/http.util";
import {
  buildSubjectSnapshot,
  displaySubjectCode,
  displaySubjectName,
  resolveDisplaySubjectCode,
} from "../utils/subject-snapshot.util";
import { randomUUID } from "crypto";
import { redis, notificationQueue } from "../utils/redis.util";
import { processNextBatch } from "../services/upload.service";
import { generateResultPdf, generateAttendancePdf } from "../utils/pdf.util";
import {
  loadTemplateSubjectsFromSemester,
  resolveAcademicSemesterId,
} from "../utils/semester-subject.util";
import {
  validateAttendanceUploadRows,
  validateGradesUploadRows,
} from "../services/academic-upload-validation.service";
import { uploadRejected } from "../utils/excel-strict-validation.util";

async function loadAcademicCodesBySubject(
  subjectIds: string[],
  opts?: { branch?: string; academicSemesterId?: string },
): Promise<Map<string, string>> {
  if (!subjectIds.length) return new Map();

  let semesterId = opts?.academicSemesterId;
  if (semesterId) {
    semesterId = (await resolveAcademicSemesterId(semesterId)) || semesterId;
  }
  if (!semesterId) {
    const sem = await prisma.academicSemester.findFirst({
      where: {
        status: {
          in: ["REGISTRATION_OPEN", "REGISTRATION_CLOSED", "APPROVED"],
        },
      },
      orderBy: { createdAt: "desc" },
    });
    semesterId = sem?.id;
  }
  if (!semesterId) return new Map();

  const branch =
    opts?.branch && String(opts.branch).toUpperCase() !== "ALL"
      ? String(opts.branch).toUpperCase()
      : undefined;

  const allocs = await prisma.branchAllocation.findMany({
    where: {
      semesterId,
      subjectId: { in: subjectIds },
      ...(branch ? { branch: { equals: branch, mode: "insensitive" } } : {}),
    },
    select: { subjectId: true, customCode: true },
  });

  return new Map(
    allocs
      .filter((a) => a.customCode?.trim())
      .map((a) => [a.subjectId, a.customCode!.trim().toUpperCase()]),
  );
}

// GPA calculation and templates use database-provided subject credits.
// GRADE_MAP / mapGradeToPoint live in helpers.util.ts.

export const getUploadProgress = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user)
    return res.status(401).json({ success: false, message: "Unauthorized" });

  try {
    setNoStore(res);

    const uploadId = req.query.uploadId as string;

    if (uploadId) {
      const uploadKey = `upload:progress:${uploadId}`;
      const progressData = await redis.get(uploadKey);

      if (progressData) {
        const progress = JSON.parse(progressData);

        // --- SELF-HEALING: JUMP START STUCK JOBS ---
        // If status is 'queued' or 'processing' but no activity for > 15 seconds,
        // it means the trigger likely failed or timed out. Poke it!
        const isStuck =
          (progress.status === "queued" || progress.status === "processing") &&
          Date.now() - (progress.lastActive || 0) > 15000;

        if (isStuck) {
          console.log(
            "[Academics] 🚨 Job %s appears stuck. Jump-starting via Progress Poll (Direct)...",
            sanitizeLog(uploadId),
          );
          // Fire and forget direct call to prevent blocking the user
          // Using a recursive helper to handle the 'continued' state
          const runStuck = async () => {
            let result;
            do {
              result = await processNextBatch();
            } while (result && result.status === "continued");
          };
          runStuck().catch((e) =>
            console.error("[Academics] Stuck jump-start error:", e),
          );
        }

        return res.json({
          success: true,
          progress,
        });
      }
      return res.status(404).json({
        success: false,
        message: "Upload not found or expired",
      });
    }

    // Fallback: Check by username for backwards compatibility
    const uploadKey = `upload:progress:${user.username}`;
    const uploadProgress = await redis.get(uploadKey);
    if (uploadProgress) {
      return res.json({ success: true, progress: JSON.parse(uploadProgress) });
    }

    // Fallback to Publish Progress
    const publishKey = `publish:progress:${user.username}`;
    const publishProgress = await redis.get(publishKey);
    if (publishProgress) {
      return res.json({ success: true, progress: JSON.parse(publishProgress) });
    }

    return res.json({ success: true, progress: { status: "idle" } });
  } catch (e: any) {
    console.error("Progress fetch error:", e);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve progress at this time.",
    });
  }
};

export const getPublishProgress = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user) {
    console.log("Publish progress error: No user in request");
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }

  try {
    setNoStore(res);

    const key = `publish:progress:${user.username}`;
    const progress = await redis.get(key);
    console.log(
      "Fetching publish progress for %s, key: %s, found: %s",
      sanitizeLog(user.username),
      sanitizeLog(key),
      !!progress,
    );

    return res.status(200).json({
      success: true,
      progress: progress ? JSON.parse(progress) : { status: "idle" },
    });
  } catch (e: any) {
    console.error("Publish progress fetch error:", e);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve publish progress.",
    });
  }
};

export const getBatchGrades = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user || user.role === "student")
    return res
      .status(403)
      .json({ success: false, message: "Students cannot access batch grades" });

  const {
    branch,
    year,
    semesterId,
    failedOnly,
    page = 1,
    limit = 50,
  } = req.query;
  const p = Math.max(1, Number(page));
  const l = Math.max(1, Math.min(200, Number(limit)));
  const skip = (p - 1) * l;

  try {
    // Query values can arrive as arrays or objects (?year[]=x); only plain
    // strings are accepted so string methods below cannot be tricked.
    const queryString = (v: unknown): string | undefined =>
      typeof v === "string" ? v : undefined;
    let semesterIdFilter: any = undefined;
    const sem = queryString(semesterId);
    const y = queryString(year);
    const branchFilter = queryString(branch);

    if (sem && y) {
      if (sem.includes(y)) {
        semesterIdFilter = sem;
      } else {
        const semStr = String(sem).toUpperCase();
        const yearStr = String(y).toUpperCase();
        semesterIdFilter = semStr.includes(yearStr)
          ? semStr
          : { endsWith: `${yearStr}-${semStr}` };
      }
    } else if (sem) {
      semesterIdFilter = { endsWith: `-${sem.toUpperCase()}` };
    }

    const where: any = {
      semesterId: semesterIdFilter || undefined,
      subject: {
        department: branchFilter || undefined,
        code: y ? { contains: `-${y}-` } : undefined,
      },
    };

    if (failedOnly === "true") {
      where.grade = { lte: 0 };
    }

    // Step 1: Get total count and paginated students
    // Optimization: Count distinct students first
    const counts = await prisma.grade.groupBy({
      by: ["studentId"],
      where,
    });
    const totalStudentsCount = counts.length;

    const studentIdsOnPageResult = await prisma.grade.findMany({
      where,
      select: { studentId: true },
      distinct: ["studentId"],
      skip,
      take: l,
      orderBy: { studentId: "asc" },
    });

    const studentIds = studentIdsOnPageResult.map((s: any) => s.studentId);

    // Step 2: Fetch all grades for these specific students on this page/semester
    const grades = await prisma.grade.findMany({
      where: {
        ...where,
        studentId: { in: studentIds },
      },
      select: {
        id: true,
        studentId: true,
        grade: true,
        semesterId: true,
        subject: {
          select: {
            code: true,
            name: true,
            credits: true,
          },
        },
      },
    });

    // Fetch student profiles for context
    let studentProfiles: any[] = [];

    try {
      if (studentIds.length > 0) {
        // OPTIMIZATION: Use internal search for batch context if possible,
        // but since user-service might be on a different Vercel instance, we use Gateway with high limit for batching.
        const profilesRes = await axios.post(
          `${GATEWAY_URL}/profile/student/search`,
          {
            branch: branch || undefined,
            year: year || undefined,
            usernames: studentIds, // Use usernames explicitly
            limit: l,
          },
          {
            ...getHeaders(req.headers.authorization || ""),
            timeout: 5000,
          },
        );
        studentProfiles = profilesRes.data.students || [];
      }
    } catch (err) {
      console.warn("Failed to fetch student profiles for batch grades:", err);
    }

    // Create a lookup map for profiles
    const profileMap = new Map(
      studentProfiles.map((p: any) => [p.username, p]),
    );

    // Group by Student
    const grouped: Record<string, any> = {};

    grades.forEach((g: any) => {
      if (!grouped[g.studentId]) {
        const profile = profileMap.get(g.studentId) || {};
        grouped[g.studentId] = {
          studentId: g.studentId,
          name: profile.name || "Unknown",
          branch: profile.branch || branch || "N/A",
          year: profile.year || year || "N/A",
          batch: profile.batch || "N/A",
          records: [],
        };
      }
      grouped[g.studentId].records.push({
        subjectCode: displaySubjectCode(g),
        subjectName: displaySubjectName(g),
        grade: g.grade,
        credits: g.subject.credits,
        semesterId: g.semesterId,
        id: g.id,
      });
    });

    const studentsList = Object.values(grouped);

    return res.json({
      success: true,
      summary: {
        totalStudents: totalStudentsCount,
        pageCount: studentsList.length,
        totalRecords: grades.length,
        failedRecords: grades.filter((g: any) => g.grade <= 0).length,
        timestamp: new Date().toISOString(),
      },
      meta: {
        total: totalStudentsCount,
        page: p,
        limit: l,
        totalPages: Math.ceil(totalStudentsCount / l),
      },
      students: studentsList,
    });
  } catch (e: any) {
    console.error("[Academics] getBatchGrades Error:", e);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve batch grades at this time.",
    });
  }
};

export const getGrades = async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  if (!user) return res.status(401).json({ success: false });

  const targetStudentId = (
    (req.query.studentId as string) || user.username
  ).toUpperCase();

  // Security check
  if (targetStudentId !== user.username && user.role === "student") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  const { semester, year } = req.query;
  const sem = semester as string;
  const y = year as string;

  try {
    const isFiltered = sem || y;
    const cacheKey = `grades_v3:${targetStudentId.toUpperCase()}`;

    if (!isFiltered) {
      const cached = await redis.get(cacheKey);
      if (cached) {
        return res.json({ ...JSON.parse(cached), source: "cache" });
      }
    }

    // studentId is canonically uppercase; exact match uses the btree index
    // (mode:"insensitive" would force a sequential scan).
    const where: any = {
      studentId: targetStudentId,
    };

    let semesterIdFilter: any = undefined;
    if (sem && y) {
      const semStr = String(sem).toUpperCase();
      const yearStr = String(y).toUpperCase();
      semesterIdFilter = semStr.includes(yearStr)
        ? semStr
        : { endsWith: `${yearStr}-${semStr}` };
    } else if (sem) {
      semesterIdFilter = { endsWith: `-${sem.toUpperCase()}` };
    } else if (y) {
      semesterIdFilter = { startsWith: `${y.toUpperCase()}-` };
    }

    // Read the whole transcript once: CGPA is cumulative, so filtering the DB
    // query down to the visible semester would turn CGPA into SGPA.
    const [allGrades, attendance] = await Promise.all([
      prisma.grade.findMany({
        where,
        select: {
          id: true,
          subjectId: true,
          semesterId: true,
          grade: true,
          isRemedial: true,
          attemptNumber: true,
          passDate: true,
          updatedAt: true,
          subject: {
            select: {
              code: true,
              name: true,
              credits: true,
              department: true,
            },
          },
        },
        orderBy: [{ semesterId: "desc" }, { attemptNumber: "asc" }],
      }),
      prisma.attendance.findMany({
        where: {
          studentId: targetStudentId,
          semesterId: semesterIdFilter || undefined,
        },
        select: {
          id: true,
          semesterId: true,
          totalClasses: true,
          attendedClasses: true,
          subjectId: true,
        },
      }),
    ]);

    const grades = isFiltered
      ? allGrades.filter((grade) =>
          matchesSemesterSelection(grade.semesterId, y, sem),
        )
      : allGrades;

    const cutoffRank = isFiltered ? semesterRankFromSelection(y, sem) : null;
    const summary = summarizeGrades(allGrades, cutoffRank);

    // Only return GPA keys for the semester(s) on screen. The frontend uses
    // the first key as SGPA, and CGPA is supplied separately.
    const visibleSemesterIds = new Set(grades.map((grade) => grade.semesterId));
    const gpaResults = isFiltered
      ? Object.fromEntries(
          Object.entries(summary.gpaBySemester).filter(([semesterId]) =>
            visibleSemesterIds.has(semesterId),
          ),
        )
      : summary.gpaBySemester;

    const selectedSemesterId =
      grades[0]?.semesterId ||
      (sem && y
        ? Object.keys(summary.gpaBySemester).find(
            (semesterId) =>
              semesterRank(semesterId) === semesterRankFromSelection(y, sem),
          )
        : undefined) ||
      (sem ? sem.toUpperCase() : undefined);

    // 2. Generate GPA-based Motivational Message
    const latestSemId = Object.keys(gpaResults).sort().pop();
    const gpaForDialogue = latestSemId
      ? gpaResults[latestSemId].gpa
      : summary.cgpa;
    const motivation = getGpaDialogue(gpaForDialogue);

    // 3. Group by Attempt for UI Display
    const attemptsGrouped: Record<string, any[]> = {};
    grades.forEach((g: any) => {
      const attemptLabel =
        g.attemptNumber === 1
          ? "REGULAR RESULTS"
          : `REMEDIAL RESULTS ${g.attemptNumber > 2 ? `- ${g.attemptNumber - 1}` : ""}`;

      if (!attemptsGrouped[attemptLabel]) attemptsGrouped[attemptLabel] = [];
      attemptsGrouped[attemptLabel].push(g);
    });

    const attempts = Object.keys(attemptsGrouped).map((label) => ({
      label,
      grades: attemptsGrouped[label],
    }));

    const responsePayload = {
      success: true,
      grades,
      semesterId: selectedSemesterId,
      attempts, // New grouped structure
      gpa: gpaResults,
      cgpa: summary.cgpa,
      totalCredits: summary.totalCredits,
      totalBacklogs: summary.totalBacklogs,
      motivation,
    };

    // 3. Set Cache (Highly responsive 1s TTL)
    // 4. Populate Cache (1s TTL to prevent burst load but allow real-time updates)
    if (!isFiltered) {
      await redis.setex(cacheKey, 1, JSON.stringify(responsePayload));

      // NEW: SYNC TO USER SERVICE FOR INTELLIGENCE DASHBOARD
      // Fire and forget to avoid blocking the response
      const syncToUser = async () => {
        try {
          await axios.post(
            `${USER_SERVICE_URL}/internal/sync-student-stats`,
            {
              studentId: targetStudentId,
              cgpa: responsePayload.cgpa,
              totalBacklogs: responsePayload.totalBacklogs,
            },
            {
              headers: {
                "x-internal-secret": process.env.INTERNAL_SECRET || "uniz-core",
              },
              timeout: 2000,
            },
          );
        } catch (err: any) {
          console.warn(
            "[Academics] Failed to sync stats for %s:",
            sanitizeLog(targetStudentId),
            sanitizeLog(err.message),
          );
        }
      };
      syncToUser();
    }

    return res.json({
      ...responsePayload,
      source: isFiltered ? "db (filtered)" : "db (calculated)",
    });
  } catch (e: any) {
    console.error("getGrades error:", e);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve academic records.",
    });
  }
};

export const addGrades = async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user;
  if (!user || !canWriteAcademicRecords(user.role as string)) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }

  const { studentId: rawStudentId, semesterId, grades } = req.body;
  const studentId = String(rawStudentId || "").toUpperCase();

  try {
    // Resolve subject semesters to ensure canonical format
    const subjectIds = grades.map((g: any) => g.subjectId);
    const resolvedSubjects = await prisma.subject.findMany({
      where: { id: { in: subjectIds } },
    });
    const subMap = new Map(
      resolvedSubjects.map((s: any) => [s.id, s.semester]),
    );

    const results = await Promise.all(
      grades.map((g: any) => {
        const canonicalSemester =
          semesterId || subMap.get(g.subjectId) || "SEM-1";
        const subject = resolvedSubjects.find((s: any) => s.id === g.subjectId);
        const snapshot = subject
          ? buildSubjectSnapshot({
              code: subject.code,
              catalogName: subject.name,
              subjectNameOverride: g.subjectNameOverride,
            })
          : null;
        return prisma.grade.upsert({
          where: {
            studentId_subjectId_semesterId_attemptNumber: {
              studentId,
              subjectId: g.subjectId,
              semesterId: canonicalSemester,
              attemptNumber: 1, // AddGrades usually for Regular
            },
          },
          update: {
            grade: g.grade,
            subjectNameOverride: g.subjectNameOverride,
            ...(snapshot
              ? {
                  subjectCode: snapshot.subjectCode,
                  subjectName: snapshot.subjectName,
                }
              : {}),
            updatedAt: new Date(),
          },
          create: {
            studentId,
            subjectId: g.subjectId,
            semesterId: canonicalSemester,
            grade: g.grade,
            subjectNameOverride: g.subjectNameOverride,
            ...(snapshot
              ? {
                  subjectCode: snapshot.subjectCode,
                  subjectName: snapshot.subjectName,
                }
              : {}),
          },
        });
      }),
    );

    await invalidateStudentAcademicCaches(studentId);

    return res.json({ success: true, count: results.length });
  } catch (e: any) {
    if (e.code === "P2003") {
      return res.status(400).json({
        success: false,
        message: "The provided Student or Subject details are invalid.",
      });
    }
    return res.status(500).json({
      success: false,
      message: "An unexpected error occurred while adding grades.",
    });
  }
};

export const bulkUpdateGrades = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { updates } = req.body; // Array of { studentId, subjectId, semesterId, grade }
  const user = req.user;

  if (!user || !canWriteAcademicRecords(user.role as string)) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }

  if (!Array.isArray(updates)) {
    return res
      .status(400)
      .json({ success: false, message: "updates must be an array" });
  }

  try {
    // Pre-fetch all needed subjects to avoid N+1 queries during resolution
    const subjectCodes = updates.map((u) => u.subjectId);
    const subjects = await prisma.subject.findMany({
      where: {
        OR: [{ id: { in: subjectCodes } }, { code: { in: subjectCodes } }],
      },
    });

    const subjectMap = new Map();
    subjects.forEach((s: any) => {
      subjectMap.set(s.id, s);
      subjectMap.set(s.code, s);
    });

    const results = await Promise.all(
      updates.map(async (u) => {
        const subject = subjectMap.get(u.subjectId);

        if (!subject) {
          throw new Error(`Subject [${u.subjectId}] not found.`);
        }

        const resolvedSubjectId = subject.id;
        const canonicalSemester = u.semesterId || subject.semester || "SEM-1";
        const snapshot = buildSubjectSnapshot({
          code: subject.code,
          catalogName: subject.name,
          subjectNameOverride: u.subjectNameOverride,
        });

        const pointValue = mapGradeToPoint(u.grade);
        if (pointValue < 0 || pointValue > 10) {
          throw new Error(
            `Invalid grade point ${pointValue} for ${u.studentId}`,
          );
        }

        const studentId = String(u.studentId || "").toUpperCase();
        const batch = studentId.substring(0, 3);

        // 1. Find the existing entries for this student, subject and attempt.
        // Other attempts (remedials) are separate records and must survive.
        const attemptNumber = Math.max(1, Math.trunc(Number(u.attemptNumber)) || 1);
        const existingGrades = await prisma.grade.findMany({
          where: {
            studentId,
            subjectId: resolvedSubjectId,
            attemptNumber,
          },
        });

        // Target Record: the one that HAS the correct canonical semesterID
        const canonicalMatch = existingGrades.find(
          (g: any) => g.semesterId === canonicalSemester,
        );

        if (canonicalMatch) {
          // If we found a canonical record, we update it.
          // ALSO delete any "ghost" records that might exist in wrong buckets (like E2-SEM-1)
          // to keep the unique constraint and GPA summary clean.
          if (existingGrades.length > 1) {
            await prisma.grade.deleteMany({
              where: {
                studentId,
                subjectId: resolvedSubjectId,
                attemptNumber,
                id: { not: canonicalMatch.id },
              },
            });
          }

          return prisma.grade.update({
            where: { id: canonicalMatch.id },
            data: {
              grade: pointValue,
              batch,
              subjectNameOverride: u.subjectNameOverride,
              subjectCode: snapshot.subjectCode,
              subjectName: snapshot.subjectName,
              updatedAt: new Date(),
            },
          });
        } else if (existingGrades.length > 0) {
          // If no canonical record exists but "alternate" ones do (e.g. user previously manually added E2-SEM-1):
          // Pick one to "fix" into the canonical format, and delete the rest.
          const targetId = existingGrades[0].id;

          await prisma.grade.deleteMany({
            where: {
              studentId,
              subjectId: resolvedSubjectId,
              attemptNumber,
              id: { not: targetId },
            },
          });

          return prisma.grade.update({
            where: { id: targetId },
            data: {
              semesterId: canonicalSemester,
              grade: pointValue,
              batch,
              subjectNameOverride: u.subjectNameOverride,
              subjectCode: snapshot.subjectCode,
              subjectName: snapshot.subjectName,
              updatedAt: new Date(),
            },
          });
        } else {
          // CREATE new record if none exist at all
          return prisma.grade.create({
            data: {
              studentId,
              subjectId: resolvedSubjectId,
              semesterId: canonicalSemester,
              attemptNumber,
              isRemedial: attemptNumber > 1,
              grade: pointValue,
              batch,
              subjectNameOverride: u.subjectNameOverride,
              subjectCode: snapshot.subjectCode,
              subjectName: snapshot.subjectName,
            },
          });
        }
      }),
    );

    try {
      const uniqueStudentIds = [
        ...new Set(updates.map((u) => String(u.studentId || "").toUpperCase())),
      ];
      await Promise.all(
        uniqueStudentIds.map((sid) => invalidateStudentAcademicCaches(sid)),
      );
    } catch (redisErr) {
      console.warn("Cache invalidation skipped (Redis unreachable)");
    }

    return res.json({
      success: true,
      message: `Successfully updated ${results.length} records`,
      count: results.length,
    });
  } catch (e: any) {
    if (e.code === "P2003") {
      // Foreign Key Violation
      return res.status(400).json({
        success: false,
        message: "Cannot update grades: One or more IDs provided are invalid.",
      });
    }
    // Handle custom thrown errors (like "Subject not found")
    if (e instanceof Error) {
      return res.status(400).json({ success: false, message: e.message });
    }
    return res
      .status(500)
      .json({ success: false, message: "Bulk grade update failed." });
  }
};

export const getAttendance = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user) return res.status(401).json({ success: false });

  const targetStudentId = (
    (req.query.studentId as string) || user.username
  ).toUpperCase();

  // Security check
  if (targetStudentId !== user.username && user.role === "student") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  try {
    const { semester, year } = req.query;
    const sem = semester as string;
    const y = year as string;

    // studentId is canonically uppercase; exact match uses the btree index
    // (mode:"insensitive" would force a sequential scan).
    const where: any = {
      studentId: targetStudentId,
    };

    let semesterIdFilter: any = undefined;
    if (sem && y) {
      const semStr = String(sem).toUpperCase();
      const yearStr = String(y).toUpperCase();
      semesterIdFilter = semStr.includes(yearStr)
        ? semStr
        : { endsWith: `${yearStr}-${semStr}` };
    } else if (sem) {
      semesterIdFilter = { endsWith: `-${sem.toUpperCase()}` };
    } else if (y) {
      semesterIdFilter = { startsWith: `${y.toUpperCase()}-` };
    }

    if (semesterIdFilter) {
      where.semesterId = semesterIdFilter;
    }

    const attendance = await prisma.attendance.findMany({
      where,
      include: { subject: true },
      orderBy: { semesterId: "desc" },
    });

    // Calculate summaries and percentages
    const attendanceWithInsights = attendance.map((a: any) => ({
      ...a,
      percentage:
        a.totalClasses > 0
          ? parseFloat(((a.attendedClasses / a.totalClasses) * 100).toFixed(2))
          : 0,
    }));

    const summary: Record<string, any> = {};
    attendance.forEach((a: any) => {
      if (!summary[a.semesterId]) {
        summary[a.semesterId] = { total: 0, attended: 0 };
      }
      summary[a.semesterId].total += a.totalClasses;
      summary[a.semesterId].attended += a.attendedClasses;
    });

    for (const sem in summary) {
      summary[sem].percentage =
        summary[sem].total > 0
          ? parseFloat(
              ((summary[sem].attended / summary[sem].total) * 100).toFixed(2),
            )
          : 0;
    }

    return res.json({
      success: true,
      attendance: attendanceWithInsights,
      summary,
    });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const addAttendance = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (!user || !canWriteAcademicRecords(user.role as string)) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }
  const { subjectId, records } = req.body;

  if (!Array.isArray(records)) {
    return res
      .status(400)
      .json({ success: false, message: "records must be an array" });
  }

  try {
    const subject = await prisma.subject.findUnique({
      where: { id: subjectId },
    });
    if (!subject) {
      return res
        .status(400)
        .json({ success: false, message: "Subject not found" });
    }

    // Validation
    for (const r of records) {
      if (r.attended < 0 || r.total < 0) {
        return res.status(400).json({
          success: false,
          message: "Attendance values cannot be negative",
        });
      }
      if (r.attended > r.total) {
        return res.status(400).json({
          success: false,
          message: "Attended classes cannot exceed total classes",
        });
      }
    }

    const results = await Promise.all(
      records.map((r: any) => {
        const snapshot = buildSubjectSnapshot({
          code: subject.code,
          catalogName: subject.name,
          subjectNameOverride: r.subjectNameOverride,
        });
        return prisma.attendance.upsert({
          where: {
            studentId_subjectId_semesterId: {
              studentId: r.studentId,
              subjectId,
              semesterId: r.semesterId || "CURRENT",
            },
          },
          update: {
            attendedClasses: r.attended,
            totalClasses: r.total,
            subjectCode: snapshot.subjectCode,
            subjectName: snapshot.subjectName,
          },
          create: {
            studentId: r.studentId,
            subjectId,
            semesterId: r.semesterId || "CURRENT",
            attendedClasses: r.attended,
            totalClasses: r.total,
            subjectCode: snapshot.subjectCode,
            subjectName: snapshot.subjectName,
          },
        });
      }),
    );
    return res.json({ success: true, count: results.length });
  } catch (e) {
    return res.status(500).json({ success: false });
  }
};

export const publishResults = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const user = req.user;
  if (
    !user ||
    !["webadmin", "director", "dean"].includes(user.role as string)
  ) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }

  const { semesterId, year } = req.body;

  // Validation
  const validYears = ["E1", "E2", "E3", "E4"];
  const validSems = ["SEM-1", "SEM-2"];

  if (!semesterId || !validSems.includes(semesterId.toUpperCase())) {
    return res.status(400).json({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "Invalid or missing semesterId. Valid values are: SEM-1, SEM-2",
    });
  }

  if (!year || !validYears.includes(year.toUpperCase())) {
    return res.status(400).json({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "Invalid or missing year. Valid values are: E1, E2, E3, E4",
    });
  }

  const authHeader = req.headers.authorization as string;

  // Background process
  const processPublishing = async () => {
    try {
      console.log(
        "[GRADES-PUBLISH] Starting for %s, Year: %s",
        sanitizeLog(semesterId),
        sanitizeLog(year),
      );
      const cleanYear = year
        ? String(year).toUpperCase().replace(/^0/, "O")
        : undefined;

      const where: any = {};

      // Smart semester matching
      if (semesterId && cleanYear) {
        // If both are provided, we check if semesterId already contains the year
        if (semesterId.toUpperCase().includes(cleanYear)) {
          where.semesterId = semesterId.toUpperCase();
        } else {
          // Try both padded and separate
          where.OR = [
            { semesterId: semesterId.toUpperCase(), batch: cleanYear },
            { semesterId: `${cleanYear}-${semesterId.toUpperCase()}` },
          ];
        }
      } else if (semesterId) {
        where.semesterId = { endsWith: semesterId.toUpperCase() };
      } else if (cleanYear) {
        where.batch = cleanYear;
      }

      const displaySemester =
        cleanYear && semesterId && !semesterId.toUpperCase().includes(cleanYear)
          ? `${cleanYear} ${semesterId.toUpperCase()}`
          : semesterId.toUpperCase();

      if (year && !where.OR) {
        where.subject = {
          code: { contains: `-${year.toUpperCase()}-` },
        };
      }

      // 1. Fetch ALL grades for the target slice
      console.log(
        "[Publish] Fetching grades for %s, Year: %s...",
        sanitizeLog(semesterId),
        sanitizeLog(year || "All"),
      );

      const grades = await prisma.grade.findMany({
        where,
        include: { subject: true },
      });

      if (grades.length === 0) {
        await redis.setex(
          `publish:progress:${user.username}`,
          3600,
          JSON.stringify({
            status: "done",
            total: 0,
            sent: 0,
            percent: 100,
            message: "No records found for the specified filters.",
          }),
        );
        return;
      }

      // 2. Fetch Student Profiles in Bulk (Optimization)
      console.log(
        "[Publish] Fetching student profiles in bulk for %s...",
        sanitizeLog(year || "All"),
      );
      let profilesMap: Record<string, any> = {};
      try {
        const searchBody: any = { limit: 10000 };
        if (year) searchBody.year = year;

        const searchRes = await axios.post(
          `${GATEWAY_URL}/profile/student/search`,
          searchBody,
          {
            headers: { Authorization: authHeader },
          },
        );

        if (searchRes.data && searchRes.data.success) {
          searchRes.data.students.forEach((s: any) => {
            profilesMap[s.username] = s;
          });
        }
      } catch (err: any) {
        console.warn(
          "[Publish] Bulk profile fetch failed, falling back to defaults: %s",
          err.message,
        );
      }

      // 3. Group by Student
      const studentGrades: Record<string, typeof grades> = {};
      grades.forEach((g: any) => {
        if (!studentGrades[g.studentId]) studentGrades[g.studentId] = [];
        studentGrades[g.studentId].push(g);
      });

      const students = Object.keys(studentGrades);
      const total = students.length;
      console.log(
        "[Publish] Starting email dispatch for %s students...",
        total,
      );

      // Initialize Progress
      await redis.setex(
        `publish:progress:${user.username}`,
        3600,
        JSON.stringify({
          status: "processing",
          total,
          sent: 0,
          percent: 0,
          semesterId: displaySemester,
        }),
      );

      // 4. Send Emails via Microservice
      let sentCount = 0;
      const chunkSize = 50; // Optimized for Redis queue throughput

      for (let i = 0; i < total; i += chunkSize) {
        const batch = students.slice(i, i + chunkSize);
        await Promise.all(
          batch.map(async (studentId) => {
            const email = `${studentId.toLowerCase()}@rguktong.ac.in`;
            const profile = profilesMap[studentId];

            const name = profile?.name || "Student";
            const branch = profile?.branch || "General";
            const campus = "Ongole";

            try {
              // Push to Queue (Fire and Forget)
              const job = await notificationQueue.add(
                "RESULTS",
                {
                  username: studentId,
                  name,
                  branch,
                  campus,
                  semesterId: displaySemester,
                  grades: studentGrades[studentId],
                },
                {
                  removeOnComplete: true,
                  attempts: 5,
                  backoff: {
                    type: "exponential",
                    delay: 10_000,
                  },
                },
              );

              sentCount++;
              console.log(
                "[Publish] Queued RESULTS email job for %s -> %s (jobId=%s, attempts=%s)",
                studentId,
                email,
                job.id,
                job.opts.attempts,
              );
            } catch (e: any) {
              console.error(
                "[Publish] Failed to queue RESULTS email for %s: %s",
                studentId,
                e.message,
              );
            }
          }),
        );

        // Update Progress in Redis
        const currentProcessed = Math.min(i + chunkSize, total);
        await redis.setex(
          `publish:progress:${user.username}`,
          3600,
          JSON.stringify({
            status: currentProcessed >= total ? "done" : "processing",
            total,
            sent: sentCount,
            percent: Math.round((currentProcessed / total) * 100),
            semesterId: displaySemester,
          }),
        );
      }
      console.log("[Publish] Completed. Sent: %s/%s", sentCount, total);
    } catch (err: any) {
      console.error("[Publish] Fatal Error:", err);
      await redis.setex(
        `publish:progress:${user.username}`,
        300,
        JSON.stringify({
          status: "failed",
          message: err.message,
        }),
      );
    }
  };

  // Fire-and-forget: progress is tracked in Redis (publish:progress:<user>) and
  // polled by the client. K8s pods are long-lived, so we no longer hold the HTTP
  // connection open for the entire enqueue (previously blocked for seconds+).
  processPublishing().catch((err) =>
    console.error("[Publish] background task error:", err),
  );

  return res.json({
    success: true,
    message: "Result publishing started in background.",
    target: {
      semesterId,
      year: year ? String(year).replace(/^0/, "O") : "All",
    },
  });
};

export const publishAttendance = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { semesterId, year, branch } = req.body;
  const user = req.user;
  const authHeader = req.headers.authorization;

  // Validation
  const validYears = ["E1", "E2", "E3", "E4"];
  const validSems = ["SEM-1", "SEM-2"];

  if (!semesterId || !validSems.includes(semesterId.toUpperCase())) {
    return res.status(400).json({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "Invalid or missing semesterId. Valid values are: SEM-1, SEM-2",
    });
  }

  if (!year || !validYears.includes(year.toUpperCase())) {
    return res.status(400).json({
      success: false,
      code: ErrorCode.VALIDATION_ERROR,
      message: "Invalid or missing year. Valid values are: E1, E2, E3, E4",
    });
  }

  if (!user) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }

  const processPublishing = async () => {
    try {
      console.log(
        "[ATTENDANCE-PUBLISH] Starting for %s, Year: %s",
        sanitizeLog(semesterId),
        sanitizeLog(year),
      );
      const cleanYear = year
        ? String(year).toUpperCase().replace(/^0/, "O")
        : undefined;

      const where: any = {};

      if (semesterId && cleanYear) {
        if (semesterId.toUpperCase().includes(cleanYear)) {
          where.semesterId = semesterId.toUpperCase();
        } else {
          where.OR = [
            { semesterId: semesterId.toUpperCase(), batch: cleanYear },
            { semesterId: `${cleanYear}-${semesterId.toUpperCase()}` },
          ];
        }
      } else if (semesterId) {
        where.semesterId = { endsWith: semesterId.toUpperCase() };
      } else if (cleanYear) {
        where.batch = cleanYear;
      }

      const displaySemester =
        cleanYear && semesterId && !semesterId.includes(cleanYear)
          ? `${cleanYear} ${semesterId.toUpperCase()}`
          : semesterId.toUpperCase();

      if (branch) {
        where.subject = {
          department: branch,
        };
      }

      console.log(
        "[ATTENDANCE-PUBLISH] Querying DB with where: %s",
        JSON.stringify(where),
      );
      // 1. Fetch data
      const attendance = await prisma.attendance.findMany({
        where,
        include: { subject: true },
      });

      console.log(
        "[ATTENDANCE-PUBLISH] Found %s records in DB",
        attendance.length,
      );

      if (attendance.length === 0) {
        console.log(
          "[ATTENDANCE-PUBLISH] No records found for %s",
          JSON.stringify(where),
        );
        await redis.setex(
          `publish:progress:${user.username}`,
          3600,
          JSON.stringify({
            status: "done",
            type: "attendance",
            total: 0,
            sent: 0,
            percent: 100,
            semesterId: displaySemester,
            message: "No attendance records found for the specified filters.",
          }),
        );
        return;
      }

      // 2. Fetch Profiles for metadata
      const studentIds = [...new Set(attendance.map((a: any) => a.studentId))];
      const profilesMap: Record<string, any> = {};

      try {
        const searchRes = await axios.post(
          `${GATEWAY_URL}/profile/student/search`,
          {
            userIds: studentIds,
            limit: 1000,
          },
          {
            headers: { Authorization: authHeader },
          },
        );

        if (searchRes.data && searchRes.data.success) {
          searchRes.data.students.forEach((s: any) => {
            profilesMap[s.username] = s;
          });
        }
      } catch (err: any) {
        console.warn(
          "[Publish-Att] Bulk profile fetch failed: %s",
          err.message,
        );
      }

      // 3. Group by Student
      const studentAttendance: Record<string, typeof attendance> = {};
      attendance.forEach((a: any) => {
        if (!studentAttendance[a.studentId])
          studentAttendance[a.studentId] = [];
        studentAttendance[a.studentId].push(a);
      });

      const students = Object.keys(studentAttendance);
      const total = students.length;
      console.log(
        "[ATTENDANCE-PUBLISH] Loaded %s attendance rows for %s students (semester=%s, year=%s, branch=%s)",
        attendance.length,
        total,
        sanitizeLog(displaySemester),
        sanitizeLog(cleanYear || "ALL"),
        sanitizeLog(branch || "ALL"),
      );

      // Initialize Progress
      await redis.setex(
        `publish:progress:${user.username}`,
        3600,
        JSON.stringify({
          status: "processing",
          type: "attendance",
          total,
          sent: 0,
          percent: 0,
          semesterId: displaySemester,
        }),
      );

      // 4. Send Emails via Queue
      let sentCount = 0;
      const chunkSize = 50;

      for (let i = 0; i < total; i += chunkSize) {
        const batch = students.slice(i, i + chunkSize);

        // Parallel dispatch with error handling per item
        await Promise.all(
          batch.map(async (studentId) => {
            const email = `${studentId.toLowerCase()}@rguktong.ac.in`;
            const profile = profilesMap[studentId];

            try {
              const job = await notificationQueue.add(
                "ATTENDANCE_REPORT",
                {
                  username: studentId,
                  name: profile?.name || "Student",
                  branch: profile?.branch || "General",
                  campus: "Ongole",
                  semesterId: displaySemester,
                  records: studentAttendance[studentId],
                },
                {
                  removeOnComplete: true,
                  attempts: 5,
                  backoff: {
                    type: "exponential",
                    delay: 10_000,
                  },
                },
              );

              sentCount++;
              console.log(
                "[Publish-Att] Queued ATTENDANCE_REPORT job for %s -> %s (jobId=%s)",
                studentId,
                email,
                job.id,
              );
            } catch (e: any) {
              console.error(
                "[Publish-Att] Failed to queue ATTENDANCE_REPORT job for %s: %s",
                studentId,
                e.message,
              );
            }
          }),
        );

        const currentProcessed = Math.min(i + chunkSize, total);
        await redis.setex(
          `publish:progress:${user.username}`,
          3600,
          JSON.stringify({
            status: currentProcessed >= total ? "done" : "processing",
            type: "attendance",
            total,
            sent: sentCount,
            percent: Math.round((currentProcessed / total) * 100),
            semesterId: displaySemester,
          }),
        );
      }
      console.log(
        "[ATTENDANCE-PUBLISH] Completed dispatch. Sent: %s/%s (semester=%s)",
        sentCount,
        total,
        sanitizeLog(displaySemester),
      );
    } catch (err: any) {
      console.error("[Publish-Att] Fatal Error:", err);
      await redis.setex(
        `publish:progress:${user.username}`,
        300,
        JSON.stringify({
          status: "failed",
          type: "attendance",
          message: err.message,
          semesterId: semesterId?.toUpperCase?.() ?? semesterId,
        }),
      );
    }
  };

  // Fire-and-forget: progress is tracked in Redis (publish:progress:<user>) and
  // polled by the client. K8s pods are long-lived, so we no longer block the
  // request for the whole enqueue.
  processPublishing().catch((err) =>
    console.error("[Publish-Att] background task error:", err),
  );

  return res.json({
    success: true,
    message: "Attendance result publishing started in background.",
    target: {
      semesterId,
      year: year ? String(year).replace(/^0/, "O") : "All",
    },
  });
};

export const getSubjects = async (req: AuthenticatedRequest, res: Response) => {
  const { page = 1, limit = 10, search, department, semester } = req.query;
  const p = Math.max(1, Number(page));
  const l = Math.max(1, Math.min(500, Number(limit)));
  const skip = (p - 1) * l;
  const deptRaw =
    department && String(department).toUpperCase() !== "ALL"
      ? String(department).trim().toUpperCase()
      : "";
  // UI historically used CIVIL/MECH; catalog rows use CE/ME.
  const deptAliases: Record<string, string[]> = {
    CIVIL: ["CIVIL", "CE"],
    CE: ["CE", "CIVIL"],
    MECH: ["MECH", "ME"],
    ME: ["ME", "MECH"],
  };
  const deptValues = deptRaw ? deptAliases[deptRaw] || [deptRaw] : [];

  try {
    const where: any = {};
    const and: any[] = [];

    if (search) {
      const q = String(search).trim();
      and.push({
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { code: { contains: q, mode: "insensitive" } },
          {
            branchAllocations: {
              some: {
                customCode: { contains: q, mode: "insensitive" },
              },
            },
          },
        ],
      });
    }
    if (deptValues.length === 1) {
      where.department = { equals: deptValues[0], mode: "insensitive" };
    } else if (deptValues.length > 1) {
      and.push({
        OR: deptValues.map((d) => ({
          department: { equals: d, mode: "insensitive" },
        })),
      });
    }
    if (semester && String(semester).toUpperCase() !== "ALL") {
      const semRaw = String(semester).trim().toUpperCase();
      // Subject.semester stores labels like "E4-SEM-1" (not bare "SEM-1").
      // Prefer exact match; also accept contains for legacy "CSE-E4-SEM-1" rows.
      and.push({
        OR: [
          { semester: { equals: semRaw, mode: "insensitive" } },
          { semester: { endsWith: `-${semRaw}`, mode: "insensitive" } },
          { semester: { contains: semRaw, mode: "insensitive" } },
        ],
      });
    }
    if (and.length) where.AND = and;

    let subjects: any[];
    let total: number;

    if (deptValues.length) {
      // Single department — straightforward paginated query.
      [subjects, total] = await Promise.all([
        prisma.subject.findMany({
          where,
          skip,
          take: l,
          orderBy: [{ semester: "asc" }, { code: "asc" }],
        }),
        prisma.subject.count({ where }),
      ]);
    } else {
      // Browse-all view: round-robin interleave departments so every page is a
      // representative mix. Without this, "CIVIL" (alphabetically first) fills
      // the initial pages and looks like the catalog only contains Civil.
      const all = await prisma.subject.findMany({
        where,
        orderBy: [{ department: "asc" }, { semester: "asc" }, { code: "asc" }],
      });

      const groups = new Map<string, any[]>();
      for (const s of all) {
        const key = (s.department || "").toUpperCase();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(s);
      }

      const lists = [...groups.values()];
      const interleaved: any[] = [];
      for (let row = 0; interleaved.length < all.length; row++) {
        let progressed = false;
        for (const list of lists) {
          if (row < list.length) {
            interleaved.push(list[row]);
            progressed = true;
          }
        }
        if (!progressed) break;
      }

      total = all.length;
      subjects = interleaved.slice(skip, skip + l);
    }

    const academicCodes = await loadAcademicCodesBySubject(
      subjects.map((s) => s.id),
    );

    const enriched = subjects.map((s) => {
      const academicCode =
        academicCodes.get(s.id) ||
        extractAcademicCodeFromInternal(s.code) ||
        null;
      return {
        ...s,
        academicCode,
        // Prefer academic code for UI display; keep internal `code` for edits/joins.
        displayCode: academicCode || s.code,
      };
    });

    return res.json({
      success: true,
      subjects: enriched,
      meta: {
        total,
        page: p,
        limit: l,
        totalPages: Math.ceil(total / l),
      },
    });
  } catch (e) {
    console.error("[Academics] getSubjects Error:", e);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch subjects" });
  }
};

/** SEMREG-…-{academicCode}-{hash} → academicCode (e.g. 23CS3104). */
function extractAcademicCodeFromInternal(code?: string | null): string | null {
  const raw = String(code || "").trim();
  if (!raw) return null;
  if (!/^SEMREG-/i.test(raw)) return raw.toUpperCase();
  const parts = raw.split("-");
  if (parts.length < 3) return null;
  const candidate = parts[parts.length - 2]?.trim();
  return candidate ? candidate.toUpperCase() : null;
}
export const addSubject = async (req: AuthenticatedRequest, res: Response) => {
  const { code, name, credits, department, semester } = req.body;
  const user = req.user;

  // Only Webadmin, Dean/Director or HOD can add/update subjects
  const allowed = ["webadmin", "dean", "director", "hod"];
  if (!user || !allowed.includes(user.role as string)) {
    return res.status(403).json({
      success: false,
      message: "Required role: Dean or HOD",
    });
  }

  // Branch check for HOD
  if (user?.role === "hod") {
    const hodBranch = user.username.split("_")[1]?.toUpperCase();
    if (department.toUpperCase() !== hodBranch) {
      return res.status(403).json({
        success: false,
        message: "HODs can only manage subjects for their own department",
      });
    }
  }

  if (!code || !name || !credits || !department || !semester) {
    return res.status(400).json({
      success: false,
      message:
        "All fields (code, name, credits, department, semester) are required",
    });
  }

  // Validate semester format for subjects. Only allow canonical forms:
  // E1-SEM-1, E1-SEM-2, ..., E4-SEM-1, E4-SEM-2
  const validSemesters = [
    "E1-SEM-1",
    "E1-SEM-2",
    "E2-SEM-1",
    "E2-SEM-2",
    "E3-SEM-1",
    "E3-SEM-2",
    "E4-SEM-1",
    "E4-SEM-2",
  ];

  if (!validSemesters.includes(String(semester).toUpperCase())) {
    return res.status(400).json({
      success: false,
      message:
        "Invalid semester code. Allowed values are: " +
        validSemesters.join(", "),
    });
  }

  const normalizedName = String(name).trim().toLowerCase();
  const normalizedSemester = String(semester).trim().toUpperCase();
  if (
    (normalizedName === "summer internship" ||
      normalizedName === "summer internship project") &&
    normalizedSemester === "E3-SEM-2"
  ) {
    return res.status(400).json({
      success: false,
      message: "Summer internship subjects belong to E4-SEM-1.",
    });
  }

  try {
    const subject = await prisma.subject.upsert({
      where: { code },
      update: { name, credits: Number(credits), department, semester },
      create: {
        id: code,
        code,
        name,
        credits: Number(credits),
        department,
        semester,
      },
    });
    return res.json({ success: true, subject });
  } catch (e: any) {
    return res.status(500).json({
      success: false,
      message: "Unable to add or update the subject at this moment.",
    });
  }
};

export const updateSubject = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { id } = req.params;
  const { code, name, credits, department, semester } = req.body;
  const user = req.user;

  const allowed = ["webadmin", "dean", "director", "hod"];
  if (!user || !allowed.includes(user.role as string)) {
    return res.status(403).json({
      success: false,
      message: "Only administrators can manage subjects",
    });
  }

  // Branch check for HOD
  if (user?.role === "hod") {
    const hodBranch = user.username.split("_")[1]?.toUpperCase();
    if (department && department.toUpperCase() !== hodBranch) {
      return res.status(403).json({
        success: false,
        message: "HODs can only manage subjects for their own department",
      });
    }
    // Also verify the existing subject belongs to this HOD's department
    const existing = await prisma.subject.findUnique({ where: { id } });
    if (existing?.department.toUpperCase() !== hodBranch) {
      return res.status(403).json({
        success: false,
        message: "HODs can only manage subjects for their own department",
      });
    }
  }

  try {
    const subject = await prisma.subject.update({
      where: { id },
      data: {
        code,
        name,
        credits: credits ? Number(credits) : undefined,
        department,
        semester,
      },
    });
    return res.json({ success: true, subject });
  } catch (e: any) {
    console.error("[Academics] updateSubject Error:", e);
    return res
      .status(500)
      .json({ success: false, message: "Failed to update subject" });
  }
};

export const deleteSubject = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { id } = req.params;
  const user = req.user;

  const allowed = ["webadmin", "dean", "director", "hod"];
  if (!user || !allowed.includes(user.role as string)) {
    return res.status(403).json({
      success: false,
      message: "Only administrators can manage subjects",
    });
  }

  try {
    const existing = await prisma.subject.findUnique({ where: { id } });
    if (!existing)
      return res.status(404).json({ message: "Subject not found" });

    // Branch check for HOD
    if (user?.role === "hod") {
      const hodBranch = String(
        user.department || user.username.split("_")[1] || "",
      )
        .trim()
        .toUpperCase();
      if (existing.department.toUpperCase() !== hodBranch) {
        return res.status(403).json({
          success: false,
          message: "HODs can only manage subjects for their own department",
        });
      }
    }

    const [gradeCount, attendanceCount] = await Promise.all([
      prisma.grade.count({ where: { subjectId: id } }),
      prisma.attendance.count({ where: { subjectId: id } }),
    ]);

    if (gradeCount > 0 || attendanceCount > 0) {
      return res.status(409).json({
        success: false,
        message: `Cannot delete subject with existing academic records (${gradeCount} grade(s), ${attendanceCount} attendance record(s)).`,
        grades: gradeCount,
        attendance: attendanceCount,
      });
    }

    await prisma.$transaction([
      prisma.registration.deleteMany({ where: { subjectId: id } }),
      prisma.branchAllocation.deleteMany({ where: { subjectId: id } }),
      prisma.seatingArrangement.deleteMany({ where: { subjectId: id } }),
      prisma.subject.delete({ where: { id } }),
    ]);

    return res.json({ success: true, message: "Subject deleted successfully" });
  } catch (e: any) {
    console.error("[Academics] deleteSubject Error:", e);
    if (e?.code === "P2003") {
      return res.status(409).json({
        success: false,
        message:
          "Cannot delete subject while it is still referenced by other records.",
      });
    }
    return res
      .status(500)
      .json({ success: false, message: "Failed to delete subject" });
  }
};

// --- EXCEL TEMPLATES & BULK IMPORTS ---

const generateExcel = async (
  headers: string[][],
  filename: string,
  res: Response,
  kind?: LegacyTemplateKind,
) => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Template");
  if (kind) addTemplateMarker(workbook, kind);

  headers.forEach((row) => {
    worksheet.addRow(row);
  });

  // Style header row
  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "1A237E" }, // Deep Navy
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.height = 25;

  // Style data rows and set widths
  worksheet.columns.forEach((col: any) => {
    col.width = 25;
    col.alignment = { vertical: "middle", horizontal: "left" };
  });

  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader("Content-Disposition", `attachment; filename=${filename}.xlsx`);

  const buffer = await workbook.xlsx.writeBuffer();
  return res.send(buffer);
};

export const getGradesTemplate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { branch, year, semesterId, subjectCode, remedialsOnly, batch } =
    req.query;
  const token = req.headers.authorization;
  try {
    let students: any[] = [];
    const headers: any[][] = [[...GRADES_TEMPLATE_HEADERS]];

    const subjectCodeStr = String(subjectCode || "").toUpperCase();
    const isAllSubjects = !subjectCode || subjectCodeStr === "ALL";

    console.log(
      "[Academics] Grades Template: branch=%s, year=%s, semesterId=%s, subjectCode=%s, remedialsOnly=%s",
      sanitizeLog(branch),
      sanitizeLog(year),
      sanitizeLog(semesterId),
      sanitizeLog(subjectCode),
      sanitizeLog(remedialsOnly),
    );

    if (remedialsOnly === "true" && !isAllSubjects) {
      const subject = await prisma.subject.findUnique({
        where: { code: subjectCodeStr },
      });
      if (!subject) {
        console.warn(
          "[Academics] Subject not found: %s",
          sanitizeLog(subjectCodeStr),
        );
        return res.status(404).json({ message: "Subject not found" });
      }

      const failures = await prisma.grade.findMany({
        where: {
          subjectId: subject.id,
          grade: 0,
          semesterId: semesterId as string,
        },
      });
      students = failures.map((f: any) => ({
        username: f.studentId,
        name: "REMEDIAL STUDENT",
      }));
      console.log("[Academics] Found %s remedial students.", students.length);
    } else {
      const profilesRes = await axios.post(
        `${USER_SERVICE_URL}/student/search`,
        {
          branch:
            branch && String(branch).toUpperCase() !== "ALL"
              ? branch
              : undefined,
          year:
            !batch || String(batch).toUpperCase() === "ALL"
              ? year && String(year).toUpperCase() !== "ALL"
                ? year
                : undefined
              : undefined,
          batch:
            batch && String(batch).toUpperCase() !== "ALL" ? batch : undefined,
          limit: 10000,
        },
        {
          ...getHeaders(token!),
          timeout: 60000,
        },
      );
      students = profilesRes.data.students || [];
      console.log("[Academics] Found %s students via search.", students.length);
    }

    const resolvedSemesterId = await resolveAcademicSemesterId(
      semesterId as string | undefined,
    );
    const { subjects } = await loadTemplateSubjectsFromSemester({
      academicSemesterId: resolvedSemesterId || (semesterId as string),
      branch: branch as string | undefined,
      academicYear: year as string | undefined,
      batch: batch as string | undefined,
      subjectCode: subjectCodeStr,
      approvedOnly: true,
    });
    console.log("[Academics] Found %s matching subjects.", subjects.length);

    const activeSubjects = subjects;
    console.log(
      "[Academics] Processing template for %s students across %s subjects.",
      students.length,
      activeSubjects.length,
    );

    const academicCodes = await loadAcademicCodesBySubject(
      activeSubjects.map((s: any) => s.id),
      {
        branch: branch as string | undefined,
        academicSemesterId: resolvedSemesterId || (semesterId as string),
      },
    );

    students.forEach((s: any) => {
      activeSubjects.forEach((sub: any) => {
        // If "ALL" branches selected, only map subjects that match the student's branch
        if (
          String(branch).toUpperCase() === "ALL" &&
          sub.department &&
          s.branch &&
          sub.department.toUpperCase() !== s.branch.toUpperCase()
        ) {
          return;
        }

        const rowSemId = sub.semester;

        headers.push([
          s.username,
          s.name,
          sub.code,
          resolveDisplaySubjectCode({
            customCode: sub.academicCode || academicCodes.get(sub.id),
            catalogCode: sub.code,
          }),
          sub.name,
          "", // Subject Name Override
          rowSemId,
          "", // Grade
          "", // Pass Date
          "", // Is Remedial
        ]);
      });
    });

    console.log("[Academics] Final Template Rows: %s", headers.length - 1);
    return generateExcel(
      headers,
      `Grades_Template_${year}_${branch}`,
      res,
      "GRADES",
    );
  } catch (e: any) {
    console.error(
      "[Academics] Grades Template Error: %s",
      e.message,
      e.response?.data || e,
    );
    const msg =
      e.response?.data?.message ||
      e.message ||
      "An internal error occurred while generating the template.";
    return res.status(e.response?.status || 500).json({
      success: false,
      message: msg,
      details: e.response?.data,
    });
  }
};

export const uploadGrades = async (req: any, res: Response) => {
  const user = req.user;
  if (!user || !canWriteAcademicRecords(user.role as string)) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }
  console.log(
    "[Academics] Upload Grades Request from %s",
    sanitizeLog(user.username),
  );
  console.log("[Academics] req.file present: %s", !!req.file);
  if (req.file) {
    console.log(
      "[Academics] req.file.originalname: %s",
      sanitizeLog(req.file.originalname),
    );
    console.log("[Academics] req.file.size: %s", sanitizeLog(req.file.size));
    console.log(
      "[Academics] req.file.buffer length: %s",
      sanitizeLog(req.file.buffer?.length || 0),
    );
  }

  if (!req.file)
    return res.status(400).json({ message: "Excel file required" });

  try {
    const extensionErrors = checkUploadExtension(req.file.originalname, "GRADES");
    if (extensionErrors.length > 0) {
      return res.status(400).json(uploadRejected(extensionErrors));
    }
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(req.file.buffer);
    } catch {
      return res.status(400).json(
        uploadRejected([
          { message: "This is not a readable .xlsx workbook. Download the template and fill it in Excel." },
        ]),
      );
    }
    const templateErrors = checkTemplate(workbook, "GRADES");
    if (templateErrors.length > 0) {
      return res.status(400).json(uploadRejected(templateErrors));
    }
    const worksheet = workbook.getWorksheet(1);
    console.log("[Academics] Worksheets found: %s", workbook.worksheets.length);
    if (!worksheet) {
      console.warn(`[Academics] No worksheet found at index 1`);
      return res.status(400).json({ message: "Empty file" });
    }

    const rows: any[] = [];
    const headerRow = worksheet.getRow(1);
    const colCount = worksheet.columnCount;
    const headers: string[] = [];
    for (let i = 1; i <= colCount; i++) {
      const cell = headerRow.getCell(i);
      headers.push(cell.value ? String(cell.value).trim() : "");
    }

    // Header Validation — Subject Code or Academic Code required
    const hasStudentId = headers.includes("Student ID");
    const hasSemesterId = headers.includes("Semester ID");
    const hasGrade = headers.includes("Grade (EX, A, B, C, D, E, R)");
    const hasSubjectCode =
      headers.includes("Subject Code") ||
      headers.includes("Academic Code") ||
      headers.includes("Internal Code");

    if (!hasStudentId || !hasSemesterId || !hasGrade || !hasSubjectCode) {
      const missing: string[] = [];
      if (!hasStudentId) missing.push("Student ID");
      if (!hasSubjectCode) missing.push("Subject Code or Academic Code");
      if (!hasSemesterId) missing.push("Semester ID");
      if (!hasGrade) missing.push("Grade (EX, A, B, C, D, E, R)");
      return res.status(400).json(
        uploadRejected(
          missing.map((field) => ({
            field,
            message: `Missing required column: ${field}`,
          })),
          `Invalid Excel format. Missing required columns: ${missing.join(", ")}`,
        ),
      );
    }

    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const rowData: any = {};
      for (let i = 1; i <= colCount; i++) {
        const header = headers[i - 1];
        if (header) {
          const val = row.getCell(i).value;
          rowData[header] =
            val && typeof val === "object" && "text" in val
              ? (val as any).text
              : String(val ?? "").trim();
        }
      }
      rows.push(rowData);
    });

    const validationErrors = await validateGradesUploadRows(rows);
    if (validationErrors.length > 0) {
      return res.status(400).json(uploadRejected(validationErrors));
    }

    const total = rows.length; // 1. Upload to Cloudinary (AWAIT for Audit consistency)
    const uploadToCloudinary = async (buffer: Buffer, filename: string) => {
      try {
        const FormData = require("form-data");
        const form = new FormData();
        form.append("file", buffer, filename);
        const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
        const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET;
        form.append("upload_preset", uploadPreset);

        const resUpload = await axios.post(
          `https://api.cloudinary.com/v1_1/${cloudName}/raw/upload`,
          form,
          { headers: form.getHeaders(), timeout: 15000 },
        );
        return resUpload.data.secure_url;
      } catch (err) {
        console.warn("[Academics] Cloudinary grades backup failed:", err);
        return null;
      }
    };

    const fileUrl = await uploadToCloudinary(
      req.file.buffer,
      req.file.originalname,
    );

    // Create Job Payload
    const uploadId = randomUUID();
    const job = {
      jobId: uploadId,
      uploadId,
      fileUrl, // Store CDN Link
      type: "GRADES",
      rows,
      total,
      user: { username: user.username },
      filename: req.file.originalname,
      startTime: Date.now(),
    };

    // Initialize Progress in Redis using uploadId
    await redis.setex(
      `upload:progress:${uploadId}`,
      3600, // 1 hour TTL
      JSON.stringify({
        uploadId,
        status: "queued",
        type: "grades",
        username: user.username,
        filename: req.file.originalname,
        processed: 0,
        total,
        success: 0,
        fail: 0,
        percent: 0,
        etaSeconds: 0,
        lastActive: Date.now(),
        startTime: Date.now(),
      }),
    );

    // Enqueue
    await redis.rpush("job:queue", JSON.stringify(job));

    // Non-blocking trigger via direct service call (Much more reliable than HTTP in K8s)
    try {
      console.log(`[Academics] Starting first grades batch (Direct)...`);
      const runQuietly = async () => {
        let result;
        do {
          result = await processNextBatch();
        } while (result && result.status === "continued");
      };
      runQuietly().catch((e) => {
        console.error(
          "[Academics] Grades worker direct run failed: %s",
          e.message,
        );
      });
    } catch (e) {
      console.error("[Academics] Fatal trigger error:", e);
    }

    return res.status(202).json({
      success: true,
      message: "Bulk grades ingestion started.",
      uploadId,
      total,
      monitor_url: `/academics/upload/progress?uploadId=${uploadId}`,
    });
  } catch (e: any) {
    console.error("Upload setup error:", e);
    return res
      .status(500)
      .json({ message: "Failed to process the upload request." });
  }
};

export const getAttendanceTemplate = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  const { branch, year, semesterId, batch } = req.query;
  const token = req.headers.authorization;

  try {
    const headers: any[][] = [[...ATTENDANCE_TEMPLATE_HEADERS]];

    console.log(
      "[Academics] Attendance Template: branch=%s, year=%s, semesterId=%s, batch=%s",
      sanitizeLog(branch),
      sanitizeLog(year),
      sanitizeLog(semesterId),
      sanitizeLog(batch),
    );

    const profilesRes = await axios.post(
      `${USER_SERVICE_URL}/student/search`,
      {
        branch:
          branch && String(branch).toUpperCase() !== "ALL" ? branch : undefined,
        year:
          !batch || String(batch).toUpperCase() === "ALL"
            ? year && String(year).toUpperCase() !== "ALL"
              ? year
              : undefined
            : undefined,
        batch:
          batch && String(batch).toUpperCase() !== "ALL" ? batch : undefined,
        limit: 10000,
      },
      {
        ...getHeaders(token!),
        timeout: 60000, // 60s timeout for heavy bulk searches
      },
    );

    const students = profilesRes.data.students || [];
    console.log("[Academics] Found %s students via search.", students.length);

    const resolvedSemesterId = await resolveAcademicSemesterId(
      semesterId as string | undefined,
    );
    const { subjects } = await loadTemplateSubjectsFromSemester({
      academicSemesterId: resolvedSemesterId || (semesterId as string),
      branch: branch as string | undefined,
      academicYear: year as string | undefined,
      batch: batch as string | undefined,
      approvedOnly: true,
    });
    console.log("[Academics] Found %s subjects.", subjects.length);
    console.log(
      "[Academics] Building attendance template for %s students x %s subjects.",
      students.length,
      subjects.length,
    );

    const academicCodes = await loadAcademicCodesBySubject(
      subjects.map((s: any) => s.id),
      {
        branch: branch as string | undefined,
        academicSemesterId: resolvedSemesterId || (semesterId as string),
      },
    );

    students.forEach((s: any) => {
      subjects.forEach((sub: any) => {
        // If "ALL" branches selected, only map subjects that match the student's branch
        if (
          branch &&
          String(branch).toUpperCase() === "ALL" &&
          sub.department &&
          s.branch &&
          sub.department.toUpperCase() !== s.branch.toUpperCase()
        ) {
          return;
        }

        const rowSemId = sub.semester;

        headers.push([
          s.username,
          s.name,
          sub.code,
          resolveDisplaySubjectCode({
            customCode: sub.academicCode || academicCodes.get(sub.id),
            catalogCode: sub.code,
          }),
          sub.name,
          "", // Subject Name Override
          rowSemId,
          "", // Total
          "", // Attended
          batch || "", // Batch
        ]);
      });
    });

    return generateExcel(
      headers,
      `Attendance_Template_${year}_${branch}`,
      res,
      "ATTENDANCE",
    );
  } catch (e: any) {
    console.error(
      "[Academics] Attendance Template Error: %s",
      e.message,
      e.response?.data || e,
    );
    const msg =
      e.response?.data?.message ||
      e.message ||
      "An internal error occurred while generating the template.";
    return res.status(e.response?.status || 500).json({
      success: false,
      message: msg,
      details: e.response?.data,
    });
  }
};

export const uploadAttendance = async (req: any, res: Response) => {
  const user = req.user;
  if (!user || !canWriteAcademicRecords(user.role as string)) {
    return res.status(403).json({ success: false, message: "Unauthorized" });
  }
  if (!req.file)
    return res.status(400).json({ message: "Excel file required" });

  try {
    const extensionErrors = checkUploadExtension(req.file.originalname, "ATTENDANCE");
    if (extensionErrors.length > 0) {
      return res.status(400).json(uploadRejected(extensionErrors));
    }
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(req.file.buffer);
    } catch {
      return res.status(400).json(
        uploadRejected([
          { message: "This is not a readable .xlsx workbook. Download the template and fill it in Excel." },
        ]),
      );
    }
    const templateErrors = checkTemplate(workbook, "ATTENDANCE");
    if (templateErrors.length > 0) {
      return res.status(400).json(uploadRejected(templateErrors));
    }
    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) return res.status(400).json({ message: "Empty file" });

    const rows: any[] = [];
    const headerRow = worksheet.getRow(1);
    const colCount = worksheet.columnCount;
    const headers: string[] = [];
    for (let i = 1; i <= colCount; i++) {
      const cell = headerRow.getCell(i);
      headers.push(cell.value ? String(cell.value).trim() : "");
    }

    const hasStudentId = headers.includes("Student ID");
    const hasSemesterId = headers.includes("Semester ID");
    const hasTotal = headers.includes("Total Classes Occurred");
    const hasAttended = headers.includes("Total Classes Attended");
    const hasSubjectCode =
      headers.includes("Subject Code") ||
      headers.includes("Academic Code") ||
      headers.includes("Internal Code");

    if (
      !hasStudentId ||
      !hasSemesterId ||
      !hasTotal ||
      !hasAttended ||
      !hasSubjectCode
    ) {
      const missing: string[] = [];
      if (!hasStudentId) missing.push("Student ID");
      if (!hasSubjectCode) missing.push("Subject Code or Academic Code");
      if (!hasSemesterId) missing.push("Semester ID");
      if (!hasTotal) missing.push("Total Classes Occurred");
      if (!hasAttended) missing.push("Total Classes Attended");
      return res.status(400).json(
        uploadRejected(
          missing.map((field) => ({
            field,
            message: `Missing required column: ${field}`,
          })),
          `Invalid Excel format. Missing required columns: ${missing.join(", ")}`,
        ),
      );
    }

    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const rowData: any = {};
      for (let i = 1; i <= colCount; i++) {
        const header = headers[i - 1];
        if (header) {
          const val = row.getCell(i).value;
          rowData[header] =
            val && typeof val === "object" && "text" in val
              ? (val as any).text
              : String(val ?? "").trim();
        }
      }
      rows.push(rowData);
    });

    const validationErrors = await validateAttendanceUploadRows(rows);
    if (validationErrors.length > 0) {
      return res.status(400).json(uploadRejected(validationErrors));
    }

    const total = rows.length; // 1. Upload to Cloudinary (AWAIT for Audit consistency)
    const uploadToCloudinaryAtt = async (buffer: Buffer, filename: string) => {
      try {
        const FormData = require("form-data");
        const form = new FormData();
        form.append("file", buffer, filename);
        const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
        const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET;
        form.append("upload_preset", uploadPreset);

        const resUpload = await axios.post(
          `https://api.cloudinary.com/v1_1/${cloudName}/raw/upload`,
          form,
          { headers: form.getHeaders(), timeout: 15000 },
        );
        return resUpload.data.secure_url;
      } catch (err) {
        console.warn("[Academics] Cloudinary attendance backup failed:", err);
        return null;
      }
    };

    const fileUrl = await uploadToCloudinaryAtt(
      req.file.buffer,
      req.file.originalname,
    );

    // Create Job Payload
    const uploadId = randomUUID();
    const job = {
      jobId: uploadId,
      uploadId,
      fileUrl,
      type: "ATTENDANCE",
      rows,
      total,
      user: { username: user.username },
      filename: req.file.originalname,
      startTime: Date.now(),
    };

    // Initialize Progress in Redis using uploadId
    await redis.setex(
      `upload:progress:${uploadId}`,
      3600,
      JSON.stringify({
        uploadId,
        status: "queued",
        type: "attendance",
        username: user.username,
        filename: req.file.originalname,
        processed: 0,
        total,
        success: 0,
        fail: 0,
        percent: 0,
        etaSeconds: 0,
        lastActive: Date.now(),
        startTime: Date.now(),
      }),
    );

    // Enqueue
    await redis.rpush("job:queue", JSON.stringify(job));

    // Non-blocking trigger via direct service call
    try {
      console.log(`[Academics] Starting first attendance batch (Direct)...`);
      const runQuietly = async () => {
        let result;
        do {
          result = await processNextBatch();
        } while (result && result.status === "continued");
      };
      runQuietly().catch((e) => {
        console.error(
          "[Academics] Attendance worker direct run failed: %s",
          e.message,
        );
      });
    } catch (e) {
      console.error("[Academics] Fatal trigger error:", e);
    }

    return res.status(202).json({
      success: true,
      message: "Bulk attendance ingestion started.",
      uploadId,
      total,
      monitor_url: `/academics/upload/progress?uploadId=${uploadId}`,
    });
  } catch (e: any) {
    console.error("Upload error:", e);
    return res
      .status(500)
      .json({ message: "Failed to process the uploaded file." });
  }
};

export const downloadGrades = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  console.log(
    "[PDF] Grade Download Requested: %s for %s",
    sanitizeLog(req.query.studentId),
    sanitizeLog(req.params.semesterId),
  );
  const user = req.user;
  if (!user) return res.status(401).json({ success: false });

  const targetStudentId = (
    (req.query.studentId as string) || user.username
  ).toUpperCase();

  const semesterId = decodeURIComponent(
    String(req.params.semesterId || ""),
  ).toUpperCase();
  const reportType = (
    (req.query.reportType as string) || "REGULAR"
  ).toUpperCase();

  // Security check
  if (targetStudentId !== user.username && user.role === "student") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  try {
    // Read the whole transcript so the PDF can show a cumulative CGPA. The
    // requested semester may arrive as `E4-SEM-1` while rows are stored as
    // `O21-E4-SEM-1`; accept either form.
    const transcript = await prisma.grade.findMany({
      where: { studentId: targetStudentId },
      include: { subject: true },
      orderBy: [{ semesterId: "desc" }, { attemptNumber: "asc" }],
    });

    const allGrades = transcript.filter(
      (grade) =>
        grade.semesterId === semesterId ||
        grade.semesterId.endsWith(`-${semesterId}`),
    );

    if (allGrades.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No results found for this semester.",
      });
    }

    const actualSemesterId = allGrades[0].semesterId;
    const cumulative = summarizeGrades(
      transcript,
      semesterRank(actualSemesterId),
    );
    const semesterSummary = summarizeGrades(allGrades);
    const semesterGpa = semesterSummary.gpaBySemester[actualSemesterId];

    // Grouping logic for the PDF
    let filteredGrades: typeof allGrades = [];
    if (reportType === "REGULAR") {
      filteredGrades = allGrades.filter((g) => g.attemptNumber === 1);
    } else {
      const latestGradesMap = new Map();
      allGrades.forEach((g: any) => {
        const existing = latestGradesMap.get(g.subjectId);
        if (!existing || g.attemptNumber > existing.attemptNumber) {
          latestGradesMap.set(g.subjectId, g);
        }
      });
      filteredGrades = Array.from(latestGradesMap.values());
    }

    const attemptsGrouped: Record<string, any[]> = {};
    const label =
      reportType === "REGULAR" ? "REGULAR RESULTS" : "REMEDIAL RESULTS";
    attemptsGrouped[label] = filteredGrades;

    const attempts = Object.keys(attemptsGrouped).map((label) => ({
      label,
      grades: attemptsGrouped[label].map((g: any) => ({
        grade: g.grade,
        isRemedial: g.isRemedial,
        attemptNumber: g.attemptNumber,
        passDate: g.passDate || g.updatedAt,
        subject: {
          code: displaySubjectCode(g),
          name: displaySubjectName(g),
          credits: g.subject.credits,
        },
      })),
    }));

    // Attempt to fetch profile details using GATEWAY_URL (optional)
    let profileName = targetStudentId;
    let branch = "N/A";
    let campus = "RGUKT";
    try {
      const searchRes = await axios.post(
        `${GATEWAY_URL}/profile/internal/bulk-profiles`,
        { usernames: [targetStudentId] },
        {
          headers: {
            "x-internal-secret": process.env.INTERNAL_SECRET || "uniz-core",
          },
          timeout: 5000,
        },
      );
      if (
        searchRes.data &&
        searchRes.data.students &&
        searchRes.data.students[0]
      ) {
        const p = searchRes.data.students[0];
        profileName = p.name || targetStudentId;
        branch = p.branch || branch;
        campus = p.campus || campus;
      }
    } catch (e: any) {
      console.warn(
        "Could not fetch profile for download, using defaults.",
        e.message,
        e.response?.data,
      );
    }

    const pdfBuffer = await generateResultPdf({
      username: targetStudentId,
      name: profileName,
      branch: branch,
      campus: campus,
      semesterId,
      resultType: reportType as "REGULAR" | "REMEDIAL",
      attempts,
      sgpa: semesterGpa?.gpa ?? 0,
      cgpa: cumulative.cgpa,
      totalCredits: semesterGpa?.credits ?? 0,
    });

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${reportType}_RESULTS_${targetStudentId}_${semesterId}.pdf"`,
    );
    res.setHeader("Content-Type", "application/pdf");
    setNoStore(res);
    res.send(pdfBuffer);
  } catch (error: any) {
    console.error("PDF Download Error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to generate PDF." });
  }
};

export const downloadAttendance = async (
  req: AuthenticatedRequest,
  res: Response,
) => {
  console.log(
    "[PDF] Attendance Download Requested: %s for %s",
    sanitizeLog(req.query.studentId),
    sanitizeLog(req.params.semesterId),
  );
  const user = req.user;
  if (!user) return res.status(401).json({ success: false });

  const targetStudentId = (
    (req.query.studentId as string) || user.username
  ).toUpperCase();

  const semesterId = req.params.semesterId;

  // Security check
  if (targetStudentId !== user.username && user.role === "student") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  try {
    const records = await prisma.attendance.findMany({
      where: {
        // studentId & semesterId are canonically uppercase — exact match hits
        // the composite index instead of scanning.
        studentId: targetStudentId,
        semesterId: (semesterId as string)?.toUpperCase(),
      },
      include: { subject: true },
      orderBy: { subject: { code: "asc" } },
    });

    let profileName = targetStudentId;
    let branch = "N/A";
    let campus = "RGUKT";
    try {
      const searchRes = await axios.post(
        `${GATEWAY_URL}/profile/internal/bulk-profiles`,
        { usernames: [targetStudentId] },
        {
          headers: {
            "x-internal-secret": process.env.INTERNAL_SECRET || "uniz-core",
          },
          timeout: 5000,
        },
      );
      if (
        searchRes.data &&
        searchRes.data.students &&
        searchRes.data.students[0]
      ) {
        const p = searchRes.data.students[0];
        profileName = p.name || targetStudentId;
        branch = p.branch || branch;
        campus = p.campus || campus;
      }
    } catch (e: any) {
      console.warn(
        "Could not fetch profile for download, using defaults.",
        e.message,
        e.response?.data,
      );
    }

    const pdfBuffer = await generateAttendancePdf({
      username: targetStudentId,
      name: profileName,
      branch: branch,
      campus: campus,
      semesterId,
      records: records.map((r: any) => ({
        attendedClasses: r.attendedClasses,
        totalClasses: r.totalClasses,
        subject: {
          code: displaySubjectCode(r),
          name: displaySubjectName(r),
        },
      })),
    });

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ATTENDANCE_${targetStudentId}_${semesterId}.pdf"`,
    );
    res.setHeader("Content-Type", "application/pdf");
    setNoStore(res);
    res.send(pdfBuffer);
  } catch (error: any) {
    console.error("PDF Download Error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to generate PDF." });
  }
};

export const purgeStudentRecords = async (req: Request, res: Response) => {
  const internalSecret = req.headers["x-internal-secret"];
  const SECRET = (process.env.INTERNAL_SECRET || "uniz-core").trim();
  if (internalSecret !== SECRET) {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  const studentId = String(req.params.studentId || "").toUpperCase();
  if (!studentId) {
    return res
      .status(400)
      .json({ success: false, message: "Student ID required" });
  }

  try {
    const [grades, attendance, registrations, seating] = await Promise.all([
      prisma.grade.deleteMany({ where: { studentId } }),
      prisma.attendance.deleteMany({ where: { studentId } }),
      prisma.registration.deleteMany({ where: { studentId } }),
      prisma.seatingArrangement.deleteMany({ where: { studentId } }),
    ]);

    await redis.del(`grades_v3:${studentId}`);
    await redis.del(`grades:${studentId}`);
    await redis.del(`attendance:${studentId}`);

    return res.json({
      success: true,
      message: `Academic records purged for ${studentId}`,
      deleted: {
        grades: grades.count,
        attendance: attendance.count,
        registrations: registrations.count,
        seating: seating.count,
      },
    });
  } catch (error: any) {
    console.error(
      "[Academics] purgeStudentRecords failed for %s:",
      sanitizeLog(studentId),
      sanitizeLog(error.message),
    );
    return res.status(500).json({
      success: false,
      message: "Failed to purge academic records",
    });
  }
};
