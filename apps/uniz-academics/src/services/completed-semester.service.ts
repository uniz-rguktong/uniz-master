/**
 * Completed-semester workbook.
 *
 * One strict Excel template loads a semester that is already over: the
 * semester record, its subjects, every student's registration, results,
 * attendance and remedial attempts. Students never register again.
 *
 * The template is the only accepted format. A file that is not the UniZ
 * completed-semester template (marker, version, sheets, exact headers, matching
 * semester id) is rejected before any row is read.
 */
import * as ExcelJS from "exceljs";
import prisma from "../utils/prisma.util";
import { GRADE_MAP, mapGradeToPoint } from "../utils/helpers.util";
import { buildSubjectSnapshot } from "../utils/subject-snapshot.util";

export const COMPLETED_TEMPLATE_ID = "UNIZ-COMPLETED-SEMESTER";
export const COMPLETED_TEMPLATE_VERSION = "1";

export const SHEET = {
  instructions: "Instructions",
  semester: "Semester",
  subjects: "Subjects",
  results: "Results",
  attendance: "Attendance",
  remedials: "Remedials",
} as const;

export const HEADERS = {
  subjects: ["Branch", "Subject Code", "Subject Name", "Subject Type", "Credits"],
  results: ["Student ID", "Student Name", "Branch", "Subject Code", "Grade"],
  attendance: [
    "Student ID",
    "Student Name",
    "Branch",
    "Subject Code",
    "Total Classes",
    "Attended Classes",
  ],
  remedials: ["Student ID", "Subject Code", "Attempt", "Grade", "Pass Date"],
} as const;

export const SUBJECT_TYPES = ["CORE", "ELECTIVE", "OPEN_ELECTIVE", "PE"] as const;
export const GRADE_LETTERS = Object.keys(GRADE_MAP);
const BRANCHES = ["CSE", "ECE", "EEE", "CIVIL", "MECH", "AIML", "BS&H", "ALL"];

const BRANCH_ALIAS: Record<string, string> = {
  CSE: "CSE",
  ECE: "ECE",
  EEE: "EEE",
  CIVIL: "CIVIL",
  CE: "CIVIL",
  MECH: "MECH",
  MECHANICAL: "MECH",
  ME: "MECH",
  AIML: "AIML",
  "AI/ML": "AIML",
  AI_ML: "AIML",
  "BS&H": "BS&H",
  BSH: "BS&H",
  ALL: "ALL",
};

export function normalizeBranch(value: unknown): string {
  const raw = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  return BRANCH_ALIAS[raw] || "";
}

/** Branch code stored on BranchAllocation (matches existing approved rows). */
function allocationBranch(display: string): string {
  if (display === "CIVIL") return "CE";
  if (display === "MECH") return "ME";
  if (display === "BS&H") return "ALL";
  return display;
}

export type SemesterMeta = {
  batch: string;
  year: string; // E1..E4
  semester: string; // SEM-1 | SEM-2
};

export function semesterIdFor(meta: SemesterMeta): string {
  return `${meta.batch}-${meta.year}-${meta.semester}`;
}

/** Calendar year a batch is in `year`: O21 E1 = AY 2023-24, E4 = AY 2026-27. */
export function academicCalendar(meta: SemesterMeta): string {
  const yy = Number(meta.batch.slice(1));
  const e = Number(meta.year.slice(1));
  const start = 2000 + yy + 1 + e;
  return `AY ${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function semesterNameFor(meta: SemesterMeta): string {
  return `${meta.batch} · ${meta.year} · ${meta.semester} (${academicCalendar(meta)})`;
}

export function validateMeta(meta: Partial<SemesterMeta>): string | null {
  if (!/^[A-Z]\d{2}$/.test(String(meta.batch || ""))) {
    return "Batch must look like O21.";
  }
  if (!/^E[1-4]$/.test(String(meta.year || ""))) {
    return "Academic Year must be E1, E2, E3 or E4.";
  }
  if (!/^SEM-[12]$/.test(String(meta.semester || ""))) {
    return "Semester must be SEM-1 or SEM-2.";
  }
  return null;
}

/* ───────────────────────── template build ───────────────────────── */

export type TemplateStudent = { id: string; name: string; branch: string };
export type TemplateSubject = {
  branch: string;
  code: string;
  name: string;
  type: string;
  credits: number;
};
export type TemplatePrefill = {
  subjects: TemplateSubject[];
  students: TemplateStudent[];
  grades?: Map<string, string | number>; // `${studentId}|${code}` -> grade
  attendance?: Map<string, { total: number; attended: number }>;
  remedials?: Array<{
    studentId: string;
    code: string;
    attempt: number;
    grade: string | number;
    passDate?: string;
  }>;
};

type ListRule = { type: "list"; allowBlank: boolean; formulae: string[]; showErrorMessage?: boolean };
function addListRule(sheet: ExcelJS.Worksheet, range: string, rule: ListRule) {
  // ExcelJS supports data validations at runtime; its typings omit them.
  (sheet as unknown as { dataValidations: { add: (r: string, v: ListRule) => void } }).dataValidations.add(range, rule);
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0B1B3A" },
  };
  row.alignment = { vertical: "middle" };
}

function subjectsForStudent(
  student: TemplateStudent,
  subjects: TemplateSubject[],
): TemplateSubject[] {
  const branch = normalizeBranch(student.branch);
  return subjects.filter((s) => {
    const b = normalizeBranch(s.branch);
    return b === "ALL" || b === "BS&H" || b === branch;
  });
}

export async function buildCompletedSemesterWorkbook(
  meta: SemesterMeta,
  prefill: TemplatePrefill,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const id = semesterIdFor(meta);

  const info = wb.addWorksheet(SHEET.instructions);
  [
    `Completed semester workbook — ${semesterNameFor(meta)}`,
    "",
    "Use this file for a semester that is already over. Students do not register again: registrations are created from the Results and Attendance rows.",
    "",
    "1. Do not rename sheets, reorder or rename header cells, or change the Semester sheet. Files that differ from this template are rejected.",
    "2. Subjects: one row per subject and branch. Use ALL for a subject every branch takes. Subject Type is CORE, ELECTIVE, OPEN_ELECTIVE or PE.",
    "3. Results: one row per student and subject. Grade is EX, A, B, C, D, E or R (or a number 0-10). Leave Grade blank for a subject the student did not take.",
    "4. Attendance (optional): Total Classes and Attended Classes as whole numbers. Leave both blank to skip a row.",
    "5. Remedials (optional): one row per extra attempt. Attempt is 2 for the first remedial, 3 for the next. The original failed grade stays on record.",
    "6. Upload with Check only first. Fix every listed row, then upload again to apply. Re-uploading the same file is safe; rows are updated, not duplicated.",
    "7. Every Student ID must exist and belong to the batch above. A student's year follows their batch, not their ID prefix.",
  ].forEach((line) => info.addRow([line]));
  info.getColumn(1).width = 140;
  info.getRow(1).font = { bold: true, size: 14 };

  const sem = wb.addWorksheet(SHEET.semester);
  sem.addRow(["Field", "Value", "Notes"]);
  styleHeader(sem.getRow(1));
  const semRows: Array<[string, string, string]> = [
    ["Template", COMPLETED_TEMPLATE_ID, "Do not edit"],
    ["Version", COMPLETED_TEMPLATE_VERSION, "Do not edit"],
    ["Batch", meta.batch, "Do not edit"],
    ["Academic Year", meta.year, "Do not edit"],
    ["Semester", meta.semester, "Do not edit"],
    ["Semester ID", id, "Do not edit"],
    ["Academic Calendar", academicCalendar(meta), "Do not edit"],
  ];
  semRows.forEach((r) => sem.addRow(r));
  sem.columns = [{ width: 22 }, { width: 34 }, { width: 24 }];

  const sub = wb.addWorksheet(SHEET.subjects);
  sub.addRow([...HEADERS.subjects]);
  styleHeader(sub.getRow(1));
  prefill.subjects.forEach((s) =>
    sub.addRow([s.branch, s.code, s.name, s.type, s.credits]),
  );
  sub.columns = [
    { width: 12 },
    { width: 16 },
    { width: 44 },
    { width: 16 },
    { width: 10 },
  ];
  sub.views = [{ state: "frozen", ySplit: 1 }];
  addListRule(sub, "A2:A2000", { type: "list", allowBlank: false, formulae: [`"${BRANCHES.join(",")}"`] });
  addListRule(sub, "D2:D2000", { type: "list", allowBlank: false, formulae: [`"${SUBJECT_TYPES.join(",")}"`] });

  const res = wb.addWorksheet(SHEET.results);
  res.addRow([...HEADERS.results]);
  styleHeader(res.getRow(1));
  const att = wb.addWorksheet(SHEET.attendance);
  att.addRow([...HEADERS.attendance]);
  styleHeader(att.getRow(1));
  for (const st of prefill.students) {
    for (const s of subjectsForStudent(st, prefill.subjects)) {
      const key = `${st.id}|${s.code}`;
      res.addRow([st.id, st.name, st.branch, s.code, prefill.grades?.get(key) ?? ""]);
      const a = prefill.attendance?.get(key);
      att.addRow([
        st.id,
        st.name,
        st.branch,
        s.code,
        a ? a.total : "",
        a ? a.attended : "",
      ]);
    }
  }
  res.columns = [
    { width: 14 },
    { width: 30 },
    { width: 12 },
    { width: 16 },
    { width: 10 },
  ];
  att.columns = [
    { width: 14 },
    { width: 30 },
    { width: 12 },
    { width: 16 },
    { width: 14 },
    { width: 16 },
  ];
  res.views = [{ state: "frozen", ySplit: 1 }];
  att.views = [{ state: "frozen", ySplit: 1 }];
  addListRule(res, "E2:E60000", { type: "list", allowBlank: true, formulae: [`"${GRADE_LETTERS.join(",")}"`], showErrorMessage: false });

  const rem = wb.addWorksheet(SHEET.remedials);
  rem.addRow([...HEADERS.remedials]);
  styleHeader(rem.getRow(1));
  (prefill.remedials || []).forEach((r) =>
    rem.addRow([r.studentId, r.code, r.attempt, r.grade, r.passDate || ""]),
  );
  rem.columns = [
    { width: 14 },
    { width: 16 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
  ];
  rem.views = [{ state: "frozen", ySplit: 1 }];
  return wb;
}

/* ─────────────────────────── parsing ─────────────────────────── */

export type ParseIssue = { sheet: string; row?: number; message: string };

export type ParsedCompleted = {
  meta: SemesterMeta;
  semesterId: string;
  subjects: Array<{
    row: number;
    branch: string;
    code: string;
    name: string;
    type: string;
    credits: number;
  }>;
  results: Array<{
    row: number;
    studentId: string;
    code: string;
    grade: number;
  }>;
  attendance: Array<{
    row: number;
    studentId: string;
    code: string;
    total: number;
    attended: number;
  }>;
  remedials: Array<{
    row: number;
    studentId: string;
    code: string;
    attempt: number;
    grade: number;
    passDate: Date | null;
  }>;
  skippedBlank: { results: number; attendance: number };
  issues: ParseIssue[];
};

function cellText(cell: ExcelJS.Cell | undefined): string {
  if (!cell) return "";
  const v = cell.value as unknown;
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: Array<{ text: string }> };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("").trim();
    if (o.result !== undefined && o.result !== null) return String(o.result).trim();
    if (typeof o.text === "string") return o.text.trim();
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return "";
  }
  return String(v).trim();
}

function rowTexts(row: ExcelJS.Row, width: number): string[] {
  const out: string[] = [];
  for (let c = 1; c <= width; c++) out.push(cellText(row.getCell(c)));
  return out;
}

function checkHeaders(
  sheet: ExcelJS.Worksheet,
  expected: readonly string[],
  issues: ParseIssue[],
): boolean {
  const first = sheet.getRow(1);
  const actual = rowTexts(first, Math.max(expected.length, first.cellCount, 1));
  const trimmedActual = actual.slice();
  while (trimmedActual.length && trimmedActual[trimmedActual.length - 1] === "") {
    trimmedActual.pop();
  }
  const same =
    trimmedActual.length === expected.length &&
    expected.every((h, i) => trimmedActual[i] === h);
  if (!same) {
    issues.push({
      sheet: sheet.name,
      row: 1,
      message: `Header row must be exactly: ${expected.join(" | ")}. Found: ${
        trimmedActual.join(" | ") || "(empty)"
      }. Download a fresh template.`,
    });
  }
  return same;
}

const STUDENT_ID = /^[A-Z]\d{6}$/;

function isBlankRow(values: string[]): boolean {
  return values.every((v) => v === "");
}

function parseInteger(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

function parseGrade(text: string): number | null {
  const upper = text.toUpperCase();
  if (GRADE_MAP[upper] !== undefined) return GRADE_MAP[upper];
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const n = mapGradeToPoint(text);
  return n >= 0 && n <= 10 ? n : null;
}

export async function parseCompletedSemesterWorkbook(
  buffer: Buffer,
): Promise<ParsedCompleted> {
  const issues: ParseIssue[] = [];
  const empty = (): ParsedCompleted => ({
    meta: { batch: "", year: "", semester: "" },
    semesterId: "",
    subjects: [],
    results: [],
    attendance: [],
    remedials: [],
    skippedBlank: { results: 0, attendance: 0 },
    issues,
  });

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    issues.push({
      sheet: "File",
      message: "This is not a readable .xlsx workbook. Download the template and fill it in Excel.",
    });
    return empty();
  }

  const names = wb.worksheets.map((w) => w.name);
  const required = [SHEET.semester, SHEET.subjects, SHEET.results, SHEET.attendance, SHEET.remedials];
  const missing = required.filter((n) => !names.includes(n));
  if (missing.length) {
    issues.push({
      sheet: "File",
      message: `Not the UniZ completed-semester template: missing sheet(s) ${missing.join(", ")}. Download the template from the portal.`,
    });
    return empty();
  }
  const extra = names.filter((n) => n !== SHEET.instructions && !required.includes(n as never));
  if (extra.length) {
    issues.push({
      sheet: "File",
      message: `Unexpected sheet(s): ${extra.join(", ")}. Remove them or download a fresh template.`,
    });
  }

  // Semester sheet: key / value rows
  const semSheet = wb.getWorksheet(SHEET.semester)!;
  const kv = new Map<string, string>();
  semSheet.eachRow((row, n) => {
    if (n === 1) return;
    const k = cellText(row.getCell(1));
    if (k) kv.set(k, cellText(row.getCell(2)));
  });
  if (
    kv.get("Template") !== COMPLETED_TEMPLATE_ID ||
    kv.get("Version") !== COMPLETED_TEMPLATE_VERSION
  ) {
    issues.push({
      sheet: SHEET.semester,
      message: `Not a UniZ completed-semester template (version ${COMPLETED_TEMPLATE_VERSION}). Download the current template.`,
    });
    return empty();
  }
  const meta: SemesterMeta = {
    batch: (kv.get("Batch") || "").toUpperCase(),
    year: (kv.get("Academic Year") || "").toUpperCase(),
    semester: (kv.get("Semester") || "").toUpperCase(),
  };
  const metaErr = validateMeta(meta);
  if (metaErr) {
    issues.push({ sheet: SHEET.semester, message: metaErr });
    return empty();
  }
  const semesterId = semesterIdFor(meta);
  if (kv.get("Semester ID") !== semesterId) {
    issues.push({
      sheet: SHEET.semester,
      message: `Semester ID must be ${semesterId} for ${meta.batch} ${meta.year} ${meta.semester}. The Semester sheet was edited; download a fresh template.`,
    });
  }
  if (kv.get("Academic Calendar") !== academicCalendar(meta)) {
    issues.push({
      sheet: SHEET.semester,
      message: `Academic Calendar must be ${academicCalendar(meta)}.`,
    });
  }

  const out: ParsedCompleted = {
    meta,
    semesterId,
    subjects: [],
    results: [],
    attendance: [],
    remedials: [],
    skippedBlank: { results: 0, attendance: 0 },
    issues,
  };

  // Subjects
  const subSheet = wb.getWorksheet(SHEET.subjects)!;
  if (checkHeaders(subSheet, HEADERS.subjects, issues)) {
    subSheet.eachRow((row, n) => {
      if (n === 1) return;
      const v = rowTexts(row, HEADERS.subjects.length);
      if (isBlankRow(v)) return;
      const [branchRaw, codeRaw, name, typeRaw, creditsRaw] = v;
      const branch = normalizeBranch(branchRaw);
      const code = codeRaw.toUpperCase();
      const type = typeRaw.toUpperCase();
      const credits = Number(creditsRaw);
      if (!branch) issues.push({ sheet: SHEET.subjects, row: n, message: `Branch "${branchRaw}" is not one of ${BRANCHES.join(", ")}.` });
      if (!/^[A-Z0-9]{4,12}$/.test(code)) issues.push({ sheet: SHEET.subjects, row: n, message: `Subject Code "${codeRaw}" must be 4-12 letters or digits.` });
      if (!name) issues.push({ sheet: SHEET.subjects, row: n, message: "Subject Name is required." });
      if (!(SUBJECT_TYPES as readonly string[]).includes(type)) issues.push({ sheet: SHEET.subjects, row: n, message: `Subject Type "${typeRaw}" must be ${SUBJECT_TYPES.join(", ")}.` });
      if (!Number.isFinite(credits) || credits <= 0 || credits > 12) issues.push({ sheet: SHEET.subjects, row: n, message: `Credits "${creditsRaw}" must be a number from 0.5 to 12.` });
      out.subjects.push({ row: n, branch, code, name, type, credits });
    });
    const seen = new Set<string>();
    for (const s of out.subjects) {
      const key = `${s.branch}|${s.code}`;
      if (seen.has(key)) issues.push({ sheet: SHEET.subjects, row: s.row, message: `Duplicate subject ${s.code} for ${s.branch}.` });
      seen.add(key);
    }
    const byCode = new Map<string, (typeof out.subjects)[number]>();
    for (const s of out.subjects) {
      const first = byCode.get(s.code);
      if (!first) byCode.set(s.code, s);
      else if (first.credits !== s.credits || first.name !== s.name) {
        issues.push({ sheet: SHEET.subjects, row: s.row, message: `Subject ${s.code} appears with a different name or credits than row ${first.row}. One code, one name and credit value.` });
      }
    }
    if (out.subjects.length === 0) issues.push({ sheet: SHEET.subjects, message: "Add at least one subject." });
  }

  // Results
  const resSheet = wb.getWorksheet(SHEET.results)!;
  if (checkHeaders(resSheet, HEADERS.results, issues)) {
    const seen = new Set<string>();
    resSheet.eachRow((row, n) => {
      if (n === 1) return;
      const v = rowTexts(row, HEADERS.results.length);
      if (isBlankRow(v)) return;
      const studentId = v[0].toUpperCase();
      const code = v[3].toUpperCase();
      const gradeText = v[4];
      if (!gradeText) {
        out.skippedBlank.results += 1;
        return;
      }
      if (!STUDENT_ID.test(studentId)) return void issues.push({ sheet: SHEET.results, row: n, message: `Student ID "${v[0]}" must look like O210008.` });
      const grade = parseGrade(gradeText);
      if (grade === null) return void issues.push({ sheet: SHEET.results, row: n, message: `Grade "${gradeText}" must be EX, A, B, C, D, E, R or a number 0-10.` });
      const key = `${studentId}|${code}`;
      if (seen.has(key)) return void issues.push({ sheet: SHEET.results, row: n, message: `Duplicate result for ${studentId} in ${code}.` });
      seen.add(key);
      out.results.push({ row: n, studentId, code, grade });
    });
  }

  // Attendance
  const attSheet = wb.getWorksheet(SHEET.attendance)!;
  if (checkHeaders(attSheet, HEADERS.attendance, issues)) {
    const seen = new Set<string>();
    attSheet.eachRow((row, n) => {
      if (n === 1) return;
      const v = rowTexts(row, HEADERS.attendance.length);
      if (isBlankRow(v)) return;
      const studentId = v[0].toUpperCase();
      const code = v[3].toUpperCase();
      if (!v[4] && !v[5]) {
        out.skippedBlank.attendance += 1;
        return;
      }
      if (!STUDENT_ID.test(studentId)) return void issues.push({ sheet: SHEET.attendance, row: n, message: `Student ID "${v[0]}" must look like O210008.` });
      const total = parseInteger(v[4]);
      const attended = parseInteger(v[5]);
      if (total === null || attended === null) return void issues.push({ sheet: SHEET.attendance, row: n, message: "Total Classes and Attended Classes must both be whole numbers." });
      if (attended > total) return void issues.push({ sheet: SHEET.attendance, row: n, message: `Attended Classes (${attended}) cannot exceed Total Classes (${total}).` });
      const key = `${studentId}|${code}`;
      if (seen.has(key)) return void issues.push({ sheet: SHEET.attendance, row: n, message: `Duplicate attendance for ${studentId} in ${code}.` });
      seen.add(key);
      out.attendance.push({ row: n, studentId, code, total, attended });
    });
  }

  // Remedials
  const remSheet = wb.getWorksheet(SHEET.remedials)!;
  if (checkHeaders(remSheet, HEADERS.remedials, issues)) {
    const seen = new Set<string>();
    remSheet.eachRow((row, n) => {
      if (n === 1) return;
      const v = rowTexts(row, HEADERS.remedials.length);
      if (isBlankRow(v)) return;
      const studentId = v[0].toUpperCase();
      const code = v[1].toUpperCase();
      const attempt = parseInteger(v[2]);
      const grade = parseGrade(v[3]);
      if (!STUDENT_ID.test(studentId)) return void issues.push({ sheet: SHEET.remedials, row: n, message: `Student ID "${v[0]}" must look like O210008.` });
      if (attempt === null || attempt < 2 || attempt > 9) return void issues.push({ sheet: SHEET.remedials, row: n, message: `Attempt "${v[2]}" must be 2 or more (2 = first remedial).` });
      if (grade === null) return void issues.push({ sheet: SHEET.remedials, row: n, message: `Grade "${v[3]}" must be EX, A, B, C, D, E, R or a number 0-10.` });
      let passDate: Date | null = null;
      if (v[4]) {
        const d = new Date(v[4]);
        if (Number.isNaN(d.getTime())) return void issues.push({ sheet: SHEET.remedials, row: n, message: `Pass Date "${v[4]}" must be a date such as 2025-06-30.` });
        passDate = d;
      }
      const key = `${studentId}|${code}|${attempt}`;
      if (seen.has(key)) return void issues.push({ sheet: SHEET.remedials, row: n, message: `Duplicate attempt ${attempt} for ${studentId} in ${code}.` });
      seen.add(key);
      out.remedials.push({ row: n, studentId, code, attempt, grade, passDate });
    });
  }

  return out;
}

/* ─────────────────────────── validation ─────────────────────────── */

export type ValidationContext = {
  /** Student profiles keyed by upper-case id. */
  profiles: Map<string, { batch: string; branch: string; name: string }>;
  /** Existing catalogue rows keyed by code. */
  catalogue: Map<string, { id: string; name: string; credits: number }>;
  /** Existing attempt-1 grade keys `${studentId}|${code}` for remedial checks. */
  existingBase?: Set<string>;
};

export type ValidationResult = {
  errors: ParseIssue[];
  warnings: ParseIssue[];
};

export function validateCompletedSemester(
  parsed: ParsedCompleted,
  ctx: ValidationContext,
): ValidationResult {
  const errors: ParseIssue[] = [...parsed.issues];
  const warnings: ParseIssue[] = [];
  if (errors.some((e) => e.sheet === "File" || e.sheet === SHEET.semester)) {
    return { errors, warnings };
  }

  const sheetCodes = new Set(parsed.subjects.map((s) => s.code));
  for (const s of parsed.subjects) {
    const known = ctx.catalogue.get(s.code);
    if (known) {
      if (Number(known.credits) !== s.credits) {
        errors.push({
          sheet: SHEET.subjects,
          row: s.row,
          message: `${s.code} is already in the catalogue with ${known.credits} credits; the sheet says ${s.credits}. Credits drive CGPA, so fix the sheet or edit the catalogue first.`,
        });
      }
      if (known.name.trim().toLowerCase() !== s.name.trim().toLowerCase()) {
        warnings.push({
          sheet: SHEET.subjects,
          row: s.row,
          message: `${s.code} keeps its catalogue name "${known.name}" (sheet says "${s.name}").`,
        });
      }
    }
  }

  const checkStudent = (sheet: string, row: number, id: string) => {
    const p = ctx.profiles.get(id);
    if (!p) {
      errors.push({ sheet, row, message: `Student ${id} does not exist. Add the student first.` });
      return null;
    }
    if (p.batch.toUpperCase() !== parsed.meta.batch) {
      errors.push({
        sheet,
        row,
        message: `Student ${id} is in batch ${p.batch}, not ${parsed.meta.batch}. A semester workbook covers one batch.`,
      });
      return null;
    }
    return p;
  };

  const branchOfSubject = new Map<string, Set<string>>();
  for (const s of parsed.subjects) {
    if (!branchOfSubject.has(s.code)) branchOfSubject.set(s.code, new Set());
    branchOfSubject.get(s.code)!.add(s.branch);
  }
  const warnBranch = (sheet: string, row: number, id: string, code: string, branch: string) => {
    const allowed = branchOfSubject.get(code);
    if (!allowed || allowed.has("ALL") || allowed.has("BS&H")) return;
    const b = normalizeBranch(branch);
    if (b && !allowed.has(b)) {
      warnings.push({ sheet, row, message: `${code} is listed for ${[...allowed].join("/")} but ${id} is in ${b}.` });
    }
  };

  for (const r of parsed.results) {
    if (!sheetCodes.has(r.code)) {
      errors.push({ sheet: SHEET.results, row: r.row, message: `Subject ${r.code} is not in the Subjects sheet.` });
      continue;
    }
    const p = checkStudent(SHEET.results, r.row, r.studentId);
    if (p) warnBranch(SHEET.results, r.row, r.studentId, r.code, p.branch);
  }
  for (const r of parsed.attendance) {
    if (!sheetCodes.has(r.code)) {
      errors.push({ sheet: SHEET.attendance, row: r.row, message: `Subject ${r.code} is not in the Subjects sheet.` });
      continue;
    }
    checkStudent(SHEET.attendance, r.row, r.studentId);
  }

  const baseKeys = new Set(parsed.results.map((r) => `${r.studentId}|${r.code}`));
  for (const r of parsed.remedials) {
    if (!sheetCodes.has(r.code)) {
      errors.push({ sheet: SHEET.remedials, row: r.row, message: `Subject ${r.code} is not in the Subjects sheet.` });
      continue;
    }
    checkStudent(SHEET.remedials, r.row, r.studentId);
    const key = `${r.studentId}|${r.code}`;
    if (!baseKeys.has(key) && !ctx.existingBase?.has(key)) {
      errors.push({
        sheet: SHEET.remedials,
        row: r.row,
        message: `${r.studentId} has no first-attempt result for ${r.code}. Add it on the Results sheet first.`,
      });
    }
  }

  if (parsed.results.length + parsed.attendance.length + parsed.remedials.length === 0) {
    errors.push({ sheet: SHEET.results, message: "No results, attendance or remedial rows to import. Fill at least one Grade." });
  }
  return { errors, warnings };
}

export function summarize(parsed: ParsedCompleted) {
  const students = new Set<string>();
  parsed.results.forEach((r) => students.add(r.studentId));
  parsed.attendance.forEach((r) => students.add(r.studentId));
  parsed.remedials.forEach((r) => students.add(r.studentId));
  const registrations = new Set<string>();
  parsed.results.forEach((r) => registrations.add(`${r.studentId}|${r.code}`));
  parsed.attendance.forEach((r) => registrations.add(`${r.studentId}|${r.code}`));
  return {
    semesterId: parsed.semesterId,
    batch: parsed.meta.batch,
    year: parsed.meta.year,
    semester: parsed.meta.semester,
    subjects: new Set(parsed.subjects.map((s) => s.code)).size,
    allocations: parsed.subjects.length,
    students: students.size,
    registrations: registrations.size,
    grades: parsed.results.length,
    attendance: parsed.attendance.length,
    remedials: parsed.remedials.length,
    blankResultRowsSkipped: parsed.skippedBlank.results,
    blankAttendanceRowsSkipped: parsed.skippedBlank.attendance,
  };
}

/* ───────────────────────────── apply ───────────────────────────── */

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function applyCompletedSemester(parsed: ParsedCompleted) {
  const { meta, semesterId } = parsed;
  const created = { subjects: 0, registrations: 0, grades: 0, attendance: 0, remedials: 0 };
  const updated = { grades: 0, attendance: 0, remedials: 0 };

  await prisma.$transaction(
    async (tx) => {
      await tx.academicSemester.upsert({
        where: { id: semesterId },
        update: { academicYear: academicCalendar(meta), batch: meta.batch },
        create: {
          id: semesterId,
          name: semesterNameFor(meta),
          status: "REGISTRATION_CLOSED",
          academicYear: academicCalendar(meta),
          batch: meta.batch,
        },
      });

      // Catalogue + allocations
      const codes = [...new Set(parsed.subjects.map((s) => s.code))];
      const existing = await tx.subject.findMany({ where: { code: { in: codes } } });
      const idByCode = new Map(existing.map((s) => [s.code, s.id]));
      const nameByCode = new Map(existing.map((s) => [s.code, s.name]));
      for (const s of parsed.subjects) {
        if (!idByCode.has(s.code)) {
          await tx.subject.create({
            data: {
              id: s.code,
              code: s.code,
              name: s.name,
              credits: s.credits,
              department: s.branch,
              semester: `${meta.year}-${meta.semester}`,
            },
          });
          idByCode.set(s.code, s.code);
          nameByCode.set(s.code, s.name);
          created.subjects += 1;
        }
        const branch = allocationBranch(s.branch);
        await tx.branchAllocation.upsert({
          where: {
            branch_subjectId_semesterId: {
              branch,
              subjectId: idByCode.get(s.code)!,
              semesterId: semesterId,
            },
          },
          update: { subjectType: s.type, batch: meta.batch, academicYear: meta.year },
          create: {
            branch,
            subjectId: idByCode.get(s.code)!,
            semesterId,
            academicYear: meta.year,
            batch: meta.batch,
            subjectType: s.type,
            status: "APPROVED",
            isApproved: true,
            isMandatory: s.type === "CORE",
          },
        });
      }

      const pairs = new Map<string, { studentId: string; code: string }>();
      for (const r of [...parsed.results, ...parsed.attendance]) {
        pairs.set(`${r.studentId}|${r.code}`, { studentId: r.studentId, code: r.code });
      }
      const subjectId = (code: string) => idByCode.get(code)!;
      const snapshot = (code: string) =>
        buildSubjectSnapshot({ code, catalogName: nameByCode.get(code) || code });

      // Registrations (derived, so students never register again)
      const students = [...new Set([...pairs.values()].map((p) => p.studentId))];
      const haveReg = new Set(
        (
          await tx.registration.findMany({
            where: { semesterId, studentId: { in: students } },
            select: { studentId: true, subjectId: true },
          })
        ).map((r) => `${r.studentId}|${r.subjectId}`),
      );
      const regRows = [...pairs.values()]
        .filter((p) => !haveReg.has(`${p.studentId}|${subjectId(p.code)}`))
        .map((p) => ({
          studentId: p.studentId,
          subjectId: subjectId(p.code),
          semesterId,
          batch: meta.batch,
          status: "REGISTERED",
          submittedAt: new Date(),
        }));
      for (const part of chunk(regRows, 2000)) {
        await tx.registration.createMany({ data: part, skipDuplicates: true });
      }
      created.registrations = regRows.length;

      // Grades (attempt 1)
      const gradeKeys = new Map(
        (
          await tx.grade.findMany({
            where: { semesterId, attemptNumber: 1, studentId: { in: students } },
            select: { id: true, studentId: true, subjectId: true, grade: true },
          })
        ).map((g) => [`${g.studentId}|${g.subjectId}`, g]),
      );
      const newGrades: Array<Record<string, unknown>> = [];
      for (const r of parsed.results) {
        const sid = subjectId(r.code);
        const snap = snapshot(r.code);
        const prev = gradeKeys.get(`${r.studentId}|${sid}`);
        if (prev) {
          if (prev.grade !== r.grade) {
            await tx.grade.update({
              where: { id: prev.id },
              data: { grade: r.grade, batch: meta.batch, subjectCode: snap.subjectCode, subjectName: snap.subjectName },
            });
            updated.grades += 1;
          }
        } else {
          newGrades.push({
            studentId: r.studentId,
            subjectId: sid,
            semesterId,
            attemptNumber: 1,
            grade: r.grade,
            batch: meta.batch,
            isRemedial: false,
            subjectCode: snap.subjectCode,
            subjectName: snap.subjectName,
          });
        }
      }
      for (const part of chunk(newGrades, 2000)) {
        await tx.grade.createMany({ data: part as never, skipDuplicates: true });
      }
      created.grades = newGrades.length;

      // Remedial attempts (history kept: attempt 1 stays)
      for (const r of parsed.remedials) {
        const sid = subjectId(r.code);
        const snap = snapshot(r.code);
        const where = {
          studentId_subjectId_semesterId_attemptNumber: {
            studentId: r.studentId,
            subjectId: sid,
            semesterId,
            attemptNumber: r.attempt,
          },
        };
        const had = await tx.grade.findUnique({ where });
        await tx.grade.upsert({
          where,
          update: { grade: r.grade, passDate: r.passDate, isRemedial: true, batch: meta.batch },
          create: {
            studentId: r.studentId,
            subjectId: sid,
            semesterId,
            attemptNumber: r.attempt,
            grade: r.grade,
            passDate: r.passDate,
            isRemedial: true,
            batch: meta.batch,
            subjectCode: snap.subjectCode,
            subjectName: snap.subjectName,
          },
        });
        if (had) updated.remedials += 1;
        else created.remedials += 1;
      }

      // Attendance
      const attKeys = new Map(
        (
          await tx.attendance.findMany({
            where: { semesterId, studentId: { in: students } },
            select: { id: true, studentId: true, subjectId: true, totalClasses: true, attendedClasses: true },
          })
        ).map((a) => [`${a.studentId}|${a.subjectId}`, a]),
      );
      const newAtt: Array<Record<string, unknown>> = [];
      for (const r of parsed.attendance) {
        const sid = subjectId(r.code);
        const snap = snapshot(r.code);
        const prev = attKeys.get(`${r.studentId}|${sid}`);
        if (prev) {
          if (prev.totalClasses !== r.total || prev.attendedClasses !== r.attended) {
            await tx.attendance.update({
              where: { id: prev.id },
              data: { totalClasses: r.total, attendedClasses: r.attended, batch: meta.batch },
            });
            updated.attendance += 1;
          }
        } else {
          newAtt.push({
            studentId: r.studentId,
            subjectId: sid,
            semesterId,
            totalClasses: r.total,
            attendedClasses: r.attended,
            batch: meta.batch,
            subjectCode: snap.subjectCode,
            subjectName: snap.subjectName,
          });
        }
      }
      for (const part of chunk(newAtt, 2000)) {
        await tx.attendance.createMany({ data: part as never, skipDuplicates: true });
      }
      created.attendance = newAtt.length;
    },
    { timeout: 180_000, maxWait: 20_000 },
  );

  return { semesterId, created, updated };
}
