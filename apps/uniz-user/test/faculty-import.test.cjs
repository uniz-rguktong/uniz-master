const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const svc = require("../dist/services/faculty-import.service");

async function build(rows = []) {
  return svc.buildFacultyWorkbook(rows);
}
async function buf(wb) {
  return Buffer.from(await wb.xlsx.writeBuffer());
}
function addRow(wb, values) {
  wb.getWorksheet("Faculty").addRow(values);
}
const ctx = (over = {}) => ({
  existing: new Map(),
  emails: new Map(),
  studentUsernames: new Set(),
  ...over,
});
const GOOD = ["hod_cse", "Dr Rao", "rao@gmail.com", "CSE", "Head of Department", "hod", "9876543210"];

test("template carries the marker, exact headers and dropdowns", async () => {
  const wb = await build([{ Username: "a.b", Name: "A B", Email: "ab@x.in", Department: "CSE", Designation: "Prof", Role: "teacher", Contact: "" }]);
  const sheet = wb.getWorksheet("Faculty");
  assert.deepEqual(sheet.getRow(1).values.slice(1), [...svc.FACULTY_HEADERS]);
  assert.equal(sheet.rowCount, 2);
  assert.equal(wb.getWorksheet("Template").getRow(2).getCell(2).value, svc.FACULTY_TEMPLATE_ID);
});

test("a filled template parses into normalised rows", async () => {
  const wb = await build();
  addRow(wb, GOOD);
  addRow(wb, ["Ramesh.Kumar", "Ramesh Kumar", "", "ece", "Lecturer", "TEACHER", "98765 43211"]);
  const parsed = await svc.parseFacultyWorkbook(await buf(wb));
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[1].username, "ramesh.kumar");
  assert.equal(parsed.rows[1].department, "ECE");
  assert.equal(parsed.rows[1].role, "teacher");
  assert.equal(parsed.rows[1].contact, "9876543211");
});

test("non-template files are rejected before any row is read", async () => {
  let parsed = await svc.parseFacultyWorkbook(Buffer.from("nope"));
  assert.match(parsed.issues[0].message, /not a readable/);

  const plain = new ExcelJS.Workbook();
  plain.addWorksheet("Sheet1").addRow(["Username"]);
  parsed = await svc.parseFacultyWorkbook(await buf(plain));
  assert.match(parsed.issues[0].message, /missing sheet/);

  let wb = await build();
  wb.getWorksheet("Template").getRow(2).getCell(2).value = "OTHER";
  parsed = await svc.parseFacultyWorkbook(await buf(wb));
  assert.match(parsed.issues[0].message, /Not a UniZ faculty template/);

  wb = await build();
  wb.getWorksheet("Faculty").getRow(1).getCell(3).value = "Mail";
  parsed = await svc.parseFacultyWorkbook(await buf(wb));
  assert.match(parsed.issues[0].message, /Header row must be exactly/);

  wb = await build();
  wb.addWorksheet("Extra");
  parsed = await svc.parseFacultyWorkbook(await buf(wb));
  assert.ok(parsed.issues.some((i) => /Unexpected sheet/.test(i.message)));
});

test("row problems are reported with the row number", async () => {
  const wb = await build();
  addRow(wb, ["1bad", "X", "not-an-email", "PHYSICS", "", "king", "12"]);
  addRow(wb, ["o210008", "Student Like", "s@x.in", "CSE", "", "teacher", ""]);
  addRow(wb, ["hod_x", "HOD X", "h@x.in", "ALL", "", "hod", ""]);
  addRow(wb, GOOD);
  addRow(wb, GOOD); // duplicate
  const parsed = await svc.parseFacultyWorkbook(await buf(wb));
  const msgs = parsed.issues.map((i) => `${i.row}:${i.message}`).join("\n");
  assert.match(msgs, /2:Username "1bad"/);
  assert.match(msgs, /2:Email "not-an-email"/);
  assert.match(msgs, /2:Department "PHYSICS"/);
  assert.match(msgs, /2:Role "king"/);
  assert.match(msgs, /2:Contact "12"/);
  assert.match(msgs, /3:Username "o210008" looks like a student ID/);
  assert.match(msgs, /4:A hod needs a real department/);
  assert.match(msgs, /6:Duplicate username \(also on row 5\)/);
  assert.match(msgs, /6:Duplicate email/);
});

test("validation plans creates and updates and protects existing accounts", async () => {
  const wb = await build();
  addRow(wb, GOOD); // new
  addRow(wb, ["old.fac", "Renamed", "", "ECE", "Prof", "teacher", ""]); // update
  addRow(wb, ["role.change", "R C", "", "CSE", "", "dean", ""]); // role differs
  addRow(wb, ["mail.change", "M C", "new@x.in", "CSE", "", "teacher", ""]); // email differs
  addRow(wb, ["noemail", "No Email", "", "CSE", "", "teacher", ""]); // new without email
  addRow(wb, ["taken.mail", "T M", "taken@x.in", "CSE", "", "teacher", ""]);
  addRow(wb, ["stu.like", "S L", "sl@x.in", "CSE", "", "teacher", ""]);
  const parsed = await svc.parseFacultyWorkbook(await buf(wb));
  assert.deepEqual(parsed.issues, []);
  const { errors, plan } = svc.validateFaculty(
    parsed,
    ctx({
      existing: new Map([
        ["old.fac", { username: "old.fac", email: "old@x.in", role: "teacher" }],
        ["role.change", { username: "role.change", email: "rc@x.in", role: "teacher" }],
        ["mail.change", { username: "mail.change", email: "mc@x.in", role: "teacher" }],
      ]),
      emails: new Map([["taken@x.in", "someone.else"]]),
      studentUsernames: new Set(["stu.like"]),
    }),
  );
  assert.deepEqual(plan.create.map((r) => r.username), ["hod_cse"]);
  assert.deepEqual(plan.update.map((r) => r.username), ["old.fac"]);
  const msgs = errors.map((e) => e.message).join("\n");
  assert.match(msgs, /role\.change" already exists with role teacher/);
  assert.match(msgs, /mail\.change" already exists with email mc@x\.in/);
  assert.match(msgs, /Email is required for a new account/);
  assert.match(msgs, /Email taken@x\.in already belongs to "someone\.else"/);
  assert.match(msgs, /"stu\.like" is a student account/);
  assert.deepEqual(svc.planSummary(plan), { create: 1, update: 1, total: 2 });
});

test("an empty template is not importable", async () => {
  const parsed = await svc.parseFacultyWorkbook(await buf(await build()));
  assert.match(parsed.issues.map((i) => i.message).join("\n"), /No rows to import/);
});

test("webadmin can never be created or changed through the workbook", async () => {
  const wb = await build();
  addRow(wb, ["webadmin", "Web", "w@x.in", "ALL", "", "teacher", ""]);
  const parsed = await svc.parseFacultyWorkbook(await buf(wb));
  const { errors } = svc.validateFaculty(parsed, ctx());
  assert.match(errors.map((e) => e.message).join("\n"), /webadmin account cannot be created or changed here/);
});
