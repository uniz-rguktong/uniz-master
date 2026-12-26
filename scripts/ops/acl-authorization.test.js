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
