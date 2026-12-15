import * as crypto from "crypto";
import * as ExcelJS from "exceljs";
import prisma from "../utils/prisma.util";
import {
  canonicalSubjectSemester,
  deriveSemesterSuffix,
} from "../utils/semester-subject.util";
import { validateRegistrationSubjectIds } from "./registration-validation.service";

export type SubjectImportRow = {
  branch: string;
  academicYear: string;
  batch: string;
  officialCode: string;
  subjectName: string;
  subjectType: string;
  mode: string;
  credits: number;
  delivery: string;
  electiveGroupCode?: string;
  electiveGroupName?: string;
  electiveLimit?: number;
};

export type RegistrationImportRow = {
  studentId: string;
  email: string;
  name: string;
  phone: string;
  branch: string;
  academicYear: string;
  batch: string;
  submittedAt: Date;
  subjects: Array<{
    raw: string;
    code: string;
    name: string;
    type: string;
  }>;
};

export type RegistrationImportMode = "skip" | "replace";

type ImportError = {
  row?: number;
  studentId?: string;
  message: string;
};

export type RegistrationImportResult = {
  dryRun: boolean;
  mode: RegistrationImportMode;
  semesterId: string;
  parsedRows: number;
  importedStudents: number;
  skippedStudents: number;
  registrationsCreated: number;
  errors: ImportError[];
};

const BRANCH_ALIASES: Record<string, string> = {
  "AI/ML": "AIML",
  AI_ML: "AIML",
  "ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING": "AIML",
  "COMPUTER SCIENCE AND ENGINEERING": "CSE",
  "CIVIL ENGINEERING": "CE",
  "ELECTRONICS AND COMMUNICATION ENGINEERING": "ECE",
  "ELECTRICAL AND ELECTRONICS ENGINEERING": "EEE",
  "ELECTRICAL AND ELECTRONICS ENGINEERING.": "EEE",
  "MECHANICAL ENGINEERING": "ME",
};

const FORM_LAYOUT: Record<
  string,
  { id: number; email: number; name: number; phone: number; subjects: number[] }
> = {
  // ExcelJS rows are 1-based. Google Forms stores E2/E3/E4 in separate sections.
  E2: { id: 5, email: 6, name: 7, phone: 8, subjects: [9] },
  E3: { id: 11, email: 12, name: 13, phone: 14, subjects: [15] },
  E4: { id: 17, email: 18, name: 19, phone: 20, subjects: [21, 22, 23, 24] },
};

function norm(value: unknown): string {
  return String(value ?? "").trim();
}

function normUpper(value: unknown): string {
  return norm(value).replace(/\s+/g, "").toUpperCase();
}

function normalizeLoose(value: unknown): string {
  return norm(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Strip form/catalog noise so "Foo (NPTEL)-Elective -2" aligns with "Foo". */
function normalizeSubjectName(value: unknown): string {
  let text = normalizeLoose(value);
  text = text
    .replace(/\bNPTEL\b/g, " ")
    .replace(/\bOPEN ELECTIVE\b/g, " ")
    .replace(/\bELECTIVE\b/g, " ")
    .replace(/\bCORE\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text;
}

function looksLikeSubjectSelection(raw: string): boolean {
  const value = norm(raw);
  if (!value) return false;
  if (!/^[A-Za-z0-9]/.test(value)) return false;
  if (!/-/.test(value)) return false;
  const upper = value.toUpperCase().replace(/\s+/g, "");
  if (upper.includes("IHEREBYSUBMIT") || upper.includes("IAFFIRMTHAT"))
    return false;
  if (/^SEMESTER\s*-?\s*I\b/i.test(value)) return false;
  return true;
}

function canonicalBranch(value: unknown): string {
  const raw = norm(value).toUpperCase().replace(/\s+/g, " ");
  return BRANCH_ALIASES[raw] || raw.replace(/[^A-Z0-9]/g, "");
}

function yearBand(value: unknown): "E2" | "E3" | "E4" | "" {
  const raw = norm(value).toUpperCase();
  if (raw.includes("E2")) return "E2";
  if (raw.includes("E3")) return "E3";
  if (raw.includes("E4")) return "E4";
  return "";
}

function batchFromYear(value: unknown): string {
  const raw = norm(value).toUpperCase();
  const match =
    raw.match(/\((O\d{2})\s+BATCH\)/i) || raw.match(/\b(O\d{2})\b/i);
  return match ? match[1].toUpperCase() : "";
}

function normalizeStudentId(value: unknown): string {
  return norm(value).replace(/\s+/g, "").toUpperCase();
}

/** Accept only campus IDs like O210008 / S220011. */
export function isValidCampusStudentId(value: unknown): boolean {
  return /^[OS]\d{6}$/.test(normalizeStudentId(value));
}

/**
 * Recover a campus ID from messy form input:
 * emails (o210008@...), leading-zero typos (0210008), N/I/RO prefixes, etc.
 */
export function coerceCampusStudentId(value: unknown): string {
  const raw = normalizeStudentId(value);
  if (!raw) return "";
  if (isValidCampusStudentId(raw)) return raw;

  const emailLike = raw.match(/^([OS]\d{6})(?:@|$)/);
  if (emailLike) return emailLike[1];

  const embedded = raw.match(/([OS]\d{6})/);
  if (embedded) return embedded[1];

  const leadingZero = raw.match(/^0(\d{6})$/);
  if (leadingZero) return `O${leadingZero[1]}`;

  const sixDigits = raw.match(/^(\d{6})$/);
  if (sixDigits) return `O${sixDigits[1]}`;

  const niTypo = raw.match(/^[NI](\d{6})$/);
  if (niTypo) return `O${niTypo[1]}`;

  const roTypo = raw.match(/^RO(\d{6})$/);
  if (roTypo) return `O${roTypo[1]}`;

  const owTypo = raw.match(/^OW(\d{5})$/);
  if (owTypo) return `O2${owTypo[1]}`;

  return "";
}

function studentIdFromEmail(value: unknown): string {
  return coerceCampusStudentId(value);
}

function excelDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === "number") {
    // Excel serial date epoch: 1899-12-30.
    return new Date(Math.round((value - 25569) * 86400 * 1000));
  }
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 20000) {
    return new Date(Math.round((asNumber - 25569) * 86400 * 1000));
  }
  const parsed = new Date(norm(value));
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function hash8(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 8);
}

function slug(value: unknown): string {
  return norm(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function internalSubjectCode(row: {
  semesterId: string;
  branch: string;
  academicYear: string;
  batch: string;
  officialCode: string;
  subjectName: string;
}): string {
  const base = [
    "SEMREG",
    row.semesterId,
    row.branch,
    row.academicYear,
    row.batch,
    slug(row.officialCode),
    hash8(`${row.officialCode}|${row.subjectName}`),
  ].join("-");
  return base.slice(0, 180).toUpperCase();
}

function inferSubjectType(value: unknown): {
  subjectType: string;
  isMandatory: boolean;
  electiveGroupCode: string;
  electiveGroupName: string;
  electiveLimit: number;
} {
  const raw = norm(value);
  const upper = raw.toUpperCase();
  if (!upper || upper.includes("CORE")) {
    return {
      subjectType: "CORE",
      isMandatory: true,
      electiveGroupCode: "",
      electiveGroupName: "",
      electiveLimit: 1,
    };
  }
  const isOpen = upper.includes("OPEN");
  const commaIndex = upper.indexOf(",");
  const leftDigit =
    commaIndex > 0 ? upper.slice(0, commaIndex).trimEnd().slice(-1) : "";
  let rightIndex = commaIndex + 1;
  while (
    commaIndex >= 0 &&
    rightIndex < upper.length &&
    /\s/.test(upper[rightIndex])
  ) {
    rightIndex++;
  }
  const rightDigit = commaIndex >= 0 ? upper[rightIndex] || "" : "";
  const hasPairLimit = /^\d$/.test(leftDigit) && /^\d$/.test(rightDigit);
  const electiveIndex = upper.indexOf("ELECTIVE");
  let explicitDigits = "";
  if (electiveIndex >= 0) {
    let digitIndex = electiveIndex + "ELECTIVE".length;
    while (digitIndex < upper.length && /[\s-]/.test(upper[digitIndex])) {
      digitIndex++;
    }
    while (digitIndex < upper.length && /^\d$/.test(upper[digitIndex])) {
      explicitDigits += upper[digitIndex];
      digitIndex++;
    }
  }
  const groupCode = isOpen
    ? "OPEN_ELECTIVE"
    : hasPairLimit
      ? `ELECTIVE-${leftDigit},${rightDigit}`
      : explicitDigits
        ? `ELECTIVE-${explicitDigits}`
        : "ELECTIVE";
  return {
    subjectType: isOpen ? "OPEN_ELECTIVE" : "ELECTIVE",
    isMandatory: false,
    electiveGroupCode: groupCode,
    electiveGroupName: raw || groupCode,
    electiveLimit: hasPairLimit ? 2 : 1,
  };
}

function integerCreditOverride(credits: number): number | null {
  return Number.isInteger(credits) ? credits : null;
}

function parseBatchHeader(
  value: unknown,
): { academicYear: string; batch: string } | null {
  const raw = norm(value).toUpperCase();
  const match = raw.match(/\b(E[1-4])\s*-\s*(O\d{2})\s+BATCH\b/);
  if (match) return { academicYear: match[1], batch: match[2] };
  const year = raw.match(/\b(E[1-4])\b/)?.[1];
  const batch = raw.match(/\b(O\d{2})\b/)?.[1];
  if (year || batch) return { academicYear: year || "", batch: batch || "" };
  return null;
}

function cellText(row: ExcelJS.Row, index: number): string {
  const value = row.getCell(index).value as any;
  if (value && typeof value === "object") {
    if ("text" in value) return norm(value.text);
    if ("richText" in value) {
      return (value.richText || [])
        .map((r: any) => r.text || "")
        .join("")
        .trim();
    }
    if ("result" in value) return norm(value.result);
  }
  return norm(value);
}

function headerIndexMap(row: ExcelJS.Row): Map<string, number> {
  const map = new Map<string, number>();
  row.eachCell((cell, col) => {
    const key = norm(cell.value).toLowerCase().replace(/\s+/g, " ");
    if (key) map.set(key, col);
  });
  return map;
}

function colByHeader(
  row: ExcelJS.Row,
  headers: Map<string, number>,
  aliases: string[],
): string {
  for (const alias of aliases) {
    const idx = headers.get(alias.toLowerCase());
    if (idx) return cellText(row, idx);
  }
  return "";
}

function parseFlatSubjectCatalogWorkbook(
  workbook: ExcelJS.Workbook,
): SubjectImportRow[] {
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  let headerRow = 1;
  let headers = headerIndexMap(sheet.getRow(headerRow));
  if (!headers.has("branch") && !headers.has("subject code")) {
    sheet.eachRow((row, rowNumber) => {
      const probe = headerIndexMap(row);
      if (probe.has("branch") && probe.has("subject code")) {
        headerRow = rowNumber;
        headers = probe;
      }
    });
  }

  const rows: SubjectImportRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRow) return;

    const branch = canonicalBranch(
      colByHeader(row, headers, ["branch", "department"]),
    );
    const academicYear = colByHeader(row, headers, [
      "academic year",
      "year",
    ]).toUpperCase();
    const batch = colByHeader(row, headers, ["batch"]).toUpperCase();
    const officialCode = normUpper(
      colByHeader(row, headers, ["subject code", "official code", "code"]),
    );
    const subjectName = colByHeader(row, headers, ["subject name", "name"]);
    const typeRaw = colByHeader(row, headers, ["type", "subject type"]);
    const mode = colByHeader(row, headers, ["theory/lab/project", "mode"]);
    const credits = Number(colByHeader(row, headers, ["credits"]) || 0);
    const delivery = colByHeader(row, headers, [
      "regular/nptel/elective",
      "delivery",
    ]);
    const electiveGroupCode = colByHeader(row, headers, [
      "elective group",
      "elective group code",
    ]);
    const electiveLimitRaw = colByHeader(row, headers, ["elective limit"]);
    const electiveLimit = Number(electiveLimitRaw || 0);

    if (!branch || !academicYear || !officialCode || !subjectName) return;

    const inferred = inferSubjectType(typeRaw || delivery);
    rows.push({
      branch,
      academicYear,
      batch,
      officialCode,
      subjectName,
      subjectType: inferred.subjectType,
      mode,
      credits: Number.isFinite(credits) ? credits : 0,
      delivery,
      electiveGroupCode: electiveGroupCode || inferred.electiveGroupCode,
      electiveGroupName:
        colByHeader(row, headers, ["elective group name"]) ||
        inferred.electiveGroupName,
      electiveLimit: electiveLimit > 0 ? electiveLimit : inferred.electiveLimit,
    });
  });

  return rows;
}

function parseCsvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  const maxInputLength = 5 * 1024 * 1024;
  if (input.length > maxInputLength) {
    throw new Error("CSV is too large. Keep the file under 5 MB.");
  }

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      record.push(field.trim());
      field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[i + 1] === "\n") i++;
      record.push(field.trim());
      if (record.some((value) => value !== "")) records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  record.push(field.trim());
  if (record.some((value) => value !== "")) records.push(record);
  return records;
}

export function parseSubjectCatalogCsv(buffer: Buffer): SubjectImportRow[] {
  const records = parseCsvRecords(buffer.toString("utf8"));
  if (!records.length) return [];
  const headers = new Map(
    records[0].map((value, index) => [
      value.toLowerCase().replace(/\s+/g, " ").trim(),
      index,
    ]),
  );
  const get = (row: string[], aliases: string[]) => {
    for (const alias of aliases) {
      const index = headers.get(alias.toLowerCase());
      if (index !== undefined) return row[index] || "";
    }
    return "";
  };

  return records.slice(1).map((values) => {
    const branch = canonicalBranch(get(values, ["branch", "department"]));
    const academicYear = get(values, ["academic year", "year"]).toUpperCase();
    const batch = get(values, ["batch"]).toUpperCase();
    const officialCode = normUpper(
      get(values, ["subject code", "official code", "code"]),
    );
    const subjectName = get(values, ["subject name", "name"]);
    const typeRaw = get(values, ["type", "subject type"]);
    const mode = get(values, ["theory/lab/project", "mode"]);
    const rawCredits = get(values, ["credits"]);
    const credits = rawCredits === "" ? Number.NaN : Number(rawCredits);
    const delivery = get(values, ["regular/nptel/elective", "delivery"]);
    const inferred = inferSubjectType(typeRaw || delivery);
    const electiveLimit = Number(get(values, ["elective limit"]));
    return {
      branch,
      academicYear,
      batch,
      officialCode,
      subjectName,
      subjectType: inferred.subjectType,
      mode,
      credits,
      delivery,
      electiveGroupCode:
        get(values, ["elective group", "elective group code"]) ||
        inferred.electiveGroupCode,
      electiveGroupName:
        get(values, ["elective group name"]) || inferred.electiveGroupName,
      electiveLimit:
        Number.isFinite(electiveLimit) && electiveLimit > 0
          ? electiveLimit
          : inferred.electiveLimit,
    };
  });
}

export async function parseSubjectCatalogWorkbook(
  buffer: Buffer,
): Promise<SubjectImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);

  const firstSheet = workbook.worksheets[0];
  if (firstSheet) {
    const probe = headerIndexMap(firstSheet.getRow(1));
    if (probe.has("branch") && probe.has("subject code")) {
      return parseFlatSubjectCatalogWorkbook(workbook).filter(
        (r) => r.branch && r.academicYear && r.officialCode,
      );
    }
  }

  const rows: SubjectImportRow[] = [];

  workbook.eachSheet((sheet) => {
    const branch = canonicalBranch(sheet.name);
    let academicYear = "";
    let batch = "";

    sheet.eachRow((row) => {
      const first = cellText(row, 1);
      const second = cellText(row, 2);
      const third = cellText(row, 3);
      const batchHeader = parseBatchHeader(first);
      if (batchHeader) {
        academicYear = batchHeader.academicYear || academicYear;
        batch = batchHeader.batch || batch;
        return;
      }
      if (/S\.?\s*No/i.test(first) || /subject code/i.test(second)) return;
      if (!second || !third) return;

      const officialCode = normUpper(second);
      const subjectName = third;
      const credits = Number(cellText(row, 6) || 0);
      const inferred = inferSubjectType(cellText(row, 4));
      rows.push({
        branch,
        academicYear,
        batch,
        officialCode,
        subjectName,
        subjectType: inferred.subjectType,
        mode: cellText(row, 5),
        credits: Number.isFinite(credits) ? credits : 0,
        delivery: cellText(row, 7),
        electiveGroupCode: inferred.electiveGroupCode,
        electiveGroupName: inferred.electiveGroupName,
        electiveLimit: inferred.electiveLimit,
      });
    });
  });

  return rows.filter((r) => r.branch && r.academicYear && r.officialCode);
}

export function buildSubjectCatalogCsvTemplate(): string {
  return "Branch,Academic Year,Batch,Subject Code,Subject Name,Type,Theory/Lab/Project,Credits,Regular/NPTEL/Elective,Elective Group,Elective Group Name,Elective Limit";
}

export function validateSubjectCatalogRows(
  rows: SubjectImportRow[],
): ImportError[] {
  const errors: ImportError[] = [];
  if (!rows.length) {
    errors.push({
      message:
        "No valid subject rows found. Download the semester template and fill Branch, Academic Year, Batch, Subject Code, and Subject Name for every row.",
    });
    return errors;
  }

  const seen = new Map<string, number>();
  rows.forEach((row, idx) => {
    const rowNo = idx + 2;
    if (!/^E[1-4]$/.test(row.academicYear)) {
      errors.push({
        row: rowNo,
        message: `Row ${rowNo}: Academic Year must be E1, E2, E3, or E4 (got "${row.academicYear}").`,
      });
    }
    if (!row.batch || !/^O\d{2}$/i.test(row.batch)) {
      errors.push({
        row: rowNo,
        message: `Row ${rowNo}: Batch must be like O23 (got "${row.batch || ""}").`,
      });
    }
    if (row.credits < 0 || !Number.isFinite(row.credits)) {
      errors.push({
        row: rowNo,
        message: `Row ${rowNo}: Credits must be 0 or greater for "${row.officialCode} - ${row.subjectName}".`,
      });
    }
    const key = `${row.branch}|${row.academicYear}|${row.batch}|${row.officialCode}|${normalizeLoose(row.subjectName)}`;
    if (seen.has(key)) {
      errors.push({
        row: rowNo,
        message: `Row ${rowNo}: Duplicate subject "${row.officialCode} - ${row.subjectName}" for ${row.branch}/${row.academicYear}/${row.batch} (also at row ${seen.get(key)}).`,
      });
    } else {
      seen.set(key, rowNo);
    }
  });

  return errors;
}

function splitSubjectSelections(value: string): string[] {
  return value
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((v) => v.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}

export function parseSubjectSelection(raw: string): {
  raw: string;
  code: string;
  name: string;
  type: string;
} | null {
  const value = norm(raw);
  if (!looksLikeSubjectSelection(value)) return null;
  const codeMatch = value.match(/^([A-Za-z0-9][A-Za-z0-9\s]*?)\s*-/);
  if (!codeMatch) return null;
  const code = normUpper(codeMatch[1]);
  if (!/^[A-Z0-9]{5,}$/.test(code)) return null;
  let rest = value.slice(codeMatch[0].length).trim();
  // Forms often append "-Elective -2" / "-Core" after the title.
  let type = "";
  const typeMatch = rest.match(
    /\s*-\s*((?:OPEN\s+)?ELECTIVE|CORE|PE|LAB)(?:\s*-\s*\d+)?\s*$/i,
  );
  if (typeMatch) {
    type = typeMatch[1].trim();
    rest = rest.slice(0, typeMatch.index).trim();
  } else {
    const trailingNum = rest.match(/\s*-\s*(\d+)\s*$/);
    if (trailingNum) {
      type = trailingNum[1];
      rest = rest.slice(0, trailingNum.index).trim();
    }
  }
  const name = rest.replace(/^-+|-+$/g, "").trim();
  if (!name || name.length < 3) return null;
  return { raw: value, code, name, type };
}

export async function parseRegistrationFormWorkbook(
  buffer: Buffer,
  fallbackBranch?: string,
): Promise<RegistrationImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  const parsed: RegistrationImportRow[] = [];

  workbook.eachSheet((sheet) => {
    let headerRowNumber = 1;
    sheet.eachRow((row, rowNumber) => {
      if (
        /timestamp/i.test(cellText(row, 1)) &&
        /email/i.test(cellText(row, 2))
      ) {
        headerRowNumber = rowNumber;
      }
    });

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= headerRowNumber) return;
      const timestamp = cellText(row, 1);
      const submitterEmail = cellText(row, 2);
      const year = cellText(row, 4);
      const band = yearBand(year);
      if (!timestamp || !submitterEmail || !band) return;
      const layout = FORM_LAYOUT[band];

      const studentId =
        coerceCampusStudentId(cellText(row, layout.id)) ||
        coerceCampusStudentId(submitterEmail) ||
        coerceCampusStudentId(cellText(row, layout.email));
      if (!studentId || !isValidCampusStudentId(studentId)) return;

      const subjects = layout.subjects.flatMap((subjectCol) =>
        splitSubjectSelections(cellText(row, subjectCol))
          .map(parseSubjectSelection)
          .filter(
            (s): s is NonNullable<ReturnType<typeof parseSubjectSelection>> =>
              Boolean(s),
          ),
      );
      const dedupedSubjects = Array.from(
        new Map(
          subjects.map((s) => [`${s.code}|${normalizeLoose(s.name)}`, s]),
        ).values(),
      );

      parsed.push({
        studentId,
        email: norm(
          cellText(row, layout.email) || submitterEmail,
        ).toLowerCase(),
        name: cellText(row, layout.name),
        phone: cellText(row, layout.phone),
        branch: canonicalBranch(fallbackBranch || cellText(row, 3)),
        academicYear: band,
        batch: batchFromYear(year),
        submittedAt: excelDate(Number(timestamp) || timestamp),
        subjects: dedupedSubjects,
      });
    });
  });

  // Latest submission wins for duplicate student IDs.
  return Array.from(
    parsed
      .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime())
      .reduce(
        (map, row) => map.set(row.studentId, row),
        new Map<string, RegistrationImportRow>(),
      )
      .values(),
  );
}

export async function upsertSemesterSubjectCatalog(opts: {
  semesterId: string;
  semesterName: string;
  rows: SubjectImportRow[];
  dryRun?: boolean;
  approve?: boolean;
}) {
  const errors: ImportError[] = [...validateSubjectCatalogRows(opts.rows)];
  const validRows = opts.rows.filter((row, idx) => {
    const missing = [
      "branch",
      "academicYear",
      "batch",
      "officialCode",
      "subjectName",
    ].filter((key) => !norm((row as any)[key]));
    if (missing.length > 0) {
      errors.push({
        row: idx + 2,
        message: `Row ${idx + 2}: Missing ${missing.join(", ")}`,
      });
      return false;
    }
    return true;
  });

  if (opts.dryRun) {
    return {
      dryRun: true,
      semesterId: opts.semesterId,
      parsedRows: opts.rows.length,
      validRows: validRows.length,
      preview: validRows
        .slice(0, 100)
        .map(
          ({
            branch,
            academicYear,
            batch,
            officialCode,
            subjectName,
            subjectType,
            credits,
          }) => ({
            branch,
            academicYear,
            batch,
            officialCode,
            subjectName,
            subjectType,
            credits,
          }),
        ),
      previewTruncated: validRows.length > 100,
      subjectsUpserted: 0,
      allocationsUpserted: 0,
      electiveGroupsUpserted: 0,
      errors,
    };
  }

  if (errors.length > 0) {
    return {
      dryRun: false,
      semesterId: opts.semesterId,
      parsedRows: opts.rows.length,
      validRows: validRows.length,
      subjectsUpserted: 0,
      allocationsUpserted: 0,
      electiveGroupsUpserted: 0,
      errors,
    };
  }

  let subjectsUpserted = 0;
  let allocationsUpserted = 0;
  let electiveGroupsUpserted = 0;

  await prisma.$transaction(async (tx) => {
    for (const row of validRows) {
      const code = internalSubjectCode({
        semesterId: opts.semesterId,
        branch: row.branch,
        academicYear: row.academicYear,
        batch: row.batch,
        officialCode: row.officialCode,
        subjectName: row.subjectName,
      });
      const subject = await tx.subject.upsert({
        where: { code },
        update: {
          name: row.subjectName,
          credits: row.credits,
          department: row.branch,
          semester: canonicalSubjectSemester(
            row.academicYear,
            opts.semesterName,
          ),
        },
        create: {
          id: code,
          code,
          name: row.subjectName,
          credits: row.credits,
          department: row.branch,
          semester: canonicalSubjectSemester(
            row.academicYear,
            opts.semesterName,
          ),
        },
      });
      subjectsUpserted++;

      const inferred = inferSubjectType(row.subjectType);
      const groupCode = row.electiveGroupCode || inferred.electiveGroupCode;
      const groupName = row.electiveGroupName || inferred.electiveGroupName;
      const groupLimit = row.electiveLimit || inferred.electiveLimit;
      if (!inferred.isMandatory && groupCode) {
        await tx.electiveGroup.upsert({
          where: {
            semesterId_branch_groupCode: {
              semesterId: opts.semesterId,
              branch: row.branch,
              groupCode,
            },
          },
          update: {
            academicYear: row.academicYear,
            groupName,
            selectionLimit: groupLimit,
          },
          create: {
            semesterId: opts.semesterId,
            branch: row.branch,
            academicYear: row.academicYear,
            groupCode,
            groupName,
            selectionLimit: groupLimit,
          },
        });
        electiveGroupsUpserted++;
      }

      await tx.branchAllocation.upsert({
        where: {
          branch_subjectId_semesterId: {
            branch: row.branch,
            subjectId: subject.id,
            semesterId: opts.semesterId,
          },
        },
        update: {
          academicYear: row.academicYear,
          batch: row.batch,
          customCode: row.officialCode,
          customName: row.subjectName,
          customCredits: integerCreditOverride(row.credits),
          subjectType: inferred.subjectType,
          isMandatory: inferred.isMandatory,
          electiveGroupId: groupCode,
          electiveGroupName: groupName,
          electiveLimit: groupLimit,
          status: opts.approve ? "APPROVED" : "DEAN_PENDING",
          isApproved: Boolean(opts.approve),
        },
        create: {
          branch: row.branch,
          academicYear: row.academicYear,
          batch: row.batch,
          subjectId: subject.id,
          semesterId: opts.semesterId,
          customCode: row.officialCode,
          customName: row.subjectName,
          customCredits: integerCreditOverride(row.credits),
          subjectType: inferred.subjectType,
          isMandatory: inferred.isMandatory,
          electiveGroupId: groupCode,
          electiveGroupName: groupName,
          electiveLimit: groupLimit,
          status: opts.approve ? "APPROVED" : "DEAN_PENDING",
          isApproved: Boolean(opts.approve),
        },
      });
      allocationsUpserted++;
    }
  });

  return {
    dryRun: false,
    semesterId: opts.semesterId,
    parsedRows: opts.rows.length,
    validRows: validRows.length,
    subjectsUpserted,
    allocationsUpserted,
    electiveGroupsUpserted,
    errors,
  };
}

function subjectMatchKey(code: string, name: string): string {
  return `${normUpper(code)}|${normalizeSubjectName(name)}`;
}

function resolveAllocationMatch<
  T extends {
    customCode: string | null;
    customName: string | null;
    subject: { code: string; name: string };
  },
>(
  selected: { code: string; name: string },
  allocationByKey: Map<string, T>,
  allocationsByCode: Map<string, T[]>,
): T | undefined {
  const exact = allocationByKey.get(
    subjectMatchKey(selected.code, selected.name),
  );
  if (exact) return exact;

  const code = normUpper(selected.code);
  const wanted = normalizeSubjectName(selected.name);
  if (!wanted) return undefined;

  const candidates = allocationsByCode.get(code) || [];
  const exactName = candidates.filter(
    (alloc) =>
      normalizeSubjectName(alloc.customName || alloc.subject.name) === wanted,
  );
  if (exactName.length === 1) return exactName[0];

  // Tolerate catalog typos / truncated form titles under shared XX codes.
  const fuzzy = candidates.filter((alloc) => {
    const have = normalizeSubjectName(alloc.customName || alloc.subject.name);
    if (!have) return false;
    return have.includes(wanted) || wanted.includes(have);
  });
  if (fuzzy.length === 1) return fuzzy[0];
  return undefined;
}

export async function importRegistrationRows(opts: {
  semesterId: string;
  rows: RegistrationImportRow[];
  mode?: RegistrationImportMode;
  dryRun?: boolean;
  skipValidation?: boolean;
  strict?: boolean;
}): Promise<RegistrationImportResult> {
  const mode = opts.mode || "replace";
  const strict = opts.strict !== false;
  const errors: ImportError[] = [];
  if (!opts.rows.length) {
    errors.push({
      message:
        "No registration responses parsed. Export the Google Form responses as Excel and ensure Timestamp, Email, Year, and subject columns are present.",
    });
    return {
      dryRun: Boolean(opts.dryRun),
      mode,
      semesterId: opts.semesterId,
      parsedRows: 0,
      importedStudents: 0,
      skippedStudents: 0,
      registrationsCreated: 0,
      errors,
    };
  }

  const allocations = await prisma.branchAllocation.findMany({
    where: { semesterId: opts.semesterId, isApproved: true },
    include: { subject: true },
  });
  if (!allocations.length) {
    errors.push({
      message:
        "No approved subject allocations exist for this semester. Upload and approve the subject catalog before importing registrations.",
    });
    return {
      dryRun: Boolean(opts.dryRun),
      mode,
      semesterId: opts.semesterId,
      parsedRows: opts.rows.length,
      importedStudents: 0,
      skippedStudents: 0,
      registrationsCreated: 0,
      errors,
    };
  }

  type PreparedRow = {
    row: RegistrationImportRow;
    uniqueSubjectIds: string[];
  };
  const prepared: PreparedRow[] = [];
  let skippedStudents = 0;

  for (const row of opts.rows) {
    const rowAllocations = allocations.filter(
      (a) =>
        a.branch.toUpperCase() === row.branch.toUpperCase() &&
        (!row.academicYear ||
          !a.academicYear ||
          a.academicYear.toUpperCase() === row.academicYear.toUpperCase()),
    );
    const allocationByKeyRow = new Map<string, (typeof allocations)[number]>();
    const allocationsByCodeRow = new Map<
      string,
      Array<(typeof allocations)[number]>
    >();
    for (const alloc of rowAllocations) {
      const code = normUpper(alloc.customCode || alloc.subject.code);
      allocationByKeyRow.set(
        subjectMatchKey(code, alloc.customName || alloc.subject.name),
        alloc,
      );
      const list = allocationsByCodeRow.get(code) || [];
      list.push(alloc);
      allocationsByCodeRow.set(code, list);
    }

    const subjectIds: string[] = [];
    for (const selected of row.subjects) {
      const match = resolveAllocationMatch(
        selected,
        allocationByKeyRow,
        allocationsByCodeRow,
      );
      if (!match) {
        errors.push({
          studentId: row.studentId,
          message: `No approved allocation matched ${selected.code} - ${selected.name}`,
        });
        continue;
      }
      subjectIds.push(match.subjectId);
    }

    const uniqueSubjectIds = [...new Set(subjectIds)];
    if (uniqueSubjectIds.length === 0) {
      errors.push({
        studentId: row.studentId,
        message: "No subjects resolved",
      });
      continue;
    }

    if (!opts.skipValidation) {
      const validation = validateRegistrationSubjectIds(
        uniqueSubjectIds,
        rowAllocations,
      );
      if (!validation.ok) {
        errors.push({
          studentId: row.studentId,
          message: `Student ${row.studentId}: ${validation.error}`,
        });
        continue;
      }
    }

    if (mode === "skip") {
      const existingCount = await prisma.registration.count({
        where: {
          studentId: { equals: row.studentId, mode: "insensitive" },
          semesterId: opts.semesterId,
          status: "REGISTERED",
        },
      });
      if (existingCount > 0) {
        skippedStudents++;
        continue;
      }
    }

    prepared.push({ row, uniqueSubjectIds });
  }

  if (strict && errors.length > 0) {
    return {
      dryRun: Boolean(opts.dryRun),
      mode,
      semesterId: opts.semesterId,
      parsedRows: opts.rows.length,
      importedStudents: 0,
      skippedStudents,
      registrationsCreated: 0,
      errors,
    };
  }

  let importedStudents = 0;
  let registrationsCreated = 0;

  for (const item of prepared) {
    const { row, uniqueSubjectIds } = item;

    if (opts.dryRun) {
      importedStudents++;
      registrationsCreated += uniqueSubjectIds.length;
      continue;
    }

    await prisma.$transaction(async (tx) => {
      if (mode === "replace") {
        await tx.registration.deleteMany({
          where: {
            studentId: { equals: row.studentId, mode: "insensitive" },
            semesterId: opts.semesterId,
          },
        });
      }

      await tx.registration.createMany({
        data: uniqueSubjectIds.map((subjectId) => ({
          studentId: row.studentId,
          subjectId,
          semesterId: opts.semesterId,
          status: "REGISTERED",
          batch: row.batch,
          submittedAt: row.submittedAt,
        })),
        skipDuplicates: true,
      });
    });
    importedStudents++;
    registrationsCreated += uniqueSubjectIds.length;
  }

  return {
    dryRun: Boolean(opts.dryRun),
    mode,
    semesterId: opts.semesterId,
    parsedRows: opts.rows.length,
    importedStudents,
    skippedStudents,
    registrationsCreated,
    errors,
  };
}

export async function buildSubjectTemplateWorkbook(opts?: {
  semesterId?: string;
  branch?: string;
  academicYear?: string;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();

  const instructions = workbook.addWorksheet("Instructions");
  instructions.addRow(["Semester Registration Subject Template"]);
  instructions.addRow([
    "1. Fill one row per subject allocation (core, lab, and each elective option).",
  ]);
  instructions.addRow([
    "2. Electives sharing a code (e.g. 23CS41XX) must use the same Elective Group; set Elective Limit to how many a student picks (1, 2, 3).",
  ]);
  instructions.addRow([
    "3. Upload without approve — Dean reviews, then HODs approve branch subjects, then open registration for students.",
  ]);
  instructions.addRow([
    "4. RGUKT multi-sheet workbooks (sheet name = branch) are also accepted.",
  ]);

  const sheet = workbook.addWorksheet("Subjects");
  const columns = [
    { header: "Branch", key: "branch", width: 12 },
    { header: "Academic Year", key: "academicYear", width: 14 },
    { header: "Batch", key: "batch", width: 10 },
    { header: "Subject Code", key: "officialCode", width: 18 },
    { header: "Subject Name", key: "subjectName", width: 45 },
    { header: "Type", key: "subjectType", width: 20 },
    { header: "Theory/Lab/Project", key: "mode", width: 18 },
    { header: "Credits", key: "credits", width: 10 },
    { header: "Regular/NPTEL/Elective", key: "delivery", width: 24 },
    { header: "Elective Group", key: "electiveGroupCode", width: 18 },
    { header: "Elective Limit", key: "electiveLimit", width: 14 },
  ];
  sheet.columns = columns;

  if (opts?.semesterId) {
    const { loadTemplateSubjectsFromSemester } = await import(
      "../utils/semester-subject.util"
    );
    const { subjects } = await loadTemplateSubjectsFromSemester({
      academicSemesterId: opts.semesterId,
      branch: opts.branch,
      academicYear: opts.academicYear,
      approvedOnly: false,
    });

    if (subjects.length > 0) {
      for (const sub of subjects) {
        const typeLabel = sub.isMandatory
          ? "Core"
          : sub.electiveGroupName || sub.subjectType || "Elective";
        sheet.addRow({
          branch: sub.department,
          academicYear: sub.academicYear || "",
          batch: sub.batch || "",
          officialCode: sub.academicCode || sub.code,
          subjectName: sub.name,
          subjectType: typeLabel,
          mode: sub.name.toLowerCase().includes("lab") ? "Lab" : "Theory",
          credits: sub.credits,
          delivery: sub.isMandatory ? "Regular" : "NPTEL/Elective",
          electiveGroupCode: sub.electiveGroupId || "",
          electiveLimit: sub.isMandatory ? "" : sub.electiveLimit || 1,
        });
      }
      return Buffer.from(await workbook.xlsx.writeBuffer());
    }
  }

  // Example rows when no semester data exists yet.
  let sampleAcademicYear = "E2";
  let sampleBatch = "O23";
  if (opts?.semesterId) {
    const semester = await prisma.academicSemester.findUnique({
      where: { id: opts.semesterId },
      select: { name: true, batch: true },
    });
    const year = String(semester?.name || "").match(/\bE[1-4]\b/i);
    if (year) sampleAcademicYear = year[0].toUpperCase();
    if (semester?.batch) sampleBatch = semester.batch;
  }
  sheet.addRow({
    branch: "CSE",
    academicYear: sampleAcademicYear,
    batch: sampleBatch,
    officialCode: "23CS2101",
    subjectName: "Design & Analysis of Algorithms",
    subjectType: "Core",
    mode: "Theory",
    credits: 4,
    delivery: "Regular",
    electiveGroupCode: "",
    electiveLimit: "",
  });
  sheet.addRow({
    branch: "CSE",
    academicYear: sampleAcademicYear,
    batch: sampleBatch,
    officialCode: "23CS41XX",
    subjectName: "The Joy Of Computing Using Python (NPTEL)",
    subjectType: "Elective-4",
    mode: "Theory",
    credits: 3,
    delivery: "NPTEL/Elective-4",
    electiveGroupCode: "ELECTIVE-4",
    electiveLimit: 1,
  });
  sheet.addRow({
    branch: "CSE",
    academicYear: sampleAcademicYear,
    batch: sampleBatch,
    officialCode: "23CS41XX",
    subjectName: "Introduction to Internet of Things (NPTEL)",
    subjectType: "Elective-4",
    mode: "Theory",
    credits: 3,
    delivery: "NPTEL/Elective-4",
    electiveGroupCode: "ELECTIVE-4",
    electiveLimit: 1,
  });
  sheet.addRow({
    branch: "CE",
    academicYear: sampleAcademicYear,
    batch: sampleBatch,
    officialCode: "23CE41XX",
    subjectName: "Sustainable Transportation Systems",
    subjectType: "Elective-2",
    mode: "Theory",
    credits: 3,
    delivery: "NPTEL/Elective-2",
    electiveGroupCode: "ELECTIVE-2",
    electiveLimit: 2,
  });
  sheet.addRow({
    branch: "CE",
    academicYear: sampleAcademicYear,
    batch: sampleBatch,
    officialCode: "23CE41XX",
    subjectName: "Ground Improvement",
    subjectType: "Elective-2",
    mode: "Theory",
    credits: 3,
    delivery: "NPTEL/Elective-2",
    electiveGroupCode: "ELECTIVE-2",
    electiveLimit: 2,
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/* ------------------------------------------------------------------ *
 *  Semester creation from a single Excel workbook
 * ------------------------------------------------------------------ */

export type SemesterTemplateSemester = {
  id: string;
  name: string;
  academicYear: string;
  batch: string;
  program: string;
  registrationStart: string;
  registrationEnd: string;
  semesterStart: string;
  semesterEnd: string;
};

export type SemesterTemplateSubject = SubjectImportRow & {
  isMandatory: boolean;
  row: number;
};

export type SemesterTemplateGroup = {
  branch: string;
  academicYear: string;
  groupCode: string;
  groupName: string;
  selectionLimit: number;
};

export type SemesterTemplateError = {
  sheet: string;
  row?: number;
  message: string;
};

export type ParsedSemesterTemplate = {
  semester: SemesterTemplateSemester;
  subjects: SemesterTemplateSubject[];
  electiveGroups: SemesterTemplateGroup[];
};

const TEMPLATE_SHEET_SEMESTER = "Semester";
const TEMPLATE_SHEET_SUBJECTS = "Subjects";
const TEMPLATE_SHEET_GROUPS = "Elective Groups";

function templateSheet(
  workbook: ExcelJS.Workbook,
  name: string,
): ExcelJS.Worksheet | undefined {
  return workbook.worksheets.find(
    (sheet) => sheet.name.trim().toLowerCase() === name.toLowerCase(),
  );
}

function templateDateText(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const day = String(value.getUTCDate()).padStart(2, "0");
    const hours = value.getUTCHours();
    const minutes = value.getUTCMinutes();
    if (hours || minutes) {
      return `${year}-${month}-${day} ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
    }
    return `${year}-${month}-${day}`;
  }
  if (typeof value === "number") {
    const date = new Date(Math.round((value - 25569) * 86400 * 1000));
    if (!Number.isNaN(date.getTime())) {
      return templateDateText(date);
    }
  }
  if (typeof value === "object" && "text" in value) {
    return norm(value.text);
  }
  if (typeof value === "object" && "richText" in value) {
    return (value.richText || []).map((part: any) => part.text || "").join("");
  }
  return norm(value);
}

function parseTemplateDate(value: unknown): Date | null {
  const raw = norm(value);
  if (!raw) return null;
  const normalized = raw.replace(/\s+/, "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return new Date(`${normalized}T00:00:00+05:30`);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(normalized)) {
    return new Date(`${normalized}+05:30`);
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function deriveSemesterId(opts: {
  explicitId?: string;
  name: string;
  batch: string;
}): string {
  const explicit = norm(opts.explicitId)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (explicit) return explicit.slice(0, 120);
  if (!norm(opts.name)) return "";

  const name = norm(opts.name).toUpperCase();
  const batch =
    norm(opts.batch).toUpperCase() || name.match(/\b([A-Z]\d{2})\b/)?.[1] || "";
  const year = name.match(/\bE[1-4]\b/)?.[0] || "";
  const sem = name.match(/SEM[-\s]?([12])/i)?.[1] || "";
  if (batch && year && sem) return `${batch}-${year}-SEM-${sem}`;

  const fallback = name.replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (fallback || `SEMESTER-${Date.now()}`).slice(0, 120);
}

function templateSubjectKind(
  typeRaw: string,
  deliveryRaw: string,
): {
  subjectType: string;
  isMandatory: boolean;
  electiveGroupCode: string;
  electiveGroupName: string;
  electiveLimit: number;
} {
  const type = norm(typeRaw);
  const delivery = norm(deliveryRaw);
  const text = `${type} ${delivery}`.toUpperCase();

  if (!text.trim() || text.includes("CORE")) {
    return {
      subjectType: "CORE",
      isMandatory: true,
      electiveGroupCode: "",
      electiveGroupName: "",
      electiveLimit: 1,
    };
  }

  const isOpen = text.includes("OPEN");
  const isPe =
    !isOpen &&
    (/\bPE\b/.test(text) ||
      text.includes("PHYSICAL") ||
      text.includes("ACTIVITY"));
  const digits = text.match(/ELECTIVE\s*[- ]?\s*(\d+)/)?.[1] || "";
  const groupCode = isOpen
    ? "OPEN_ELECTIVE"
    : isPe
      ? "PE"
      : digits
        ? `ELECTIVE-${digits}`
        : "ELECTIVE";

  return {
    subjectType: isOpen ? "OPEN_ELECTIVE" : isPe ? "PE" : "ELECTIVE",
    isMandatory: false,
    electiveGroupCode: groupCode,
    electiveGroupName: type || delivery || groupCode,
    electiveLimit: 1,
  };
}

function parseTemplateMandatory(value: unknown, fallback: boolean): boolean {
  const raw = norm(value).toLowerCase();
  if (!raw) return fallback;
  if (["yes", "y", "true", "1", "mandatory", "required"].includes(raw)) {
    return true;
  }
  if (["no", "n", "false", "0", "optional", "elective"].includes(raw)) {
    return false;
  }
  return fallback;
}

function parseTemplateSemesterSheet(
  workbook: ExcelJS.Workbook,
): SemesterTemplateSemester {
  const sheet = templateSheet(workbook, TEMPLATE_SHEET_SEMESTER);
  if (!sheet) {
    throw new Error(
      `Workbook is missing the "${TEMPLATE_SHEET_SEMESTER}" sheet. Download a fresh template and fill it in.`,
    );
  }

  const values = new Map<string, string>();
  sheet.eachRow((row) => {
    const field = norm(cellText(row, 1)).toLowerCase().replace(/\s+/g, " ");
    const value = templateDateText(row.getCell(2).value);
    if (!field || field === "field") return;
    values.set(field, value);
  });

  const get = (aliases: string[]): string => {
    for (const alias of aliases) {
      const value = values.get(alias.toLowerCase());
      if (value) return value;
    }
    return "";
  };

  const name = get(["semester name", "name"]);
  const batch = get(["batch", "batch code"]).toUpperCase();
  const academicYear = get(["academic year", "academic year (ay)"]);
  const program = get(["program", "programme"]) || "B.Tech";

  return {
    id: deriveSemesterId({
      explicitId: get(["semester id", "id"]),
      name,
      batch,
    }),
    name,
    academicYear,
    batch,
    program,
    registrationStart: get(["registration opens", "registration start"]),
    registrationEnd: get(["registration closes", "registration end"]),
    semesterStart: get(["semester starts", "semester start"]),
    semesterEnd: get(["semester ends", "semester end"]),
  };
}

function parseTemplateSubjectsSheet(
  workbook: ExcelJS.Workbook,
  semesterBatch: string,
): SemesterTemplateSubject[] {
  const sheet = templateSheet(workbook, TEMPLATE_SHEET_SUBJECTS);
  if (!sheet) {
    throw new Error(
      `Workbook is missing the "${TEMPLATE_SHEET_SUBJECTS}" sheet. Download a fresh template and fill it in.`,
    );
  }

  let headerRow = 1;
  let headers = headerIndexMap(sheet.getRow(headerRow));
  if (!headers.has("branch") || !headers.has("subject code")) {
    let found = false;
    sheet.eachRow((row, rowNumber) => {
      if (found) return;
      const probe = headerIndexMap(row);
      if (probe.has("branch") && probe.has("subject code")) {
        headerRow = rowNumber;
        headers = probe;
        found = true;
      }
    });
    if (!found) {
      throw new Error(
        `The "${TEMPLATE_SHEET_SUBJECTS}" sheet needs a header row with Branch and Subject Code.`,
      );
    }
  }

  const rows: SemesterTemplateSubject[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRow) return;

    const branch = canonicalBranch(
      colByHeader(row, headers, ["branch", "department"]),
    );
    const academicYear = colByHeader(row, headers, [
      "academic year",
      "year",
    ]).toUpperCase();
    const batch =
      colByHeader(row, headers, ["batch"]).toUpperCase() || semesterBatch;
    const officialCode = normUpper(
      colByHeader(row, headers, ["subject code", "official code", "code"]),
    );
    const subjectName = colByHeader(row, headers, ["subject name", "name"]);
    const typeRaw = colByHeader(row, headers, ["type", "subject type"]);
    const mode = colByHeader(row, headers, ["theory/lab/project", "mode"]);
    const creditsRaw = colByHeader(row, headers, ["credits"]);
    const credits = creditsRaw === "" ? 0 : Number(creditsRaw);
    const delivery = colByHeader(row, headers, [
      "regular/nptel/elective",
      "delivery",
    ]);
    const electiveGroupCode = colByHeader(row, headers, [
      "elective group",
      "elective group code",
    ]);
    const electiveGroupName = colByHeader(row, headers, [
      "elective group name",
    ]);
    const electiveLimitRaw = colByHeader(row, headers, ["elective limit"]);
    const electiveLimit = Number(electiveLimitRaw || 0);
    const mandatoryRaw = colByHeader(row, headers, [
      "mandatory",
      "mandatory (yes/no)",
    ]);

    const blank =
      !branch &&
      !academicYear &&
      !officialCode &&
      !subjectName &&
      !typeRaw &&
      !creditsRaw;
    if (blank) return;

    const inferred = templateSubjectKind(typeRaw, delivery);
    rows.push({
      branch,
      academicYear,
      batch,
      officialCode,
      subjectName,
      subjectType: inferred.subjectType,
      mode,
      credits: Number.isFinite(credits) ? credits : 0,
      delivery,
      electiveGroupCode: electiveGroupCode || inferred.electiveGroupCode,
      electiveGroupName: electiveGroupName || inferred.electiveGroupName,
      electiveLimit: electiveLimit > 0 ? electiveLimit : inferred.electiveLimit,
      isMandatory: parseTemplateMandatory(mandatoryRaw, inferred.isMandatory),
      row: rowNumber,
    });
  });

  return rows;
}

function parseTemplateGroupsSheet(
  workbook: ExcelJS.Workbook,
): SemesterTemplateGroup[] {
  const sheet = templateSheet(workbook, TEMPLATE_SHEET_GROUPS);
  if (!sheet) return [];

  let headerRow = 1;
  let headers = headerIndexMap(sheet.getRow(headerRow));
  if (!headers.has("group code")) {
    let found = false;
    sheet.eachRow((row, rowNumber) => {
      if (found) return;
      const probe = headerIndexMap(row);
      if (probe.has("group code")) {
        headerRow = rowNumber;
        headers = probe;
        found = true;
      }
    });
    if (!found) return [];
  }

  const groups: SemesterTemplateGroup[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRow) return;
    const branch = canonicalBranch(
      colByHeader(row, headers, ["branch", "department"]),
    );
    const academicYear = colByHeader(row, headers, [
      "academic year",
      "year",
    ]).toUpperCase();
    const groupCode = colByHeader(row, headers, [
      "group code",
      "elective group",
      "elective group code",
    ]).toUpperCase();
    const groupName = colByHeader(row, headers, ["group name", "name"]);
    const selectionLimitRaw = colByHeader(row, headers, [
      "selection limit",
      "elective limit",
    ]);
    const selectionLimit = Number(selectionLimitRaw || 0);
    if (!branch && !groupCode && !groupName) return;
    groups.push({
      branch,
      academicYear,
      groupCode,
      groupName,
      selectionLimit: selectionLimit > 0 ? selectionLimit : 1,
    });
  });

  return groups;
}

function mergeTemplateGroups(
  subjects: SemesterTemplateSubject[],
  groups: SemesterTemplateGroup[],
): SemesterTemplateGroup[] {
  const merged = new Map<string, SemesterTemplateGroup>();
  for (const group of groups) {
    const key = `${group.branch}|${group.groupCode}`;
    if (group.branch && group.groupCode && !merged.has(key)) {
      merged.set(key, group);
    }
  }
  for (const subject of subjects) {
    if (subject.isMandatory || !subject.electiveGroupCode) continue;
    const branch = subject.branch || "ALL";
    const key = `${branch}|${subject.electiveGroupCode}`;
    const wildcardKey = `ALL|${subject.electiveGroupCode}`;
    if (merged.has(key) || merged.has(wildcardKey)) continue;
    merged.set(key, {
      branch,
      academicYear: subject.academicYear,
      groupCode: subject.electiveGroupCode,
      groupName: subject.electiveGroupName || subject.electiveGroupCode,
      selectionLimit: subject.electiveLimit || 1,
    });
  }
  return [...merged.values()];
}

export async function parseSemesterTemplateWorkbook(
  buffer: Buffer,
): Promise<ParsedSemesterTemplate> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);

  const semester = parseTemplateSemesterSheet(workbook);
  const subjects = parseTemplateSubjectsSheet(workbook, semester.batch);
  const electiveGroups = mergeTemplateGroups(
    subjects,
    parseTemplateGroupsSheet(workbook),
  );

  return { semester, subjects, electiveGroups };
}

export function validateSemesterTemplate(
  parsed: ParsedSemesterTemplate,
): SemesterTemplateError[] {
  const errors: SemesterTemplateError[] = [];
  const { semester, subjects, electiveGroups } = parsed;

  if (!semester.name) {
    errors.push({
      sheet: TEMPLATE_SHEET_SEMESTER,
      message: "Semester Name is required.",
    });
  }
  if (!semester.academicYear) {
    errors.push({
      sheet: TEMPLATE_SHEET_SEMESTER,
      message: "Academic Year is required, for example AY 2026-27.",
    });
  }
  if (!semester.batch) {
    errors.push({
      sheet: TEMPLATE_SHEET_SEMESTER,
      message: "Batch is required, for example O24.",
    });
  } else if (!/^[A-Z]\d{2}$/.test(semester.batch)) {
    errors.push({
      sheet: TEMPLATE_SHEET_SEMESTER,
      message: `Batch "${semester.batch}" is not valid. Use a value like O21, O22, O23, or O24.`,
    });
  }
  if (!semester.id) {
    errors.push({
      sheet: TEMPLATE_SHEET_SEMESTER,
      message: "Semester ID could not be derived. Add a Semester ID or name.",
    });
  }

  const datePairs: Array<[string, string, string]> = [
    ["Registration Opens", semester.registrationStart, "Registration Closes"],
    ["Semester Starts", semester.semesterStart, "Semester Ends"],
  ];
  for (const [startLabel, startRaw, endLabel] of datePairs) {
    if (!startRaw) continue;
    const endRaw =
      startLabel === "Registration Opens"
        ? semester.registrationEnd
        : semester.semesterEnd;
    if (!endRaw) continue;
    const start = parseTemplateDate(startRaw);
    const end = parseTemplateDate(endRaw);
    if (!start) {
      errors.push({
        sheet: TEMPLATE_SHEET_SEMESTER,
        message: `${startLabel} is not a valid date.`,
      });
      continue;
    }
    if (!end) {
      errors.push({
        sheet: TEMPLATE_SHEET_SEMESTER,
        message: `${endLabel} is not a valid date.`,
      });
      continue;
    }
    if (start.getTime() > end.getTime()) {
      errors.push({
        sheet: TEMPLATE_SHEET_SEMESTER,
        message: `${startLabel} cannot be after ${endLabel}.`,
      });
    }
  }

  if (!subjects.length) {
    errors.push({
      sheet: TEMPLATE_SHEET_SUBJECTS,
      message: "Add at least one subject row.",
    });
  }

  const seenSubjects = new Map<string, number>();
  for (const subject of subjects) {
    const row = subject.row;
    if (!subject.branch) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Branch is required.`,
      });
    } else if (subject.branch === "ALL") {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Use the student's branch for subject allocations. "ALL" is only valid on elective groups.`,
      });
    }
    if (!/^E[1-4]$/.test(subject.academicYear)) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Academic Year must be E1, E2, E3, or E4 (got "${subject.academicYear}").`,
      });
    }
    if (!subject.batch) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Batch is required.`,
      });
    } else if (!/^[A-Z]\d{2}$/.test(subject.batch)) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Batch must look like O23 (got "${subject.batch}").`,
      });
    } else if (
      semester.batch &&
      subject.batch.toUpperCase() !== semester.batch.toUpperCase()
    ) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: batch ${subject.batch} does not match this semester's batch ${semester.batch}.`,
      });
    }
    if (!subject.officialCode) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Subject Code is required.`,
      });
    }
    if (!subject.subjectName) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Subject Name is required.`,
      });
    }
    if (
      !Number.isFinite(subject.credits) ||
      subject.credits < 0 ||
      subject.credits > 30
    ) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Credits must be between 0 and 30.`,
      });
    }
    if (!subject.isMandatory && !subject.electiveGroupCode) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: Optional or elective subjects need an Elective Group.`,
      });
    }

    const key = `${subject.branch}|${subject.academicYear}|${subject.batch}|${subject.officialCode}|${normalizeLoose(subject.subjectName)}`;
    if (seenSubjects.has(key)) {
      errors.push({
        sheet: TEMPLATE_SHEET_SUBJECTS,
        row,
        message: `Row ${row}: duplicate subject "${subject.officialCode} - ${subject.subjectName}" (also at row ${seenSubjects.get(key)}).`,
      });
    } else {
      seenSubjects.set(key, row);
    }
  }

  const seenGroups = new Map<string, number>();
  electiveGroups.forEach((group) => {
    if (!group.branch) {
      errors.push({
        sheet: TEMPLATE_SHEET_GROUPS,
        message: `Elective group "${group.groupCode || "(blank)"}" is missing a Branch.`,
      });
    }
    if (!group.groupCode) {
      errors.push({
        sheet: TEMPLATE_SHEET_GROUPS,
        message: `Elective group "${group.groupName || "(blank)"}" is missing a Group Code.`,
      });
    }
    if (!group.groupName) {
      errors.push({
        sheet: TEMPLATE_SHEET_GROUPS,
        message: `Elective group "${group.groupCode || "(blank)"}" is missing a Group Name.`,
      });
    }
    if (!Number.isFinite(group.selectionLimit) || group.selectionLimit < 1) {
      errors.push({
        sheet: TEMPLATE_SHEET_GROUPS,
        message: `Elective group "${group.groupCode || "(blank)"}" needs a Selection Limit of at least 1.`,
      });
    }
    const key = `${group.branch}|${group.groupCode}`;
    if (seenGroups.has(key)) {
      errors.push({
        sheet: TEMPLATE_SHEET_GROUPS,
        message: `Duplicate elective group "${group.groupCode}" for ${group.branch}.`,
      });
    } else {
      seenGroups.set(key, 1);
    }
  });

  return errors;
}

export async function createSemesterFromTemplate(
  parsed: ParsedSemesterTemplate,
): Promise<{
  semester: any;
  subjectsAdded: number;
  electiveGroupsAdded: number;
}> {
  const errors = validateSemesterTemplate(parsed);
  if (errors.length > 0) {
    throw new Error(
      `Semester template has ${errors.length} validation issue${errors.length === 1 ? "" : "s"}.`,
    );
  }
  const { semester, subjects, electiveGroups } = parsed;
  const catalogSemesterLabel = `${semester.name} ${semester.id}`;

  return prisma.$transaction(
    async (tx) => {
      const created = await tx.academicSemester.create({
        data: {
          id: semester.id,
          name: semester.name,
          status: "DRAFT",
          academicYear: semester.academicYear || null,
          batch: semester.batch || null,
          program: semester.program || "B.Tech",
          registrationStart: parseTemplateDate(semester.registrationStart),
          registrationEnd: parseTemplateDate(semester.registrationEnd),
          semesterStart: parseTemplateDate(semester.semesterStart),
          semesterEnd: parseTemplateDate(semester.semesterEnd),
        } as any,
      });

      let electiveGroupsAdded = 0;
      for (const group of electiveGroups) {
        await tx.electiveGroup.upsert({
          where: {
            semesterId_branch_groupCode: {
              semesterId: created.id,
              branch: group.branch,
              groupCode: group.groupCode,
            },
          },
          update: {
            academicYear: group.academicYear,
            groupName: group.groupName,
            selectionLimit: group.selectionLimit,
          },
          create: {
            semesterId: created.id,
            branch: group.branch,
            academicYear: group.academicYear,
            groupCode: group.groupCode,
            groupName: group.groupName,
            selectionLimit: group.selectionLimit,
          },
        });
        electiveGroupsAdded++;
      }

      let subjectsAdded = 0;
      for (const row of subjects) {
        const code = internalSubjectCode({
          semesterId: created.id,
          branch: row.branch,
          academicYear: row.academicYear,
          batch: row.batch,
          officialCode: row.officialCode,
          subjectName: row.subjectName,
        });

        const subject = await tx.subject.upsert({
          where: { code },
          update: {
            name: row.subjectName,
            credits: row.credits,
            department: row.branch,
            semester: canonicalSubjectSemester(
              row.academicYear,
              catalogSemesterLabel,
            ),
          },
          create: {
            id: code,
            code,
            name: row.subjectName,
            credits: row.credits,
            department: row.branch,
            semester: canonicalSubjectSemester(
              row.academicYear,
              catalogSemesterLabel,
            ),
          },
        });

        await tx.branchAllocation.upsert({
          where: {
            branch_subjectId_semesterId: {
              branch: row.branch,
              subjectId: subject.id,
              semesterId: created.id,
            },
          },
          update: {
            academicYear: row.academicYear,
            batch: row.batch,
            customCode: row.officialCode,
            customName: row.subjectName,
            customCredits: integerCreditOverride(row.credits),
            subjectType: row.subjectType,
            isMandatory: row.isMandatory,
            electiveGroupId: row.isMandatory ? "" : row.electiveGroupCode || "",
            electiveGroupName: row.isMandatory
              ? ""
              : row.electiveGroupName || "",
            electiveLimit: row.isMandatory ? 1 : row.electiveLimit || 1,
            status: "DEAN_PENDING",
            isApproved: false,
          },
          create: {
            branch: row.branch,
            academicYear: row.academicYear,
            batch: row.batch,
            subjectId: subject.id,
            semesterId: created.id,
            customCode: row.officialCode,
            customName: row.subjectName,
            customCredits: integerCreditOverride(row.credits),
            subjectType: row.subjectType,
            isMandatory: row.isMandatory,
            electiveGroupId: row.isMandatory ? "" : row.electiveGroupCode || "",
            electiveGroupName: row.isMandatory
              ? ""
              : row.electiveGroupName || "",
            electiveLimit: row.isMandatory ? 1 : row.electiveLimit || 1,
            status: "DEAN_PENDING",
            isApproved: false,
          },
        });
        subjectsAdded++;
      }

      return { semester: created, subjectsAdded, electiveGroupsAdded };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

export async function buildSemesterTemplateWorkbook(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "UniZ";
  workbook.created = new Date();

  const instructions = workbook.addWorksheet("Instructions", {
    properties: { defaultRowHeight: 20 },
  });
  instructions.columns = [{ width: 110 }];
  const instructionRows = [
    "Semester creation template",
    "",
    "1. The Semester sheet comes pre-filled with sample values (ID, Name, Academic Year, Batch, dates). Overwrite every Value cell with your real semester's details before uploading.",
    "2. Add one row per subject on the Subjects sheet. Use the official academic subject code.",
    "3. Type can be Core, Professional Elective, Open Elective, or PE. Set Mandatory to Yes or No.",
    "4. Add elective groups on the Elective Groups sheet. Groups referenced by a subject are created automatically if omitted.",
    "5. Delete or ignore the Example sheet. Only the Semester, Subjects, and Elective Groups sheets are read.",
    "6. Save as .xlsx, then upload it from Create semester. Review the preview and create the semester as a draft.",
    "7. The upload creates the semester, subjects, and elective groups only. It never enrolls students.",
    "8. After creating the draft, use Submit to Dean on the semester card to start Dean and HOD approval.",
  ];
  instructionRows.forEach((text, index) => {
    const row = instructions.addRow([text]);
    if (index === 0) row.font = { bold: true, size: 14 };
  });
  instructions.getColumn(1).alignment = {
    vertical: "middle",
    wrapText: true,
  };

  const semesterSheet = workbook.addWorksheet(TEMPLATE_SHEET_SEMESTER);
  semesterSheet.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value", key: "value", width: 38 },
    { header: "Example", key: "example", width: 42 },
  ];
  const semesterFields = [
    [
      "Semester ID",
      "O24-E1-SEM-1",
      "Optional; derived from Name + Batch if left blank",
    ],
    ["Semester Name", "O24 · E1 · SEM-1 (AY 2026-27)", "Required"],
    ["Academic Year", "AY 2026-27", "Required, e.g. AY 2026-27"],
    ["Batch", "O24", "Required, e.g. O21, O22, O23, O24"],
    ["Program", "B.Tech", "B.Tech"],
    ["Registration Opens", "2027-01-04 09:00", "YYYY-MM-DD HH:mm"],
    ["Registration Closes", "2027-01-10 18:00", "YYYY-MM-DD HH:mm"],
    ["Semester Starts", "2027-01-12", "YYYY-MM-DD"],
    ["Semester Ends", "2027-05-08", "YYYY-MM-DD"],
  ];
  semesterFields.forEach(([field, value, example]) =>
    semesterSheet.addRow({ field, value, example }),
  );
  for (let rowIndex = 2; rowIndex <= semesterFields.length + 1; rowIndex++) {
    semesterSheet.getCell(rowIndex, 2).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFFFF7D6" },
    };
  }

  const subjectHeaders = [
    "Branch",
    "Academic Year",
    "Batch",
    "Subject Code",
    "Subject Name",
    "Type",
    "Theory/Lab/Project",
    "Credits",
    "Regular/NPTEL/Elective",
    "Elective Group",
    "Elective Group Name",
    "Elective Limit",
    "Mandatory",
  ];
  const subjectWidths = [12, 14, 10, 18, 46, 24, 20, 10, 24, 20, 32, 14, 12];

  const subjectsSheet = workbook.addWorksheet(TEMPLATE_SHEET_SUBJECTS);
  subjectsSheet.addRow(subjectHeaders);
  subjectsSheet.columns.forEach((column, index) => {
    column.width = subjectWidths[index] || 16;
  });

  const groupsSheet = workbook.addWorksheet(TEMPLATE_SHEET_GROUPS);
  groupsSheet.addRow([
    "Branch",
    "Academic Year",
    "Group Code",
    "Group Name",
    "Selection Limit",
  ]);
  [12, 14, 20, 40, 16].forEach((width, index) => {
    groupsSheet.getColumn(index + 1).width = width;
  });

  const example = workbook.addWorksheet("Example");
  example.addRow(subjectHeaders);
  subjectWidths.forEach((width, index) => {
    example.getColumn(index + 1).width = width;
  });
  example.addRow([
    "CSE",
    "E1",
    "O24",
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
  example.addRow([
    "CSE",
    "E1",
    "O24",
    "24CS1102",
    "Programming for Problem Solving Lab",
    "Core",
    "Lab",
    2,
    "Regular",
    "",
    "",
    "",
    "Yes",
  ]);
  example.addRow([
    "CSE",
    "E1",
    "O24",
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
  example.addRow([
    "CSE",
    "E1",
    "O24",
    "24CS11XX",
    "Introduction to Internet of Things (NPTEL)",
    "Professional Elective",
    "Theory",
    3,
    "NPTEL/Elective-1",
    "ELECTIVE-1",
    "Professional Elective 1",
    1,
    "No",
  ]);
  example.addRow([
    "CSE",
    "E1",
    "O24",
    "24PE1101",
    "Physical Education",
    "PE",
    "Activity",
    1,
    "Regular",
    "PE",
    "Physical / Activity",
    1,
    "No",
  ]);

  const exampleGroups = workbook.addWorksheet("Example Elective Groups");
  exampleGroups.addRow([
    "Branch",
    "Academic Year",
    "Group Code",
    "Group Name",
    "Selection Limit",
  ]);
  [12, 14, 20, 40, 16].forEach((width, index) => {
    exampleGroups.getColumn(index + 1).width = width;
  });
  exampleGroups.addRow([
    "CSE",
    "E1",
    "ELECTIVE-1",
    "Professional Elective 1",
    1,
  ]);
  exampleGroups.addRow(["CSE", "E1", "PE", "Physical / Activity", 1]);

  for (const sheet of [
    semesterSheet,
    subjectsSheet,
    groupsSheet,
    example,
    exampleGroups,
  ]) {
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.alignment = { vertical: "middle" };
    header.eachCell((cell) => {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE8EEF7" },
      };
    });
    sheet.views = [{ state: "frozen", ySplit: 1 }];
  }
  semesterSheet.getRow(1).font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
