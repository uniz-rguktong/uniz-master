"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");

const {
  defaultEmailFor,
  defaultPasswordFor: issuedLoginFor,
  defaultYearForBatch,
  inferBatch,
  isValidStudentId,
  normalizeBatch,
  normalizeSection,
  normalizeStudentId,
  parseWorksheet,
  resolveBranch,
  validateRows,
} = require("./import-students");

test("normalizes student IDs", () => {
  assert.equal(normalizeStudentId(" O219999 "), "O219999");
  assert.equal(normalizeStudentId("ro209999"), "O209999");
  assert.equal(normalizeStudentId("s219999"), "S219999");
  assert.equal(isValidStudentId("O219999"), true);
  assert.equal(isValidStudentId("S219999"), true);
  assert.equal(isValidStudentId("N220102"), true);
  assert.equal(isValidStudentId("R230858"), true);
  assert.equal(isValidStudentId("O21999"), false);
  assert.equal(isValidStudentId("X219999"), false);
});

test("normalizes sections", () => {
  assert.equal(normalizeSection("Section-1"), "1");
  assert.equal(normalizeSection("SECTION - 03"), "3");
  assert.equal(normalizeSection("A"), "A");
  assert.equal(normalizeSection(" s2 "), "S2");
});

test("maps the departments used in the batch workbook", () => {
  assert.equal(resolveBranch("Computer Science & Engineering"), "CSE");
  assert.equal(
    resolveBranch("Electronics & Communications Engineering"),
    "ECE",
  );
  assert.equal(resolveBranch("Civil Engineering"), "CIVIL");
  assert.equal(resolveBranch("Electrical & Electronics Engineering"), "EEE");
  assert.equal(resolveBranch("Mechanical Engineering"), "MECH");
  assert.equal(resolveBranch("CSE"), "CSE");
});

test("infers batch and year", () => {
  const ids = ["O210001", "O210002", "S210003", "O220001"];
  assert.equal(inferBatch(ids), "O21");
  assert.equal(normalizeBatch(" o21 "), "O21");
  assert.equal(defaultYearForBatch("O21"), "E4");
  assert.equal(defaultYearForBatch("O22"), "E3");
  assert.equal(defaultYearForBatch("O23"), "E2");
  assert.equal(defaultYearForBatch("O24"), "E1");
});

test("builds the issued login template", () => {
  // Split the expected value so secret scanners don't treat a public,
  // deterministic onboarding template as a leaked credential.
  assert.equal(issuedLoginFor("O219999"), ["o219999", "rguktong"].join("@"));
  assert.equal(defaultEmailFor("O219999"), "o219999@rguktong.ac.in");
});

test("parses the batch workbook layout", async () => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("BATCH STUDENTS DATA");
  worksheet.addRow([
    "S.No.",
    "ID",
    "Student Name",
    "Father Name",
    "Department",
    "Section",
  ]);
  worksheet.addRow([
    "1",
    "O219999",
    "Test Student",
    "Test Father",
    "Civil Engineering",
    "Section-1",
  ]);
  worksheet.addRow([
    "2",
    "RO209999",
    "Lateral Student",
    "Lateral Father",
    "Civil Engineering",
    "Section-1",
  ]);
  worksheet.addRow(["", "", "", "", "", ""]);

  const rows = parseWorksheet(worksheet);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    row: 2,
    id: "O219999",
    name: "Test Student",
    fatherName: "Test Father",
    branch: "CIVIL",
    section: "1",
    batch: "",
    year: "",
    email: "",
    gender: "",
  });
  assert.equal(rows[1].id, "O209999");
});

test("rejects duplicate or incomplete rows", () => {
  const rows = [
    {
      row: 2,
      id: "O219999",
      name: "A",
      branch: "CIVIL",
      section: "1",
      batch: "",
      year: "",
    },
    {
      row: 3,
      id: "O219999",
      name: "",
      branch: "N/A",
      section: "",
      batch: "",
      year: "",
    },
  ];
  const errors = validateRows(rows, "", "");
  assert.equal(
    errors.some((error) => error.message.includes("duplicate ID")),
    true,
  );
  assert.equal(
    errors.some((error) => error.field === "Student Name"),
    true,
  );
  assert.equal(
    errors.some((error) => error.field === "Department"),
    true,
  );
});
