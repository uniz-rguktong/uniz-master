const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildSubjectWorkbook,
  parseSubjectWorkbook,
  validateSubjects,
} = require("../dist/services/subject-import.service");

async function file(rows) {
  const workbook = buildSubjectWorkbook();
  workbook.getWorksheet("Subjects").addRows(rows);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const departments = new Set(["CSE", "ECE"]);

test("reads the template and counts new and existing subjects", async () => {
  const parsed = await parseSubjectWorkbook(
    await file([
      ["23cs1101", "Programming", 4, "cse", "e1-sem-1"],
      ["23CS1102", "Lab", 1.5, "CSE", "E1-SEM-1"],
    ]),
  );
  const result = validateSubjects(parsed.rows, {
    existing: new Map([["23CS1102", { department: "CSE" }]]),
    departments,
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.create, 1);
  assert.equal(result.update, 1);
  assert.equal(result.subjects[0].code, "23CS1101");
});

test("reports bad rows with their row number", async () => {
  const parsed = await parseSubjectWorkbook(
    await file([
      ["23CS1101", "Programming", 4, "CSE", "E1-SEM-1"],
      ["23CS1101", "", 99, "XYZ", "SEM-1"],
    ]),
  );
  const { errors } = validateSubjects(parsed.rows, { existing: new Map(), departments });
  assert.equal(errors.length, 5);
  assert.ok(errors.every((e) => e.row === 3));
});

test("an HOD cannot add to or take over another department", async () => {
  const parsed = await parseSubjectWorkbook(
    await file([
      ["23EC1101", "Signals", 3, "ECE", "E1-SEM-1"],
      ["23EC1102", "Circuits", 3, "CSE", "E1-SEM-1"],
    ]),
  );
  const { errors } = validateSubjects(parsed.rows, {
    existing: new Map([["23EC1102", { department: "ECE" }]]),
    departments,
    ownDepartment: "CSE",
  });
  assert.deepEqual(errors.map((e) => e.row), [2, 3]);
});

test("rejects a spreadsheet that is not the template", async () => {
  const { errors } = await parseSubjectWorkbook(Buffer.from("not a workbook"));
  assert.equal(errors.length, 1);
});
