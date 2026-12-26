import type * as ExcelJS from "exceljs";

/**
 * The student bulk upload accepts only the workbook the portal hands out: a
 * hidden identity sheet plus exactly the template's header row.
 */
export const TEMPLATE_SHEET = "UniZ Template";
export const TEMPLATE_VERSION = "1";
export const STUDENTS_TEMPLATE_MARKER = "UNIZ-STUDENTS-TEMPLATE";

export const STUDENT_TEMPLATE_HEADERS = [
  "Student ID",
  "Name",
  "Email",
  "Gender",
  "Branch",
  "Year",
  "Section",
  "Batch",
  "Room No",
  "Is In Campus",
  "Phone",
] as const;

export type TemplateIssue = { row?: number; field?: string; message: string };

export function addStudentTemplateMarker(workbook: ExcelJS.Workbook): void {
  const sheet = workbook.addWorksheet(TEMPLATE_SHEET, { state: "veryHidden" });
  sheet.addRow([STUDENTS_TEMPLATE_MARKER, TEMPLATE_VERSION]);
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const o = value as { text?: string; result?: unknown };
    if (typeof o.text === "string") return o.text.trim();
    if (o.result !== undefined && o.result !== null) return String(o.result).trim();
    return "";
  }
  return String(value).trim();
}

const FRESH = "Download a fresh student template from the portal and fill that file.";

export function checkStudentTemplate(workbook: ExcelJS.Workbook): TemplateIssue[] {
  const marker = workbook.getWorksheet(TEMPLATE_SHEET);
  const row = marker?.getRow(1);
  if (
    !marker ||
    text(row?.getCell(1).value) !== STUDENTS_TEMPLATE_MARKER ||
    text(row?.getCell(2).value) !== TEMPLATE_VERSION
  ) {
    return [{ message: `This is not the UniZ student template (or it is an older version). ${FRESH}` }];
  }
  const sheet = workbook.worksheets.find((w) => w.name !== TEMPLATE_SHEET);
  if (!sheet) return [{ message: `The template sheet is missing. ${FRESH}` }];

  const first = sheet.getRow(1);
  const actual: string[] = [];
  const width = Math.max(STUDENT_TEMPLATE_HEADERS.length, sheet.columnCount);
  for (let i = 1; i <= width; i++) actual.push(text(first.getCell(i).value));
  while (actual.length && actual[actual.length - 1] === "") actual.pop();
  const same =
    actual.length === STUDENT_TEMPLATE_HEADERS.length &&
    STUDENT_TEMPLATE_HEADERS.every((h, i) => actual[i] === h);
  if (!same) {
    return [
      {
        row: 1,
        message: `Header row must be exactly: ${STUDENT_TEMPLATE_HEADERS.join(" | ")}. Found: ${
          actual.join(" | ") || "(empty)"
        }. Columns cannot be renamed, reordered, added or removed. ${FRESH}`,
      },
    ];
  }
  return [];
}

export function checkStudentUploadExtension(name?: string): TemplateIssue[] {
  if (/\.xlsx$/i.test(String(name || ""))) return [];
  return [{ message: "Only the .xlsx student template is accepted. CSV and .xls files are rejected." }];
}
