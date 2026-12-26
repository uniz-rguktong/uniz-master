const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const t = require("../dist/utils/strict-template.util");

async function wb({ marker = true, headers } = {}) {
  const w = new ExcelJS.Workbook();
  w.addWorksheet("Template").addRow(headers || [...t.STUDENT_TEMPLATE_HEADERS]);
  if (marker) t.addStudentTemplateMarker(w);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await w.xlsx.writeBuffer());
  return loaded;
}

test("the real student template is accepted", async () => {
  assert.deepEqual(t.checkStudentTemplate(await wb()), []);
});

test("no marker, other template kinds, and edited headers are rejected", async () => {
  assert.match(t.checkStudentTemplate(await wb({ marker: false }))[0].message, /not the UniZ student template/);
  const base = [...t.STUDENT_TEMPLATE_HEADERS];
  for (const headers of [
    base.map((h, i) => (i === 1 ? "Full Name" : h)),
    [base[1], base[0], ...base.slice(2)],
    [...base, "Remarks"],
    base.slice(0, -1),
  ]) {
    const issues = t.checkStudentTemplate(await wb({ headers }));
    assert.match(issues[0].message, /Header row must be exactly/);
  }
});

test("only .xlsx is accepted", () => {
  assert.deepEqual(t.checkStudentUploadExtension("students.xlsx"), []);
  for (const n of ["students.csv", "students.xls", undefined]) {
    assert.match(t.checkStudentUploadExtension(n)[0].message, /Only the \.xlsx student template/);
  }
});
