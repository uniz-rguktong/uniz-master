"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

describe("academic upload, export, and HOD cache authorization", () => {
  it("denies student grade and attendance uploads", () => {
    const source = read(
      "apps/uniz-academics/src/controllers/academic.controller.ts",
    );
    const grades = source.slice(source.indexOf("export const uploadGrades"));
    const attendance = source.slice(
      source.indexOf("export const uploadAttendance"),
    );
    assert.match(
      grades.slice(0, 400),
      /canWriteAcademicRecords\(user\.role as string\)/,
    );
    assert.match(
      attendance.slice(0, 400),
      /canWriteAcademicRecords\(user\.role as string\)/,
    );

    const helper = read(
      "apps/uniz-academics/src/utils/academic-write-access.ts",
    );
    assert.match(helper, /"webadmin", "dean", "director"/);
    assert.match(helper, /"results_editor"/);
    assert.equal(helper.includes("student"), false);
  });

  it("denies student registration export and keeps leadership roles", () => {
    const source = read(
      "apps/uniz-academics/src/controllers/registration.controller.ts",
    );
    const exportFn = source.slice(
      source.indexOf("export const exportAcademicData"),
    );
    assert.match(exportFn.slice(0, 600), /canListRegistrations\(role\)/);

    const helper = read(
      "apps/uniz-academics/src/utils/registration-list-access.ts",
    );
    for (const role of ["webadmin", "coe", "dean", "director", "hod"]) {
      assert.match(helper, new RegExp(`"${role}"`));
    }
    assert.equal(helper.includes('"student"'), false);
  });

  it("applies the HOD department check on cached student profiles", () => {
    const source = read("apps/uniz-user/src/controllers/profile.controller.ts");
    const handler = source.slice(
      source.indexOf("export const getStudentProfile"),
    );
    const cacheBlock = handler.slice(
      handler.indexOf("const cached = await redis.get(cacheKey);"),
      handler.indexOf("Immediate Freshness"),
    );
    assert.match(cacheBlock, /hodProfileViewDenied/);
    assert.match(cacheBlock, /student\?\.branch/);
  });
});

describe("routes that only proved the caller was signed in", () => {
  it("guards academics changes by role", () => {
    const routes = read("apps/uniz-academics/src/routes/academic.routes.ts");
    for (const handler of [
      "getGradesTemplate",
      "getAttendanceTemplate",
      "publishAttendance",
      "updateSemesterConfig",
      "addSemesterSubjects",
      "advanceSemester",
      "upsertElectiveGroup",
      "deleteElectiveGroup",
      "deleteSemester",
      "deleteFaculty",
      "getSeatingTemplate",
      "uploadSeating",
    ]) {
      assert.match(
        routes,
        new RegExp(`(requireStaff|requireRoles\\([A-Z_]+\\)),[^;]*\\b${handler},?\\s*\\);`),
        handler,
      );
    }
    const access = read("apps/uniz-academics/src/utils/route-access.ts");
    assert.equal(access.includes('"student",'), false);
  });

  it("checks the role before exporting students", () => {
    const source = read("apps/uniz-user/src/controllers/bulk.controller.ts");
    const handler = source.slice(
      source.indexOf("export const exportStudentsSelective"),
    );
    assert.match(handler.slice(0, 400), /canExportStudents\(user\)/);
  });

  it("keeps the webadmin account out of reach of other staff", () => {
    const auth = read("apps/uniz-auth/src/controllers/auth.controller.ts");
    for (const name of ["toggleSuspension", "globalAdminResetPassword"]) {
      const start = auth.indexOf(`export const ${name}`);
      assert.match(
        auth.slice(start, start + 2000),
        /isWebadminLockedFrom\(requester, targetUser\.username\)/,
        name,
      );
    }
  });

  it("limits internal notification routes to services", () => {
    const routes = read("apps/uniz-notifications/src/routes/push.routes.ts");
    assert.match(routes, /"\/internal\/push", requireInternal/);
    assert.match(
      routes,
      /"\/internal\/subscriptions\/:username",\s+requireInternal/,
    );
    assert.equal(routes.includes("const { username, subscription }"), false);
  });
});

describe("course allocation and analytics authorization", () => {
  it("needs a staff role", () => {
    const routes = read("apps/uniz-academics/src/routes/academic.routes.ts");
    for (const route of [
      'post("/dean/allocation", requireRoles(',
      'post("/dean/approve", requireRoles(',
      'delete("/dean/allocation/:id", requireRoles(',
      'get("/dean/review/:branch", requireStaff',
    ]) {
      assert.ok(routes.includes(route), route);
    }
    const analytics = read("apps/uniz-academics/src/routes/analytics.routes.ts");
    assert.ok(analytics.includes('get("/admin-summary", requireStaff'));
  });
});
