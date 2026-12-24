const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  canListRegistrations,
} = require("../dist/utils/registration-list-access");

test("registration list is limited to academic staff", () => {
  for (const role of ["webadmin", "coe", "dean", "director", "hod"]) {
    assert.equal(canListRegistrations(role), true);
  }
  assert.equal(canListRegistrations("WEBADMIN"), true);
  assert.equal(canListRegistrations("student"), false);
  assert.equal(canListRegistrations("faculty"), false);
  assert.equal(canListRegistrations("teacher"), false);
  assert.equal(canListRegistrations(""), false);
});

test("academic export keeps the same leadership roles and denies students", () => {
  const student = {
    username: "AUDITSTU1",
    role: "student",
    email: "student.one@audit.pomelo.test",
  };
  assert.equal(canListRegistrations(student.role), false);
  for (const role of ["webadmin", "coe", "dean", "director", "hod"]) {
    assert.equal(canListRegistrations(role), true);
  }

  const source = fs.readFileSync(
    path.join(__dirname, "../src/controllers/registration.controller.ts"),
    "utf8",
  );
  const exportFn = source.slice(source.indexOf("export const exportAcademicData"));
  assert.match(exportFn.slice(0, 600), /canListRegistrations\(role\)/);
  assert.match(exportFn.slice(0, 600), /Not authorized/);
});

