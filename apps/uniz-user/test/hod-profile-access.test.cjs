const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { hodProfileViewDenied } = require("../dist/utils/hod-profile-access");

const hod = {
  username: "hod_cse",
  role: "hod",
  department: "CSE",
  email: "hod.cse@audit.pomelo.test",
};

test("HOD department check denies cached out-of-department profiles", () => {
  const denied = hodProfileViewDenied({
    user: hod,
    paramsUsername: "AUDITSTU2",
    isSelf: false,
    studentBranch: "ECE",
  });
  assert.equal(denied.denied, true);
  assert.equal(denied.hodBranch, "CSE");

  const allowed = hodProfileViewDenied({
    user: hod,
    paramsUsername: "AUDITSTU1",
    isSelf: false,
    studentBranch: "CSE",
  });
  assert.equal(allowed.denied, false);
});

test("HOD department check does not apply to self or non-HOD viewers", () => {
  assert.equal(
    hodProfileViewDenied({
      user: hod,
      paramsUsername: undefined,
      isSelf: true,
      studentBranch: "ECE",
    }).denied,
    false,
  );
  assert.equal(
    hodProfileViewDenied({
      user: {
        username: "AUDITSTU1",
        role: "student",
        email: "student.one@audit.pomelo.test",
      },
      paramsUsername: "AUDITSTU2",
      isSelf: false,
      studentBranch: "ECE",
    }).denied,
    false,
  );
});

test("getStudentProfile applies the HOD check on cache hits", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/controllers/profile.controller.ts"),
    "utf8",
  );
  const handler = source.slice(source.indexOf("export const getStudentProfile"));
  const cacheBlock = handler.slice(
    handler.indexOf("const cached = await redis.get(cacheKey);"),
    handler.indexOf("Immediate Freshness"),
  );
  assert.match(cacheBlock, /hodProfileViewDenied/);
  assert.match(cacheBlock, /student\?\.branch/);
});
