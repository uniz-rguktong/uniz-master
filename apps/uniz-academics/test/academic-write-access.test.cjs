const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  canWriteAcademicRecords,
} = require("../dist/utils/academic-write-access");

const student = {
  username: "AUDITSTU1",
  role: "student",
  email: "student.one@audit.pomelo.test",
};

test("grade and attendance writes stay with existing staff roles", () => {
  for (const role of ["webadmin", "dean", "director"]) {
    assert.equal(canWriteAcademicRecords(role), true);
  }
  assert.equal(canWriteAcademicRecords(student.role), false);
  assert.equal(canWriteAcademicRecords("faculty"), false);
  assert.equal(canWriteAcademicRecords("hod"), false);
  assert.equal(canWriteAcademicRecords("coe"), false);
  assert.equal(canWriteAcademicRecords(""), false);
});

test("upload handlers deny students before accepting a file", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/controllers/academic.controller.ts"),
    "utf8",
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
});
