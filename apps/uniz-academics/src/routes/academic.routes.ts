import { Router } from "express";
import {
  getGrades,
  getBatchGrades,
  addGrades,
  bulkUpdateGrades,
  getGradesTemplate,
  uploadGrades,
  getUploadProgress,
  getPublishProgress,
  getAttendance,
  addAttendance,
  getAttendanceTemplate,
  uploadAttendance,
  publishAttendance,
  getSubjects,
  addSubject,
  updateSubject,
  deleteSubject,
  publishResults,
  downloadGrades,
  downloadAttendance,
  purgeStudentRecords,
} from "../controllers/academic.controller";
import {
  initSemester,
  createSemester,
  addSemesterSubjects,
  updateSemesterConfig,
  advanceSemester,
  getElectiveGroups,
  upsertElectiveGroup,
  deleteElectiveGroup,
  getSemesters,
  updateSemesterStatus,
  getDeanAllocations,
  createAllocation,
  updateAllocation,
  approveBranchAllocation,
  getAvailableSubjects,
  registerSubjects,
  getCurrentSubjects,
  exportAcademicData,
  deleteSemester,
  deleteAllocation,
  getRegistrations,
  getRegistrationTracking,
  getSemesterOverview,
  requestDirectPublishCode,
  resendDirectPublishCode,
  confirmDirectPublish,
  downloadRegistrationPdf,
  downloadBulkRegistrationPdfs,
  getRegistrationPdfJobStatus,
  downloadRegistrationPdfJob,
  downloadRegistrationSubjectsTemplate,
  uploadRegistrationSubjects,
  uploadRegistrationResponses,
  downloadSemesterTemplate,
  importSemesterFromTemplate,
} from "../controllers/registration.controller";
import {
  downloadCompletedSemesterTemplate,
  importCompletedSemester,
} from "../controllers/completed-semester.controller";
import {
  getSeatingTemplate,
  uploadSeating,
  getStudentSeating,
} from "../controllers/seating.controller";
import {
  getFaculties,
  getFacultyProfile,
  createFaculty,
  updateFaculty,
  deleteFaculty,
  updateFacultyRole,
} from "../controllers/faculty.controller";
import { authMiddleware } from "../middlewares/auth.middleware";
import multer from "multer";
import { getSubjectTemplate, importSubjects } from "../controllers/subject-import.controller";
import { routerRateLimiter } from "../middlewares/router-limiter";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});
import { requireRoles, requireStaff } from "../middlewares/role.middleware";
import {
  ATTENDANCE_PUBLISH_ROLES,
  ELECTIVE_MANAGE_ROLES,
  FACULTY_ADMIN_ROLES,
  SEATING_UPLOAD_ROLES,
  SEMESTER_MANAGE_ROLES,
  SEMESTER_REVIEW_ROLES,
  ALLOCATION_APPROVE_ROLES,
} from "../utils/route-access";

const router = Router();
router.use(routerRateLimiter);

router.use(authMiddleware);

// Grades
router.get("/grades", getGrades);
router.get("/grades/batch", getBatchGrades);
router.post("/grades/add", addGrades);
router.put("/grades/bulk-update", bulkUpdateGrades);
router.get("/grades/template", requireStaff, getGradesTemplate);
router.get("/grades/download/:semesterId", downloadGrades);
router.post(
  "/grades/upload",
  (req, res, next) => {
    upload.single("file")(req, res, (err) => {
      if (err) {
        console.error("Multer Error:", err);
        return res.status(400).json({ error: err.message });
      }
      next();
    });
  },
  uploadGrades,
);
router.post("/grades/publish-email", publishResults); // Deprecated in favor of direct download but keeping for audit compliance

// Bulk Progress
router.get("/upload/progress", getUploadProgress); // Main generic endpoint
router.get("/grades/upload/progress", getUploadProgress);
router.get("/attendance/upload/progress", getUploadProgress);
router.get("/grades/publish/progress", getPublishProgress);
router.get("/attendance/publish/progress", getPublishProgress);

// Attendance
router.get("/attendance", getAttendance);
router.post("/attendance/add", addAttendance);
router.get("/attendance/template", requireStaff, getAttendanceTemplate);
router.get("/attendance/download/:semesterId", downloadAttendance);
router.post("/attendance/upload", upload.single("file"), uploadAttendance);
router.post(
  "/attendance/publish-email",
  requireRoles(ATTENDANCE_PUBLISH_ROLES),
  publishAttendance,
); // Deprecated in favor of direct download but keeping for audit compliance

// Subjects
router.get("/subjects", getSubjects);
router.post("/subjects/add", addSubject);
router.get("/subjects/template", getSubjectTemplate);
router.post("/subjects/import", upload.single("file"), importSubjects);
router.put("/subjects/:id", updateSubject);
router.delete("/subjects/:id", deleteSubject);

// Registration Workflow
router.get("/semester", getSemesters);
router.post("/semester/init", initSemester);
router.post("/semester/create", createSemester);
router.get("/semester/template", downloadSemesterTemplate);
router.post(
  "/semester/import",
  upload.single("file"),
  importSemesterFromTemplate,
);
router.get("/semester/completed/template", downloadCompletedSemesterTemplate);
router.post(
  "/semester/completed/import",
  upload.single("file"),
  importCompletedSemester,
);
router.patch("/semester/status/:id", updateSemesterStatus);
router.put("/semester/status/:id", updateSemesterStatus);
router.get("/semester/overview", getSemesterOverview);
router.put("/semester/:id/config", requireRoles(SEMESTER_MANAGE_ROLES), updateSemesterConfig);
router.post("/semester/:id/subjects", requireRoles(SEMESTER_REVIEW_ROLES), addSemesterSubjects);
router.post("/semester/:id/advance", requireRoles(SEMESTER_REVIEW_ROLES), advanceSemester);
router.post("/semester/:id/publish/request-code", requestDirectPublishCode);
router.post("/semester/:id/publish/resend-code", resendDirectPublishCode);
router.post("/semester/:id/publish", confirmDirectPublish);
router.get("/semester/:id/elective-groups", getElectiveGroups);
router.post("/semester/:id/elective-groups", requireRoles(ELECTIVE_MANAGE_ROLES), upsertElectiveGroup);
router.delete("/semester/elective-groups/:groupId", requireRoles(ELECTIVE_MANAGE_ROLES), deleteElectiveGroup);
router.delete("/semester/:id", requireRoles(SEMESTER_MANAGE_ROLES), deleteSemester);

router.get("/dean/review/:branch", requireStaff, getDeanAllocations);
router.post("/dean/allocation", requireRoles(SEMESTER_REVIEW_ROLES), createAllocation);
router.put("/dean/allocation/:id", updateAllocation);
router.put("/allocation/:id", updateAllocation);
router.post("/dean/approve", requireRoles(ALLOCATION_APPROVE_ROLES), approveBranchAllocation);
router.delete("/dean/allocation/:id", requireRoles(SEMESTER_REVIEW_ROLES), deleteAllocation);

router.get("/student/available", getAvailableSubjects);
router.post("/student/register", registerSubjects);
router.get("/student/current/:studentId", getCurrentSubjects);
router.get("/student/registration/pdf", downloadRegistrationPdf);
router.get("/registrations/pdf/bulk", downloadBulkRegistrationPdfs);
router.get("/registrations/pdf/jobs/:jobId", getRegistrationPdfJobStatus);
router.get(
  "/registrations/pdf/jobs/:jobId/download",
  downloadRegistrationPdfJob,
);
router.get(
  "/registration/subjects/template",
  downloadRegistrationSubjectsTemplate,
);
router.post(
  "/registration/subjects/upload",
  upload.single("file"),
  uploadRegistrationSubjects,
);
router.post(
  "/registration/upload",
  upload.single("file"),
  uploadRegistrationResponses,
);

router.get("/export", exportAcademicData);
router.get("/registrations/tracking", getRegistrationTracking);
router.get("/registrations", getRegistrations);

// Faculty Management
router.get("/faculty", getFaculties);
router.get("/faculty/:id", getFacultyProfile);
router.post("/faculty", createFaculty);
router.put("/faculty/:id", updateFaculty);
router.delete("/faculty/:id", requireRoles(FACULTY_ADMIN_ROLES), deleteFaculty);
// Seating Arrangement
router.get("/seating/student", getStudentSeating);
router.get("/seating/template", requireStaff, getSeatingTemplate);
router.post(
  "/seating/upload",
  requireRoles(SEATING_UPLOAD_ROLES),
  upload.single("file"),
  uploadSeating,
);

router.delete("/internal/student/:studentId", purgeStudentRecords);

export default router;
