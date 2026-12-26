const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const t = require("../dist/utils/strict-template.util");

async function workbookFor(kind, { marker = true, headers } = {}) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet("Template");
  sheet.addRow(headers || [...t.templateHeaders(kind)]);
  if (marker) t.addTemplateMarker(wb, kind);
  // round-trip through xlsx like a real upload
  const buf = await wb.xlsx.writeBuffer();
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buf);
  return loaded;
}

test("the real template for each kind is accepted", async () => {
  for (const kind of ["GRADES", "ATTENDANCE"]) {
    assert.deepEqual(t.checkTemplate(await workbookFor(kind), kind), []);
  }
});

test("a workbook without the marker is rejected, even with the right headers", async () => {
  const wb = await workbookFor("GRADES", { marker: false });
  const errs = t.checkTemplate(wb, "GRADES");
  assert.match(errs[0].message, /not the UniZ grades template/);
});

test("a grades template is rejected for attendance and vice versa", async () => {
  assert.match(
    t.checkTemplate(await workbookFor("GRADES"), "ATTENDANCE")[0].message,
    /not the UniZ attendance template/,
  );
  assert.match(
    t.checkTemplate(await workbookFor("ATTENDANCE"), "GRADES")[0].message,
    /not the UniZ grades template/,
  );
});

test("renamed, reordered, extra or missing columns are rejected", async () => {
  const base = [...t.GRADES_TEMPLATE_HEADERS];
  const cases = {
    renamed: base.map((h, i) => (i === 7 ? "Marks" : h)),
    reordered: [base[1], base[0], ...base.slice(2)],
    extra: [...base, "Remarks"],
    missing: base.slice(0, -1),
  };
  for (const [name, headers] of Object.entries(cases)) {
    const wb = await workbookFor("GRADES", { headers });
    const errs = t.checkTemplate(wb, "GRADES");
    assert.equal(errs.length, 1, name);
    assert.match(errs[0].message, /Header row must be exactly/, name);
  }
});

test("only .xlsx files pass the extension check", () => {
  assert.deepEqual(t.checkUploadExtension("grades.xlsx", "GRADES"), []);
  assert.deepEqual(t.checkUploadExtension("GRADES.XLSX", "GRADES"), []);
  for (const name of ["grades.csv", "grades.xls", "grades", undefined]) {
    assert.match(t.checkUploadExtension(name, "GRADES")[0].message, /Only the \.xlsx grades template/);
  }
  assert.match(t.checkUploadExtension("a.csv", "ATTENDANCE")[0].message, /attendance/);
});
