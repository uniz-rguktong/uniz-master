import { Router, Request, Response, NextFunction } from "express";
import {
  getStudentProfile,
  getStudentBootstrap,
  internalInvalidateStudentCache,
  updateStudentProfile,
  adminUpdateStudentProfile,
  getAdminProfile,
  getFacultyProfile,
  searchStudents,
  createFacultyProfile,
  updateStudentPresence,
  getBulkProfiles,
  toggleUserSuspension,
  searchFaculty,
  updateFacultyProfile,
  deleteFacultyProfile,
  deleteStudentProfile,
  bulkDeleteStudents,
  getTargetingData,
  updateFacultyProfileSelf,
  updateAdminProfile,
  bulkCreateFaculty,
  bulkUpdateFaculty,
  bulkDeleteFaculty,
  getAvailableBatches,
  internalSyncStudentStats,
  createIndividualStudent,
  promoteCohort,
  resetCampusPresence,
  getCampusPresenceStats,
  bulkStudentCohortAction,
  resolveLoginByEmail,
} from "../controllers/profile.controller";
import {
  getAdminOnboardingStudents,
  getAdminOverviewSummary,
  getPublicStudentCount,
  getStudentHomeSummary,
} from "../controllers/overview-summary.controller";
import {
  addAdmin,
  assignAdminRole,
  deleteAdmin,
  getAdminRoles,
  getAdmins,
  searchAdmins,
  updateAdminRolePermissions,
} from "../controllers/admin-directory.controller";

import {
  checkFacultyWorkbook,
  downloadFacultyTemplate,
  importFacultyWorkbook,
} from "../controllers/faculty-import.controller";
import multer from "multer";

const upload = multer({ storage: multer.memoryStorage() });

import { authMiddleware } from "../middlewares/auth.middleware";
import { z, ZodSchema } from "zod";
import { ErrorCode } from "../shared/error-codes";
import {
  getStudentsTemplate,
  getUploadProgress,
  uploadStudents,
  exportStudentsSelective,
  getUploadHistory,
  recordExternalUpload,
} from "../controllers/bulk.controller";
import { routerRateLimiter } from "../middlewares/router-limiter";

const validateRequest =
  (schema: ZodSchema<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          code: ErrorCode.VALIDATION_ERROR,
          message: error.issues[0]?.message || "Validation failed",
        });
      }
      next(error);
    }
  };

const router = Router();
router.use(routerRateLimiter);

// Helper to remove empty strings/nulls so they don't fail .min() checks
const cleanData = (data: any) => {
  if (!data || typeof data !== "object") return data;
  const clean: any = {};
  for (const key in data) {
    if (data[key] !== "" && data[key] !== null && data[key] !== undefined) {
      clean[key] = data[key];
    }
  }
  return clean;
};

const StudentBaseSchema = z.preprocess(
  cleanData,
  z
    .object({
      name: z.string().min(2).max(100).optional(),
      email: z.string().email().optional(),
      gender: z.enum(["M", "F", "Other"]).optional(),
      phone: z.string().min(10).max(15).optional(),
      phoneNumber: z.string().min(10).max(15).optional(),
      phone_number: z.string().min(10).max(15).optional(),
      bloodGroup: z.string().max(5).optional(),
      blood_group: z.string().max(5).optional(),
      dateOfBirth: z.coerce.date().optional(),
      date_of_birth: z.coerce.date().optional(),
      profileUrl: z.string().url().optional(),
      profile_url: z.string().url().optional(),
      fatherName: z.string().min(2).max(100).optional(),
      father_name: z.string().min(2).max(100).optional(),
      motherName: z.string().min(2).max(100).optional(),
      mother_name: z.string().min(2).max(100).optional(),
      fatherOccupation: z.string().max(100).optional(),
      father_occupation: z.string().max(100).optional(),
      motherOccupation: z.string().max(100).optional(),
      mother_occupation: z.string().max(100).optional(),
      fatherEmail: z.string().email().optional(),
      father_email: z.string().email().optional(),
      motherEmail: z.string().email().optional(),
      mother_email: z.string().email().optional(),
      fatherAddress: z.string().max(500).optional(),
      father_address: z.string().max(500).optional(),
      motherAddress: z.string().max(500).optional(),
      mother_address: z.string().max(500).optional(),
      roomno: z.string().max(20).optional(),
      room_number: z.string().max(20).optional(),
      branch: z.string().max(50).optional(),
      year: z.string().max(10).optional(),
      semester: z.string().max(10).optional(),
      section: z.string().max(10).optional(),
      batch: z.string().max(20).optional(),
      campus: z.string().max(50).optional(),
      category: z.string().max(50).optional(),
      cgpa: z.coerce.number().optional(),
      totalBacklogs: z.coerce.number().int().optional(),
      total_backlogs: z.coerce.number().int().optional(),
      isPresentInCampus: z.boolean().optional(),
      is_in_campus: z.boolean().optional(),
      isApplicationPending: z.boolean().optional(),
      has_pending_requests: z.boolean().optional(),
      isSuspended: z.boolean().optional(),
      is_suspended: z.boolean().optional(),
    })
    .transform((data: any) => {
      const mapped: any = { ...data };

      // Map aliases
      if (data.phoneNumber) {
        mapped.phone = data.phoneNumber;
        delete mapped.phoneNumber;
      }
      if (data.phone_number) {
        mapped.phone = data.phone_number;
        delete mapped.phone_number;
      }
      if (data.blood_group) {
        mapped.bloodGroup = data.blood_group;
        delete mapped.blood_group;
      }
      if (data.date_of_birth) {
        mapped.dateOfBirth = data.date_of_birth;
        delete mapped.date_of_birth;
      }
      if (data.profile_url) {
        mapped.profileUrl = data.profile_url;
        delete mapped.profile_url;
      }
      if (data.father_name) {
        mapped.fatherName = data.father_name;
        delete mapped.father_name;
      }
      if (data.mother_name) {
        mapped.motherName = data.mother_name;
        delete mapped.mother_name;
      }
      if (data.father_occupation) {
        mapped.fatherOccupation = data.father_occupation;
        delete mapped.father_occupation;
      }
      if (data.mother_occupation) {
        mapped.motherOccupation = data.mother_occupation;
        delete mapped.mother_occupation;
      }
      if (data.father_email) {
        mapped.fatherEmail = data.father_email;
        delete mapped.father_email;
      }
      if (data.mother_email) {
        mapped.motherEmail = data.mother_email;
        delete mapped.mother_email;
      }
      if (data.father_address) {
        mapped.fatherAddress = data.father_address;
        delete mapped.father_address;
      }
      if (data.mother_address) {
        mapped.motherAddress = data.mother_address;
        delete mapped.mother_address;
      }
      if (data.room_number) {
        mapped.roomno = data.room_number;
        delete mapped.room_number;
      }
      if (data.is_in_campus !== undefined) {
        if (mapped.isPresentInCampus === undefined) {
          mapped.isPresentInCampus = data.is_in_campus;
        }
        delete mapped.is_in_campus;
      }
      if (data.has_pending_requests !== undefined) {
        if (mapped.isApplicationPending === undefined) {
          mapped.isApplicationPending = data.has_pending_requests;
        }
        delete mapped.has_pending_requests;
      }
      if (data.total_backlogs !== undefined) {
        if (mapped.totalBacklogs === undefined) {
          mapped.totalBacklogs = data.total_backlogs;
        }
        delete mapped.total_backlogs;
      }
      if (data.is_suspended !== undefined) {
        if (mapped.isSuspended === undefined) {
          mapped.isSuspended = data.is_suspended;
        }
        delete mapped.is_suspended;
      }

      return mapped;
    }),
);

const StudentUpdateSchema = StudentBaseSchema;
const AdminUpdateStudentSchema = StudentBaseSchema;

const FacultyCreateSchema = z.object({
  username: z.string(),
  name: z.string(),
  email: z.string().email(),
  department: z.string(),
  designation: z.string(),
  role: z.string().optional(),
});

router.get("/student/me", authMiddleware, getStudentProfile);
router.get("/student/bootstrap", authMiddleware, getStudentBootstrap);
router.get("/student/home-summary", authMiddleware, getStudentHomeSummary);

// Bulk Import Routes
router.get("/admin/student/template", authMiddleware, getStudentsTemplate);
router.post(
  "/admin/student/upload",
  authMiddleware,
  upload.single("file"),
  uploadStudents,
);
router.get("/admin/student/upload/progress", authMiddleware, getUploadProgress);
router.get("/admin/student/export", authMiddleware, exportStudentsSelective);
router.get("/admin/upload-history", authMiddleware, getUploadHistory);
router.post("/internal/upload-history", recordExternalUpload);
router.post("/internal/bulk-profiles", getBulkProfiles);
router.post("/internal/targeting", getTargetingData);
router.post("/internal/sync-student-stats", internalSyncStudentStats);
router.post(
  "/internal/invalidate-student-cache",
  internalInvalidateStudentCache,
);
router.get("/internal/resolve-login", resolveLoginByEmail);

router.get("/admin/student/:username", authMiddleware, getStudentProfile);
router.put(
  "/student/update",
  authMiddleware,
  validateRequest(StudentUpdateSchema),
  updateStudentProfile,
);
router.put(
  "/admin/student/:username",
  authMiddleware,
  validateRequest(AdminUpdateStudentSchema),
  adminUpdateStudentProfile,
);
router.delete("/admin/student/bulk-delete", authMiddleware, bulkDeleteStudents);
router.delete("/admin/student/:username", authMiddleware, deleteStudentProfile);
router.post("/student/search", authMiddleware, searchStudents);
router.put(
  "/admin/student/:username/suspend",
  authMiddleware,
  toggleUserSuspension,
);
router.post(
  "/admin/student/create",
  authMiddleware,
  validateRequest(AdminUpdateStudentSchema),
  createIndividualStudent,
);

router.post("/admin/student/promote", authMiddleware, promoteCohort);
router.post(
  "/admin/student/reset-campus-presence",
  authMiddleware,
  resetCampusPresence,
);
router.get(
  "/admin/analytics/campus-presence",
  authMiddleware,
  getCampusPresenceStats,
);
router.post(
  "/admin/student/cohort-action",
  authMiddleware,
  bulkStudentCohortAction,
);

router.get("/faculty/me", authMiddleware, getFacultyProfile);
router.post(
  "/faculty/create",
  authMiddleware,
  validateRequest(FacultyCreateSchema),
  createFacultyProfile,
);
router.post("/faculty/search", authMiddleware, searchFaculty);
router.get("/admin/faculty/template", authMiddleware, downloadFacultyTemplate);
router.post(
  "/admin/faculty/check",
  authMiddleware,
  upload.single("file"),
  checkFacultyWorkbook,
);
router.post(
  "/admin/faculty/import",
  authMiddleware,
  upload.single("file"),
  importFacultyWorkbook,
);
router.post("/admin/faculty/bulk-create", authMiddleware, bulkCreateFaculty);
router.put("/admin/faculty/bulk-update", authMiddleware, bulkUpdateFaculty);
router.delete("/admin/faculty/bulk-delete", authMiddleware, bulkDeleteFaculty);
router.get("/admin/faculty/:username", authMiddleware, getFacultyProfile);
router.put("/admin/faculty/:username", authMiddleware, updateFacultyProfile);
router.delete("/admin/faculty/:username", authMiddleware, deleteFacultyProfile);
router.get("/admin/admin/:username", authMiddleware, getAdminProfile);
router.put("/faculty/me/update", authMiddleware, updateFacultyProfileSelf);
router.put("/admin/me/update", authMiddleware, updateAdminProfile);
router.put(
  "/admin/faculty/:username/suspend",
  authMiddleware,
  toggleUserSuspension,
);
router.put("/student/status", authMiddleware, updateStudentPresence);
router.post("/student/status", authMiddleware, updateStudentPresence); // Support legacy POST calls from portal

router.get("/public/student-count", getPublicStudentCount);

router.get("/admin/overview-summary", authMiddleware, getAdminOverviewSummary);
router.get(
  "/admin/onboarding-students",
  authMiddleware,
  getAdminOnboardingStudents,
);
router.get("/admin/me", authMiddleware, getAdminProfile);
router.get("/admin/batches", authMiddleware, getAvailableBatches);

// Role management. Gateway already proxies /api/v1/profile/* here.
router.get("/admin/roles", authMiddleware, getAdminRoles);
router.put(
  "/admin/roles/:role/permissions",
  authMiddleware,
  updateAdminRolePermissions,
);
router.get("/admin/getadmins", authMiddleware, getAdmins);
router.get("/admin/searchadmin", authMiddleware, searchAdmins);
router.post("/admin/addadmin", authMiddleware, addAdmin);
router.delete("/admin/deleteadmin/:username", authMiddleware, deleteAdmin);
router.put("/admin/assign-role", authMiddleware, assignAdminRole);

export default router;
