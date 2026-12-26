const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");

process.env.DATABASE_URL ||=
  "postgresql://uniz:uniz@localhost:5432/uniz_completed_test";

const svc = require("../dist/services/completed-semester.service");
const { semesterRank } = require("../dist/utils/grades.util");

const META = { batch: "O21", year: "E3", semester: "SEM-1" };
const SUBJECTS = [
  { branch: "CSE", code: "23CS3101", name: "Operating Systems", type: "CORE", credits: 4 },
  { branch: "CSE", code: "23CS3102", name: "Compiler Design", type: "CORE", credits: 3 },
  { branch: "ECE", code: "23EC3101", name: "VLSI Design", type: "CORE", credits: 3 },
];
const STUDENTS = [
  { id: "O210001", name: "Asha K", branch: "CSE" },
  { id: "O210002", name: "Ravi T", branch: "ECE" },
];

async function build(prefill = {}, meta = META) {
  const wb = await svc.buildCompletedSemesterWorkbook(meta, {
    subjects: SUBJECTS,
    students: STUDENTS,
    ...prefill,
  });
  return wb;
}
async function toBuffer(wb) {
  return Buffer.from(await wb.xlsx.writeBuffer());
}
function sheetOf(wb, name) {
  return wb.getWorksheet(name);
}
function ctx(overrides = {}) {
  return {
    profiles: new Map([
      ["O210001", { batch: "O21", branch: "CSE", name: "Asha K" }],
      ["O210002", { batch: "O21", branch: "ECE", name: "Ravi T" }],
    ]),
    catalogue: new Map(),
    ...overrides,
  };
}

test("ids and calendar follow the batch, not the student id", () => {
  assert.equal(svc.semesterIdFor(META), "O21-E3-SEM-1");
  assert.equal(svc.academicCalendar(META), "AY 2025-26");
  assert.equal(svc.academicCalendar({ batch: "O21", year: "E1", semester: "SEM-1" }), "AY 2023-24");
  assert.equal(svc.academicCalendar({ batch: "O24", year: "E1", semester: "SEM-1" }), "AY 2026-27");
  assert.equal(semesterRank(svc.semesterIdFor(META)), 4);
  assert.match(svc.validateMeta({ batch: "21", year: "E3", semester: "SEM-1" }), /Batch/);
  assert.match(svc.validateMeta({ batch: "O21", year: "E5", semester: "SEM-1" }), /Academic Year/);
  assert.match(svc.validateMeta({ batch: "O21", year: "E3", semester: "SEM-3" }), /Semester/);
  assert.equal(svc.validateMeta(META), null);
});

test("template is prefilled with subjects and each student's own subjects", async () => {
  const wb = await build();
  assert.equal(sheetOf(wb, "Subjects").rowCount, 4);
  const results = sheetOf(wb, "Results");
  const rows = [];
  results.eachRow((r, n) => n > 1 && rows.push(r.values.slice(1)));
  // CSE student gets 2 CSE subjects, ECE student gets 1 ECE subject
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.filter((r) => r[0] === "O210001").map((r) => r[3]).sort(),
    ["23CS3101", "23CS3102"],
  );
  assert.deepEqual(rows.filter((r) => r[0] === "O210002").map((r) => r[3]), ["23EC3101"]);
});

test("a filled template round-trips and counts registrations from results and attendance", async () => {
  const wb = await build();
  const results = sheetOf(wb, "Results");
  results.getRow(2).getCell(5).value = "EX";
  results.getRow(3).getCell(5).value = 8.5;
  results.getRow(4).getCell(5).value = "R";
  sheetOf(wb, "Attendance").getRow(2).getCell(5).value = 40;
  sheetOf(wb, "Attendance").getRow(2).getCell(6).value = 36;
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.semesterId, "O21-E3-SEM-1");
  assert.deepEqual(parsed.results.map((r) => r.grade), [10, 8.5, 0]);
  assert.equal(parsed.attendance.length, 1);
  const summary = svc.summarize(parsed);
  assert.equal(summary.students, 2);
  assert.equal(summary.registrations, 3);
  assert.equal(summary.blankAttendanceRowsSkipped, 2);
  const { errors } = svc.validateCompletedSemester(parsed, ctx());
  assert.deepEqual(errors, []);
});

test("blank grades are skipped, not imported as failures", async () => {
  const wb = await build();
  sheetOf(wb, "Results").getRow(2).getCell(5).value = "A";
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.equal(parsed.results.length, 1);
  assert.equal(parsed.skippedBlank.results, 2);
});

test("files that are not the template are rejected", async () => {
  // not an xlsx at all
  let parsed = await svc.parseCompletedSemesterWorkbook(Buffer.from("hello"));
  assert.match(parsed.issues[0].message, /not a readable/);

  // a normal workbook with no template sheets
  const plain = new ExcelJS.Workbook();
  plain.addWorksheet("Sheet1").addRow(["Student ID", "Grade"]);
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(plain));
  assert.match(parsed.issues[0].message, /missing sheet/);

  // wrong marker
  let wb = await build();
  sheetOf(wb, "Semester").getRow(2).getCell(2).value = "SOMETHING-ELSE";
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.match(parsed.issues[0].message, /Not a UniZ completed-semester template/);

  // wrong version
  wb = await build();
  sheetOf(wb, "Semester").getRow(3).getCell(2).value = "0";
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.match(parsed.issues[0].message, /version/);
});

test("an edited Semester sheet or renamed header is rejected", async () => {
  let wb = await build();
  sheetOf(wb, "Semester").getRow(5).getCell(2).value = "E4"; // year changed, id not
  let parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.ok(parsed.issues.some((i) => /Semester ID must be/.test(i.message)));

  wb = await build();
  sheetOf(wb, "Results").getRow(1).getCell(5).value = "Marks";
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.ok(parsed.issues.some((i) => /Header row must be exactly/.test(i.message)));

  wb = await build();
  sheetOf(wb, "Attendance").getRow(1).getCell(7).value = "Extra";
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.ok(parsed.issues.some((i) => /Header row must be exactly/.test(i.message)));

  wb = await build();
  wb.addWorksheet("Notes");
  parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.ok(parsed.issues.some((i) => /Unexpected sheet/.test(i.message)));
});

test("row-level problems are reported with sheet and row", async () => {
  const wb = await build();
  const res = sheetOf(wb, "Results");
  res.getRow(2).getCell(5).value = "Z";
  res.getRow(3).getCell(1).value = "BAD";
  res.getRow(3).getCell(5).value = "A";
  res.getRow(4).getCell(5).value = 11;
  const att = sheetOf(wb, "Attendance");
  att.getRow(2).getCell(5).value = 10;
  att.getRow(2).getCell(6).value = 12;
  att.getRow(3).getCell(5).value = "ten";
  att.getRow(3).getCell(6).value = 4;
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  const msgs = parsed.issues.map((i) => `${i.sheet}:${i.row}:${i.message}`);
  assert.ok(msgs.some((m) => /^Results:2:.*Grade "Z"/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some((m) => /^Results:3:.*must look like O210008/.test(m)));
  assert.ok(msgs.some((m) => /^Results:4:.*Grade "11"/.test(m)));
  assert.ok(msgs.some((m) => /^Attendance:2:.*cannot exceed/.test(m)));
  assert.ok(msgs.some((m) => /^Attendance:3:.*whole numbers/.test(m)));
});

test("duplicates and bad subject rows are rejected", async () => {
  const wb = await build();
  const sub = sheetOf(wb, "Subjects");
  sub.addRow(["CSE", "23CS3101", "Operating Systems", "CORE", 4]); // duplicate
  sub.addRow(["XYZ", "ab", "", "WRONG", 99]);
  const res = sheetOf(wb, "Results");
  res.getRow(2).getCell(5).value = "A";
  res.addRow(["O210001", "Asha K", "CSE", "23CS3101", "B"]); // duplicate pair
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  const msgs = parsed.issues.map((i) => i.message).join("\n");
  assert.match(msgs, /Duplicate subject 23CS3101/);
  assert.match(msgs, /Branch "XYZ"/);
  assert.match(msgs, /Subject Type "WRONG"/);
  assert.match(msgs, /Credits "99"/);
  assert.match(msgs, /Duplicate result for O210001 in 23CS3101/);
});

test("validation checks students, batch, subjects, credits and remedial base", async () => {
  const wb = await build();
  const res = sheetOf(wb, "Results");
  res.getRow(2).getCell(5).value = "A";
  res.addRow(["O210099", "Ghost", "CSE", "23CS3101", "A"]); // unknown student
  res.addRow(["O220001", "Other batch", "CSE", "23CS3102", "A"]); // wrong batch
  res.addRow(["O210001", "Asha K", "CSE", "99XX9999", "A"]); // subject not in sheet
  const rem = sheetOf(wb, "Remedials");
  rem.addRow(["O210002", "23EC3101", 2, "C", "2025-06-30"]); // no base result
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.deepEqual(parsed.issues, []);
  const profiles = new Map([
    ["O210001", { batch: "O21", branch: "CSE", name: "Asha K" }],
    ["O210002", { batch: "O21", branch: "ECE", name: "Ravi T" }],
    ["O220001", { batch: "O22", branch: "CSE", name: "Other" }],
  ]);
  const catalogue = new Map([
    ["23CS3101", { id: "HIST-23CS3101", name: "Operating Systems", credits: 3 }],
  ]);
  const { errors } = svc.validateCompletedSemester(parsed, { profiles, catalogue });
  const msgs = errors.map((e) => e.message).join("\n");
  assert.match(msgs, /Student O210099 does not exist/);
  assert.match(msgs, /O220001 is in batch O22, not O21/);
  assert.match(msgs, /Subject 99XX9999 is not in the Subjects sheet/);
  assert.match(msgs, /23CS3101 is already in the catalogue with 3 credits; the sheet says 4/);
  assert.match(msgs, /O210002 has no first-attempt result for 23EC3101/);
});

test("remedials attach to an existing first attempt and keep history", async () => {
  const wb = await build();
  sheetOf(wb, "Results").getRow(2).getCell(5).value = "R";
  sheetOf(wb, "Remedials").addRow(["O210001", "23CS3101", 2, "C", "2025-06-30"]);
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.remedials[0].attempt, 2);
  assert.equal(parsed.remedials[0].grade, 7);
  const { errors } = svc.validateCompletedSemester(parsed, ctx());
  assert.deepEqual(errors, []);

  const bad = await build();
  sheetOf(bad, "Results").getRow(2).getCell(5).value = "R";
  sheetOf(bad, "Remedials").addRow(["O210001", "23CS3101", 1, "C", ""]);
  const parsedBad = await svc.parseCompletedSemesterWorkbook(await toBuffer(bad));
  assert.match(parsedBad.issues.map((i) => i.message).join("\n"), /Attempt "1" must be 2 or more/);
});

test("an empty workbook is not importable", async () => {
  const wb = await build();
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  const { errors } = svc.validateCompletedSemester(parsed, ctx());
  assert.match(errors.map((e) => e.message).join("\n"), /No results, attendance or remedial rows/);
});

test("re-downloading prefilled data round-trips existing values", async () => {
  const grades = new Map([["O210001|23CS3101", 9]]);
  const attendance = new Map([["O210001|23CS3101", { total: 50, attended: 45 }]]);
  const wb = await build({
    grades,
    attendance,
    remedials: [{ studentId: "O210001", code: "23CS3101", attempt: 2, grade: 7, passDate: "2025-06-30" }],
  });
  const parsed = await svc.parseCompletedSemesterWorkbook(await toBuffer(wb));
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.results[0].grade, 9);
  assert.equal(parsed.attendance[0].attended, 45);
  assert.equal(parsed.remedials[0].attempt, 2);
});

test("results_editor can write grades and attendance but is not a general admin", () => {
  const { canWriteAcademicRecords } = require("../dist/utils/academic-write-access");
  for (const role of ["webadmin", "dean", "director", "results_editor"]) {
    assert.equal(canWriteAcademicRecords(role), true, role);
  }
  for (const role of ["student", "hod", "faculty", "swo", "security", "", undefined]) {
    assert.equal(canWriteAcademicRecords(role), false, String(role));
  }
});
