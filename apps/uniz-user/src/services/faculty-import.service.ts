/**
 * Faculty and staff workbook.
 *
 * One strict Excel template creates staff accounts (profile + login) and
 * updates the details of existing ones. It is the only accepted format: the
 * marker, version, sheets and exact headers must match, otherwise the file is
 * rejected before any row is read.
 */
import * as ExcelJS from "exceljs";

export const FACULTY_TEMPLATE_ID = "UNIZ-FACULTY-IMPORT";
export const FACULTY_TEMPLATE_VERSION = "1";

export const FACULTY_SHEET = {
  instructions: "Instructions",
  meta: "Template",
  faculty: "Faculty",
} as const;

export const FACULTY_HEADERS = [
  "Username",
  "Name",
  "Email",
  "Department",
  "Designation",
  "Role",
  "Contact",
] as const;

export const FACULTY_ROLES = [
  "teacher",
  "faculty",
  "hod",
  "dean",
  "director",
  "coe",
  "ao",
  "swo",
  "dsw",
  "librarian",
  "results_editor",
] as const;

export const FACULTY_DEPARTMENTS = [
  "CSE",
  "ECE",
  "EEE",
  "CIVIL",
  "MECH",
  "AIML",
  "BS&H",
  "ALL",
] as const;

const USERNAME = /^[a-z][a-z0-9._-]{2,39}$/;
const STUDENT_LIKE = /^[a-z]\d{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type FacultyIssue = { sheet: string; row?: number; message: string };

export type FacultyRow = {
  row: number;
  username: string;
  name: string;
  email: string;
  department: string;
  designation: string;
  role: string;
  contact: string;
};

export type ExistingFaculty = {
  username: string;
  email: string;
  role: string;
};

export type FacultyValidationContext = {
  /** Existing staff profiles keyed by lower-case username. */
  existing: Map<string, ExistingFaculty>;
  /** Existing profile emails keyed by lower-case email -> username. */
  emails: Map<string, string>;
  /** Usernames that belong to students (lower-case). */
  studentUsernames: Set<string>;
};

function cellText(cell: ExcelJS.Cell | undefined): string {
  if (!cell) return "";
  const v = cell.value as unknown;
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: Array<{ text: string }>; hyperlink?: string };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("").trim();
    if (typeof o.text === "string") return o.text.trim();
    if (o.result !== undefined && o.result !== null) return String(o.result).trim();
    return "";
  }
  return String(v).trim();
}

function rowTexts(row: ExcelJS.Row, width: number): string[] {
  const out: string[] = [];
  for (let c = 1; c <= width; c++) out.push(cellText(row.getCell(c)));
  return out;
}

/* ───────────────────────── template ───────────────────────── */

export type FacultyTemplateRow = Partial<Record<(typeof FACULTY_HEADERS)[number], string>>;

export async function buildFacultyWorkbook(
  existing: FacultyTemplateRow[],
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();

  const info = wb.addWorksheet(FACULTY_SHEET.instructions);
  [
    "Faculty and staff workbook",
    "",
    "One row per person. New usernames get a profile and a login. Existing usernames get their name, department, designation and contact updated.",
    "",
    "1. Do not rename sheets or header cells, and do not add, remove or reorder columns. Files that differ from this template are rejected.",
    "2. Username: lowercase letters, digits, dot, dash or underscore, starting with a letter (for example hod_cse or ramesh.kumar). Student IDs cannot be used.",
    "3. Email: a mailbox the person can open. The first-login code is sent there. Required for new accounts.",
    "4. Department: CSE, ECE, EEE, CIVIL, MECH, AIML, BS&H or ALL. A hod needs a real department, not ALL.",
    "5. Role: " + FACULTY_ROLES.join(", ") + ". The webadmin role cannot be assigned here.",
    "6. Contact (optional): 10 to 15 digits.",
    "7. The starting password is the username followed by @rguktong. Everyone must change it at first login.",
    "8. To change an existing person's role or email, use the Roles screen. Rows that try to are reported.",
    "9. Upload with Check file first. Fix every listed row, then upload again to apply.",
  ].forEach((line) => info.addRow([line]));
  info.getColumn(1).width = 140;
  info.getRow(1).font = { bold: true, size: 14 };

  const meta = wb.addWorksheet(FACULTY_SHEET.meta);
  meta.addRow(["Field", "Value"]);
  meta.addRow(["Template", FACULTY_TEMPLATE_ID]);
  meta.addRow(["Version", FACULTY_TEMPLATE_VERSION]);
  meta.getRow(1).font = { bold: true };
  meta.columns = [{ width: 18 }, { width: 28 }];

  const sheet = wb.addWorksheet(FACULTY_SHEET.faculty);
  sheet.addRow([...FACULTY_HEADERS]);
  const head = sheet.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1B3A" } };
  for (const r of existing) {
    sheet.addRow(FACULTY_HEADERS.map((h) => r[h] ?? ""));
  }
  sheet.columns = [
    { width: 22 },
    { width: 30 },
    { width: 34 },
    { width: 14 },
    { width: 26 },
    { width: 18 },
    { width: 16 },
  ];
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const rules = sheet as unknown as {
    dataValidations: {
      add: (range: string, v: { type: "list"; allowBlank: boolean; formulae: string[] }) => void;
    };
  };
  rules.dataValidations.add("D2:D1000", {
    type: "list",
    allowBlank: true,
    formulae: [`"${FACULTY_DEPARTMENTS.join(",")}"`],
  });
  rules.dataValidations.add("F2:F1000", {
    type: "list",
    allowBlank: true,
    formulae: [`"${FACULTY_ROLES.join(",")}"`],
  });
  return wb;
}

/* ───────────────────────── parse ───────────────────────── */

export type ParsedFaculty = {
  rows: FacultyRow[];
  issues: FacultyIssue[];
};

export async function parseFacultyWorkbook(buffer: Buffer): Promise<ParsedFaculty> {
  const issues: FacultyIssue[] = [];
  const out: ParsedFaculty = { rows: [], issues };

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    issues.push({ sheet: "File", message: "This is not a readable .xlsx workbook. Download the template and fill it in Excel." });
    return out;
  }

  const names = wb.worksheets.map((w) => w.name);
  const required: string[] = [FACULTY_SHEET.meta, FACULTY_SHEET.faculty];
  const missing = required.filter((n) => !names.includes(n));
  if (missing.length) {
    issues.push({ sheet: "File", message: `Not the UniZ faculty template: missing sheet(s) ${missing.join(", ")}. Download the template from the portal.` });
    return out;
  }
  const extra = names.filter((n) => n !== FACULTY_SHEET.instructions && !required.includes(n));
  if (extra.length) {
    issues.push({ sheet: "File", message: `Unexpected sheet(s): ${extra.join(", ")}. Remove them or download a fresh template.` });
  }

  const kv = new Map<string, string>();
  wb.getWorksheet(FACULTY_SHEET.meta)!.eachRow((row, n) => {
    if (n === 1) return;
    const k = cellText(row.getCell(1));
    if (k) kv.set(k, cellText(row.getCell(2)));
  });
  if (kv.get("Template") !== FACULTY_TEMPLATE_ID || kv.get("Version") !== FACULTY_TEMPLATE_VERSION) {
    issues.push({ sheet: FACULTY_SHEET.meta, message: `Not a UniZ faculty template (version ${FACULTY_TEMPLATE_VERSION}). Download the current template.` });
    return out;
  }

  const sheet = wb.getWorksheet(FACULTY_SHEET.faculty)!;
  const first = sheet.getRow(1);
  const actual = rowTexts(first, Math.max(FACULTY_HEADERS.length, sheet.columnCount));
  while (actual.length && actual[actual.length - 1] === "") actual.pop();
  const same =
    actual.length === FACULTY_HEADERS.length && FACULTY_HEADERS.every((h, i) => actual[i] === h);
  if (!same) {
    issues.push({
      sheet: FACULTY_SHEET.faculty,
      row: 1,
      message: `Header row must be exactly: ${FACULTY_HEADERS.join(" | ")}. Found: ${actual.join(" | ") || "(empty)"}. Download a fresh template.`,
    });
    return out;
  }

  const seenUser = new Map<string, number>();
  const seenEmail = new Map<string, number>();
  sheet.eachRow((row, n) => {
    if (n === 1) return;
    const v = rowTexts(row, FACULTY_HEADERS.length);
    if (v.every((x) => x === "")) return;
    const username = v[0].toLowerCase();
    const email = v[2].toLowerCase();
    const department = v[3].toUpperCase();
    const role = v[5].toLowerCase();
    const contact = v[6].replace(/[\s-]/g, "");

    const problems: string[] = [];
    if (!USERNAME.test(username)) problems.push(`Username "${v[0]}" must start with a letter and use only lowercase letters, digits, dot, dash or underscore (3-40 characters).`);
    else if (STUDENT_LIKE.test(username)) problems.push(`Username "${v[0]}" looks like a student ID and cannot be used for staff.`);
    if (v[1].length < 2 || v[1].length > 100) problems.push("Name must be 2 to 100 characters.");
    if (email && !EMAIL.test(email)) problems.push(`Email "${v[2]}" is not a valid email address.`);
    if (!(FACULTY_DEPARTMENTS as readonly string[]).includes(department)) problems.push(`Department "${v[3]}" must be one of ${FACULTY_DEPARTMENTS.join(", ")}.`);
    if (!(FACULTY_ROLES as readonly string[]).includes(role)) problems.push(`Role "${v[5]}" must be one of ${FACULTY_ROLES.join(", ")}.`);
    if (role === "hod" && department === "ALL") problems.push("A hod needs a real department, not ALL.");
    if (v[4].length > 100) problems.push("Designation must be 100 characters or fewer.");
    if (contact && !/^\d{10,15}$/.test(contact)) problems.push(`Contact "${v[6]}" must be 10 to 15 digits.`);

    if (USERNAME.test(username)) {
      if (seenUser.has(username)) problems.push(`Duplicate username (also on row ${seenUser.get(username)}).`);
      else seenUser.set(username, n);
    }
    if (email) {
      if (seenEmail.has(email)) problems.push(`Duplicate email (also on row ${seenEmail.get(email)}).`);
      else seenEmail.set(email, n);
    }

    problems.forEach((message) => issues.push({ sheet: FACULTY_SHEET.faculty, row: n, message }));
    out.rows.push({ row: n, username, name: v[1], email, department, designation: v[4], role, contact });
  });

  if (out.rows.length === 0) {
    issues.push({ sheet: FACULTY_SHEET.faculty, message: "No rows to import. Add at least one person." });
  }
  return out;
}

/* ───────────────────────── validate ───────────────────────── */

export type FacultyPlan = {
  create: FacultyRow[];
  update: FacultyRow[];
  unchanged: number;
};

export function validateFaculty(
  parsed: ParsedFaculty,
  ctx: FacultyValidationContext,
): { errors: FacultyIssue[]; warnings: FacultyIssue[]; plan: FacultyPlan } {
  const errors: FacultyIssue[] = [...parsed.issues];
  const warnings: FacultyIssue[] = [];
  const plan: FacultyPlan = { create: [], update: [], unchanged: 0 };
  if (errors.some((e) => e.sheet === "File" || e.sheet === FACULTY_SHEET.meta)) {
    return { errors, warnings, plan };
  }
  const flagged = new Set(errors.filter((e) => e.row).map((e) => e.row));

  for (const r of parsed.rows) {
    if (flagged.has(r.row)) continue;
    const add = (message: string) => errors.push({ sheet: FACULTY_SHEET.faculty, row: r.row, message });

    if (ctx.studentUsernames.has(r.username)) {
      add(`Username "${r.username}" is a student account and cannot be used for staff.`);
      continue;
    }
    if (r.username === "webadmin" || r.role === "webadmin") {
      add("The webadmin account cannot be created or changed here.");
      continue;
    }

    const existing = ctx.existing.get(r.username);
    if (existing) {
      if (r.role !== existing.role.toLowerCase()) {
        add(`"${r.username}" already exists with role ${existing.role}. Change roles on the Roles screen, not here.`);
        continue;
      }
      if (r.email && r.email !== existing.email.toLowerCase()) {
        add(`"${r.username}" already exists with email ${existing.email}. Email changes are made on the Roles screen.`);
        continue;
      }
      plan.update.push(r);
      continue;
    }

    if (!r.email) {
      add("Email is required for a new account. The first-login code is sent there.");
      continue;
    }
    const owner = ctx.emails.get(r.email);
    if (owner && owner !== r.username) {
      add(`Email ${r.email} already belongs to "${owner}".`);
      continue;
    }
    if (r.email.endsWith("@rguktong.ac.in") && r.email !== `${r.username}@rguktong.ac.in`) {
      warnings.push({
        sheet: FACULTY_SHEET.faculty,
        row: r.row,
        message: `${r.email} is a college mailbox that does not match the username. Make sure that mailbox exists.`,
      });
    }
    plan.create.push(r);
  }
  return { errors, warnings, plan };
}

export function planSummary(plan: FacultyPlan) {
  return {
    create: plan.create.length,
    update: plan.update.length,
    total: plan.create.length + plan.update.length,
  };
}
