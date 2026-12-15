const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");

process.env.DATABASE_URL ||=
  "postgresql://uniz:uniz@localhost:5432/uniz_template_test";

const {
  buildSemesterTemplateWorkbook,
  parseSemesterTemplateWorkbook,
  validateSemesterTemplate,
} = require("../dist/services/semester-registration-import.service");

function setSemesterFields(sheet, values) {
  sheet.eachRow((row) => {
    const field = String(row.getCell(1).value || "").trim();
    if (values[field]) row.getCell(2).value = values[field];
  });
}

function filledWorkbook() {
  return buildSemesterTemplateWorkbook().then(async (buffer) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);

    setSemesterFields(workbook.getWorksheet("Semester"), {
      "Semester ID": "O24-E1-SEM-1",
      "Semester Name": "O24 · E1 · SEM-1 (AY 2026-27)",
      "Academic Year": "AY 2026-27",
      Batch: "O24",
      Program: "B.Tech",
      "Registration Opens": "2027-01-04 09:00",
      "Registration Closes": "2027-01-10 18:00",
      "Semester Starts": "2027-01-12",
      "Semester Ends": "2027-05-08",
    });

    const subjects = workbook.getWorksheet("Subjects");
    subjects.addRow([
      "CSE",
      "E1",
      "",
      "24CS1101",
      "Programming for Problem Solving",
      "Core",
      "Theory",
      4,
      "Regular",
      "",
      "",
      "",
      "Yes",
    ]);
    subjects.addRow([
      "CSE",
      "E1",
      "",
      "24CS11XX",
      "Python Programming (NPTEL)",
      "Professional Elective",
      "Theory",
      3,
      "NPTEL/Elective-1",
      "ELECTIVE-1",
      "Professional Elective 1",
      1,
      "No",
    ]);
    subjects.addRow([
      "CSE",
      "E1",
      "",
      "24PE1101",
      "Physical Education",
      "PE",
      "Activity",
      1,
      "Regular",
      "PE",
      "Physical / Activity",
      1,
      "",
    ]);

    workbook
      .getWorksheet("Elective Groups")
      .addRow(["CSE", "E1", "ELECTIVE-1", "Professional Elective 1", 1]);

    return Buffer.from(await workbook.xlsx.writeBuffer());
  });
}

test("semester template provides editable sample fields", async () => {
  const parsed = await parseSemesterTemplateWorkbook(
    await buildSemesterTemplateWorkbook(),
  );
  const errors = validateSemesterTemplate(parsed);
  const messages = errors.map((error) => error.message);

  assert.equal(parsed.semester.id, "O24-E1-SEM-1");
  assert.equal(parsed.semester.name, "O24 · E1 · SEM-1 (AY 2026-27)");
  assert.equal(parsed.semester.academicYear, "AY 2026-27");
  assert.equal(parsed.semester.batch, "O24");
  assert.ok(!messages.some((message) => /Semester Name is required/.test(message)));
  assert.ok(!messages.some((message) => /Academic Year is required/.test(message)));
  assert.ok(!messages.some((message) => /Batch is required/.test(message)));
  assert.ok(messages.some((message) => /at least one subject/.test(message)));
});

test("filled semester template parses subjects, electives, and flags", async () => {
  const parsed = await parseSemesterTemplateWorkbook(await filledWorkbook());

  assert.equal(parsed.semester.id, "O24-E1-SEM-1");
  assert.equal(parsed.semester.batch, "O24");
  assert.equal(parsed.semester.academicYear, "AY 2026-27");
  assert.equal(parsed.semester.registrationStart, "2027-01-04 09:00");
  assert.equal(parsed.subjects.length, 3);
  assert.deepEqual(validateSemesterTemplate(parsed), []);

  const core = parsed.subjects.find(
    (subject) => subject.officialCode === "24CS1101",
  );
  assert.equal(core.batch, "O24");
  assert.equal(core.isMandatory, true);
  assert.equal(core.subjectType, "CORE");

  const elective = parsed.subjects.find(
    (subject) => subject.officialCode === "24CS11XX",
  );
  assert.equal(elective.isMandatory, false);
  assert.equal(elective.subjectType, "ELECTIVE");
  assert.equal(elective.electiveGroupCode, "ELECTIVE-1");

  const activity = parsed.subjects.find(
    (subject) => subject.officialCode === "24PE1101",
  );
  assert.equal(activity.isMandatory, false);
  assert.equal(activity.subjectType, "PE");
  assert.equal(activity.electiveGroupCode, "PE");

  assert.deepEqual(
    parsed.electiveGroups.map((group) => group.groupCode),
    ["ELECTIVE-1", "PE"],
  );
});

test("elective rows without a group or with a mismatched batch are rejected", async () => {
  const buffer = await filledWorkbook();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const subjects = workbook.getWorksheet("Subjects");
  subjects.getRow(2).getCell(10).value = "";
  subjects.getRow(2).getCell(13).value = "No";
  subjects.getRow(2).getCell(3).value = "O23";

  const parsed = await parseSemesterTemplateWorkbook(
    Buffer.from(await workbook.xlsx.writeBuffer()),
  );
  const messages = validateSemesterTemplate(parsed).map(
    (error) => error.message,
  );

  assert.ok(
    messages.some((message) =>
      /Optional or elective subjects need an Elective Group/.test(message),
    ),
  );
  assert.ok(
    messages.some((message) =>
      /does not match this semester's batch/.test(message),
    ),
  );
});
