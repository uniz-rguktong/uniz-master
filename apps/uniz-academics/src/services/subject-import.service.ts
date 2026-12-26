import * as ExcelJS from "exceljs";

export const SUBJECT_SHEET = "Subjects";
export const SUBJECT_HEADERS = ["Code", "Name", "Credits", "Department", "Semester"] as const;
export const MAX_SUBJECT_ROWS = 2000;

const SEMESTER = /^E[1-4]-SEM-[12]$/;
export const BASE_DEPARTMENTS = [
  "AIML", "ALL", "BS&H", "CE", "CHEM", "CIVIL", "CSE", "ECE", "EEE", "ME", "MECH", "MME",
];

export type SubjectRow = {
  code: string;
  name: string;
  credits: number;
  department: string;
  semester: string;
};
export type ImportIssue = { row?: number; message: string };
export type ParsedRow = Record<(typeof SUBJECT_HEADERS)[number], string> & { row: number };

export function buildSubjectWorkbook(): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(SUBJECT_SHEET);
  sheet.addRow([...SUBJECT_HEADERS]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((column, i) => {
    column.width = i === 1 ? 48 : 16;
  });
  const help = workbook.addWorksheet("How to fill");
  help.addRows([
    ["Code", "Official subject code, for example 23CS1101. An existing code is updated."],
    ["Name", "Subject title."],
    ["Credits", "A number from 0 to 10. Decimals such as 2.5 are allowed."],
    ["Department", BASE_DEPARTMENTS.join(", ")],
    ["Semester", "E1-SEM-1 to E4-SEM-2"],
  ]);
  help.columns.forEach((column, i) => {
    column.width = i === 1 ? 80 : 16;
  });
  return workbook;
}

function cellText(cell: ExcelJS.Cell): string {
  return String(cell.text ?? "").trim();
}

/** Read the Subjects sheet. A file-level problem returns no rows. */
export async function parseSubjectWorkbook(
  buffer: Buffer,
): Promise<{ rows: ParsedRow[]; errors: ImportIssue[] }> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    return { rows: [], errors: [{ message: "The file could not be read as .xlsx." }] };
  }
  const sheet = workbook.getWorksheet(SUBJECT_SHEET);
  const headerOk =
    sheet && SUBJECT_HEADERS.every((h, i) => cellText(sheet.getRow(1).getCell(i + 1)) === h);
  if (!sheet || !headerOk) {
    return {
      rows: [],
      errors: [{ message: "This is not the subject template. Download it and fill that file." }],
    };
  }

  const rows: ParsedRow[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const values = SUBJECT_HEADERS.map((_, i) => cellText(row.getCell(i + 1)));
    if (values.every((v) => !v)) return;
    const [Code, Name, Credits, Department, Semester] = values;
    rows.push({ row: number, Code, Name, Credits, Department, Semester });
  });
  if (rows.length === 0) return { rows, errors: [{ message: "The file has no subjects." }] };
  if (rows.length > MAX_SUBJECT_ROWS) {
    return {
      rows: [],
      errors: [{ message: `Upload at most ${MAX_SUBJECT_ROWS} subjects in one file.` }],
    };
  }
  return { rows, errors: [] };
}

/** Validate every row. `ownDepartment` limits an HOD to their branch. */
export function validateSubjects(
  rows: ParsedRow[],
  context: {
    existing: Map<string, { department: string }>;
    departments: Set<string>;
    ownDepartment?: string | null;
  },
): { subjects: SubjectRow[]; errors: ImportIssue[]; create: number; update: number } {
  const errors: ImportIssue[] = [];
  const subjects: SubjectRow[] = [];
  const seen = new Map<string, number>();

  for (const r of rows) {
    const code = r.Code.toUpperCase();
    const department = r.Department.toUpperCase();
    const semester = r.Semester.toUpperCase();
    const credits = Number(r.Credits);
    const problems: string[] = [];

    if (!/^[A-Z0-9][A-Z0-9._&-]{1,63}$/.test(code)) problems.push("Code is missing or has spaces or symbols.");
    else if (seen.has(code)) problems.push(`Code ${code} is already on row ${seen.get(code)}.`);
    else seen.set(code, r.row);
    if (!r.Name) problems.push("Name is missing.");
    if (r.Credits === "" || !Number.isFinite(credits) || credits < 0 || credits > 10) {
      problems.push("Credits must be a number from 0 to 10.");
    }
    if (!context.departments.has(department)) problems.push(`Unknown department "${r.Department}".`);
    if (!SEMESTER.test(semester)) problems.push("Semester must be E1-SEM-1 to E4-SEM-2.");
    if (
      /^summer internship( project)?$/i.test(r.Name) &&
      semester === "E3-SEM-2"
    ) {
      problems.push("Summer internship subjects belong to E4-SEM-1.");
    }
    if (context.ownDepartment !== undefined && context.ownDepartment !== null) {
      const current = context.existing.get(code)?.department.toUpperCase();
      if (department !== context.ownDepartment || (current && current !== context.ownDepartment)) {
        problems.push("HODs can only manage subjects for their own department.");
      }
    }

    if (problems.length) errors.push(...problems.map((message) => ({ row: r.row, message })));
    else subjects.push({ code, name: r.Name, credits, department, semester });
  }

  const update = subjects.filter((s) => context.existing.has(s.code)).length;
  return { subjects, errors, create: subjects.length - update, update };
}
