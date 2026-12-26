import type * as ExcelJS from "exceljs";
import type { UploadValidationError } from "./excel-strict-validation.util";

/**
 * Grades and attendance uploads accept only the workbook the portal hands out.
 * The template carries a hidden identity sheet; an upload must carry the same
 * marker and exactly the template's header row.
 */
export const TEMPLATE_SHEET = "UniZ Template";
export const TEMPLATE_VERSION = "1";

export type LegacyTemplateKind = "GRADES" | "ATTENDANCE";

export const GRADES_TEMPLATE_HEADERS = [
  "Student ID",
  "Student Name",
  "Internal Code",
  "Academic Code",
  "Subject Name",
  "Subject Name Override",
  "Semester ID",
  "Grade (EX, A, B, C, D, E, R)",
  "Pass Date",
  "Is Remedial",
] as const;

export const ATTENDANCE_TEMPLATE_HEADERS = [
  "Student ID",
  "Student Name",
  "Internal Code",
  "Academic Code",
  "Subject Name",
  "Subject Name Override",
  "Semester ID",
  "Total Classes Occurred",
  "Total Classes Attended",
  "Batch",
] as const;

export function templateHeaders(kind: LegacyTemplateKind): readonly string[] {
  return kind === "GRADES" ? GRADES_TEMPLATE_HEADERS : ATTENDANCE_TEMPLATE_HEADERS;
}

export function templateMarker(kind: LegacyTemplateKind): string {
  return `UNIZ-${kind}-TEMPLATE`;
}

/** Add the hidden identity sheet to a template workbook. */
export function addTemplateMarker(
  workbook: ExcelJS.Workbook,
  kind: LegacyTemplateKind,
): void {
  const sheet = workbook.addWorksheet(TEMPLATE_SHEET, { state: "veryHidden" });
  sheet.addRow([templateMarker(kind), TEMPLATE_VERSION]);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const o = value as { text?: string; result?: unknown };
    if (typeof o.text === "string") return o.text.trim();
    if (o.result !== undefined && o.result !== null) return String(o.result).trim();
    return "";
  }
  return String(value).trim();
}

/** Reject anything that is not the current template. Returns the problems found. */
export function checkTemplate(
  workbook: ExcelJS.Workbook,
  kind: LegacyTemplateKind,
): UploadValidationError[] {
  const label = kind === "GRADES" ? "grades" : "attendance";
  const fresh = `Download a fresh ${label} template from the portal and fill that file.`;
  const marker = workbook.getWorksheet(TEMPLATE_SHEET);
  const row = marker?.getRow(1);
  if (
    !marker ||
    cellText(row?.getCell(1).value) !== templateMarker(kind) ||
    cellText(row?.getCell(2).value) !== TEMPLATE_VERSION
  ) {
    return [
      {
        message: `This is not the UniZ ${label} template (or it is an older version). ${fresh}`,
      },
    ];
  }

  const sheet = workbook.worksheets.find((w) => w.name !== TEMPLATE_SHEET);
  if (!sheet) return [{ message: `The template sheet is missing. ${fresh}` }];

  const expected = templateHeaders(kind);
  const first = sheet.getRow(1);
  const actual: string[] = [];
  const width = Math.max(expected.length, sheet.columnCount);
  for (let i = 1; i <= width; i++) actual.push(cellText(first.getCell(i).value));
  while (actual.length && actual[actual.length - 1] === "") actual.pop();

  const same =
    actual.length === expected.length && expected.every((h, i) => actual[i] === h);
  if (!same) {
    return [
      {
        row: 1,
        message: `Header row must be exactly: ${expected.join(" | ")}. Found: ${
          actual.join(" | ") || "(empty)"
        }. Columns cannot be renamed, reordered, added or removed. ${fresh}`,
      },
    ];
  }
  return [];
}

/** Only .xlsx files are accepted; CSV and legacy .xls are rejected up front. */
export function checkUploadExtension(
  originalName: string | undefined,
  kind: LegacyTemplateKind,
): UploadValidationError[] {
  if (/\.xlsx$/i.test(String(originalName || ""))) return [];
  return [
    {
      message: `Only the .xlsx ${kind === "GRADES" ? "grades" : "attendance"} template is accepted. CSV and .xls files are rejected.`,
    },
  ];
}
