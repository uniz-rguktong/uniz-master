#!/usr/bin/env node
/**
 * Import one student batch from an Excel workbook.
 *
 *   node scripts/ops/import-students.js --file /path/O21.xlsx
 *   node scripts/ops/import-students.js --file /path/O21.xlsx \
 *     --apply --confirm=IMPORT-O21
 *
 * The script is dry-run by default. Apply writes StudentProfile rows and
 * creates missing AuthCredential rows with the issued campus password
 * ({id}@rguktong) and mustChangePassword = true. Existing credentials keep
 * their password hash and first-login flag, so re-importing a batch never
 * locks out a student who already changed their password.
 *
 * Missing students from the workbook are reported but never deleted.
 *
 * Environment:
 *   DATABASE_URL / USER_DATABASE_URL   PostgreSQL connection string
 *   USER_DB_SCHEMA                     default uniz_user
 *   AUTH_DB_SCHEMA                     default uniz_auth
 *   IMPORT_BCRYPT_ROUNDS               default 10
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const ExcelJS = require("exceljs");
const bcrypt = require("bcryptjs");
const { Client } = require("pg");

const DEFAULT_USER_SCHEMA = "uniz_user";
const DEFAULT_AUTH_SCHEMA = "uniz_auth";
const DEFAULT_BCRYPT_ROUNDS = 10;
const SUPPORTED_EXTENSIONS = new Set([".xlsx", ".xlsm"]);

const BRANCH_ALIASES = new Map([
  ["COMPUTER SCIENCE AND ENGINEERING", "CSE"],
  ["COMPUTER SCIENCE & ENGINEERING", "CSE"],
  ["ELECTRONICS AND COMMUNICATION ENGINEERING", "ECE"],
  ["ELECTRONICS AND COMMUNICATIONS ENGINEERING", "ECE"],
  ["ELECTRONICS & COMMUNICATION ENGINEERING", "ECE"],
  ["ELECTRONICS & COMMUNICATIONS ENGINEERING", "ECE"],
  ["ELECTRICAL AND ELECTRONICS ENGINEERING", "EEE"],
  ["ELECTRICAL & ELECTRONICS ENGINEERING", "EEE"],
  ["MECHANICAL ENGINEERING", "MECH"],
  ["CIVIL ENGINEERING", "CIVIL"],
  ["CHEMICAL ENGINEERING", "CHEM"],
  ["METALLURGICAL AND MATERIALS ENGINEERING", "MME"],
  ["METALLURGY AND MATERIALS ENGINEERING", "MME"],
  ["ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING", "AI/ML"],
  ["ARTIFICIAL INTELLIGENCE & MACHINE LEARNING", "AI/ML"],
  ["ARTIFICIAL INTELLIGENCE & ML", "AI/ML"],
  ["AI&ML", "AI/ML"],
  ["AI / ML", "AI/ML"],
  ["AIML", "AI/ML"],
]);

const BRANCH_CODES = new Set([
  "CSE",
  "ECE",
  "EEE",
  "MECH",
  "CIVIL",
  "CHEM",
  "MME",
  "AI/ML",
]);

const BATCH_YEAR = new Map([
  ["O21", "E4"],
  ["O22", "E3"],
  ["O23", "E2"],
  ["O24", "E1"],
  ["S21", "E4"],
  ["S22", "E3"],
  ["S23", "E2"],
  ["S24", "E1"],
]);

const HEADER_ALIASES = {
  id: [
    "id",
    "student id",
    "studentid",
    "student id no",
    "id no",
    "admission number",
    "admissionnumber",
    "student id number",
    "roll number",
    "roll no",
  ],
  name: ["student name", "name", "name of the student", "studentname"],
  fatherName: [
    "father name",
    "fathername",
    "father's name",
    "fathers name",
    "father",
  ],
  branch: [
    "branch",
    "department",
    "department name",
    "allocation branch",
    "course",
  ],
  section: ["section", "sec", "section name"],
  batch: ["batch", "academic batch", "acad batch", "admission batch"],
  year: ["year", "academic year", "class", "study year"],
  email: ["email", "mail", "student email", "email id"],
  gender: ["gender", "sex"],
};

function usage() {
  return [
    "Usage:",
    "  node scripts/ops/import-students.js --file <workbook.xlsx> [options]",
    "",
    "Options:",
    "  --batch=O21              Batch label (inferred from the IDs when omitted)",
    "  --year=E4                Academic year (inferred from the batch when omitted)",
    "  --database-url=<url>     PostgreSQL URL (defaults to DATABASE_URL)",
    "  --report=<path>          Report path (defaults to /tmp/uniz-import-<batch>.json)",
    "  --apply                  Write the changes (dry-run otherwise)",
    "  --confirm=IMPORT-O21     Required with --apply",
    "",
    "Default password for newly created accounts: <ID>@rguktong",
    "First login is forced. Existing credentials are never reset.",
  ].join("\n");
}

function argValue(argv, name) {
  const prefix = `--${name}=`;
  const inline = argv.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = argv.indexOf(`--${name}`);
  if (index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--")) {
    return argv[index + 1];
  }
  return "";
}

function parseArgs(argv = process.argv.slice(2)) {
  const file = argValue(argv, "file");
  return {
    file: file ? path.resolve(file) : "",
    batch: normalizeBatch(argValue(argv, "batch")),
    year: argValue(argv, "year").trim().toUpperCase(),
    databaseUrl:
      argValue(argv, "database-url") ||
      process.env.DATABASE_URL ||
      process.env.USER_DATABASE_URL ||
      "",
    report: argValue(argv, "report"),
    apply: argv.includes("--apply"),
    confirm: argValue(argv, "confirm").trim(),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

function quoteIdent(value, fallback) {
  const candidate = String(value || fallback || "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate)) {
    throw new Error(`Unsafe schema name: ${candidate}`);
  }
  return `"${candidate}"`;
}

function normalizeHeader(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function collapseWhitespace(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeStudentId(value) {
  let id = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (/^RO\d+$/.test(id)) id = `O${id.slice(2)}`;
  return id;
}

function isValidStudentId(id) {
  // RGUKT campus prefixes: O = Ongole, S = Srikakulam, N = Nuzvid, R = RK Valley.
  return /^[OSNR]\d{6}$/.test(id);
}

function normalizeBatch(value) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function normalizeSection(value) {
  let section = String(value ?? "")
    .trim()
    .toUpperCase();
  section = section.replace(/^SECTION\s*[-_:.]?\s*/, "").trim();
  if (/^\d+$/.test(section)) return String(Number(section));
  return section;
}

function resolveBranch(value) {
  const raw = collapseWhitespace(value);
  if (!raw) return "";
  const upper = raw.toUpperCase();
  return BRANCH_ALIASES.get(upper) || (BRANCH_CODES.has(upper) ? upper : raw);
}

function defaultYearForBatch(batch) {
  const normalized = normalizeBatch(batch);
  if (BATCH_YEAR.has(normalized)) return BATCH_YEAR.get(normalized);
  const digits = normalized.match(/(\d{2})$/);
  if (!digits) return "";
  return (
    {
      21: "E4",
      22: "E3",
      23: "E2",
      24: "E1",
    }[digits[1]] || ""
  );
}

function inferBatch(ids) {
  const counts = new Map();
  for (const id of ids) {
    const prefix = id.slice(0, 3);
    if (/^[OS]\d{2}$/.test(prefix)) {
      counts.set(prefix, (counts.get(prefix) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

function defaultPasswordFor(id) {
  return `${id.toLowerCase()}@rguktong`;
}

function issuedPasswordLabel(id) {
  return `${id}@RGUKTONG`;
}

function defaultEmailFor(id) {
  return `${id.toLowerCase()}@rguktong.ac.in`;
}

function pick(row, aliases) {
  for (const alias of aliases) {
    const value = row.get(alias);
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }
  return "";
}

function parseWorksheet(worksheet) {
  const headerRow = worksheet.getRow(1);
  const headers = new Map();
  headerRow.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
    const normalized = normalizeHeader(cell.text);
    if (normalized && !headers.has(normalized)) {
      headers.set(normalized, columnNumber);
    }
  });

  const columnFor = (key) => {
    for (const alias of HEADER_ALIASES[key]) {
      const normalized = normalizeHeader(alias);
      if (headers.has(normalized)) return headers.get(normalized);
    }
    return 0;
  };

  const columns = {
    id: columnFor("id"),
    name: columnFor("name"),
    fatherName: columnFor("fatherName"),
    branch: columnFor("branch"),
    section: columnFor("section"),
    batch: columnFor("batch"),
    year: columnFor("year"),
    email: columnFor("email"),
    gender: columnFor("gender"),
  };

  if (!columns.id || !columns.name) {
    throw new Error(
      "Workbook must contain an ID column and a Student Name column.",
    );
  }

  const rows = [];
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const value = (column) => (column ? row.getCell(column).text : "");
    const id = normalizeStudentId(value(columns.id));
    const name = collapseWhitespace(value(columns.name));
    if (!id && !name) return;
    rows.push({
      row: rowNumber,
      id,
      name,
      fatherName: collapseWhitespace(value(columns.fatherName)),
      branch: resolveBranch(value(columns.branch)),
      section: normalizeSection(value(columns.section)),
      batch: normalizeBatch(value(columns.batch)),
      year: String(value(columns.year) || "")
        .trim()
        .toUpperCase(),
      email: String(value(columns.email) || "")
        .trim()
        .toLowerCase(),
      gender: collapseWhitespace(value(columns.gender)).toUpperCase(),
    });
  });

  return rows;
}

async function readWorkbook(file) {
  if (!SUPPORTED_EXTENSIONS.has(path.extname(file).toLowerCase())) {
    throw new Error(`Unsupported workbook type: ${path.extname(file)}`);
  }
  if (!fs.existsSync(file)) {
    throw new Error(`Workbook not found: ${file}`);
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new Error("Workbook has no worksheets.");
  return parseWorksheet(worksheet);
}

function validateRows(rows, fallbackBatch, fallbackYear) {
  const errors = [];
  const seen = new Map();
  const batch = normalizeBatch(fallbackBatch);
  const year = String(fallbackYear || "")
    .trim()
    .toUpperCase();

  for (const row of rows) {
    if (!row.id) {
      errors.push({
        row: row.row,
        field: "Student ID",
        message: "ID is required",
      });
      continue;
    }
    if (!isValidStudentId(row.id)) {
      errors.push({
        row: row.row,
        field: "Student ID",
        message: `"${row.id}" is not a valid student ID`,
      });
    }
    if (seen.has(row.id)) {
      errors.push({
        row: row.row,
        field: "Student ID",
        message: `duplicate ID ${row.id} (also on row ${seen.get(row.id)})`,
      });
    } else {
      seen.set(row.id, row.row);
    }
    if (!row.name) {
      errors.push({
        row: row.row,
        field: "Student Name",
        message: `name is required for ${row.id}`,
      });
    }
    if (!row.branch || row.branch === "N/A") {
      errors.push({
        row: row.row,
        field: "Department",
        message: `valid department is required for ${row.id}`,
      });
    }
    if (
      !row.section ||
      row.section === "UNKNOWN" ||
      row.section === "GENERAL"
    ) {
      errors.push({
        row: row.row,
        field: "Section",
        message: `section is required for ${row.id}`,
      });
    }
    if (!row.batch && !batch) {
      errors.push({
        row: row.row,
        field: "Batch",
        message: `batch is required for ${row.id}`,
      });
    }
    if (!row.year && !year) {
      errors.push({
        row: row.row,
        field: "Year",
        message: `year is required for ${row.id}`,
      });
    }
  }

  return errors;
}

async function fetchProfiles(client, userSchema, usernames) {
  const found = new Map();
  for (let start = 0; start < usernames.length; start += 1000) {
    const chunk = usernames.slice(start, start + 1000);
    const result = await client.query(
      `SELECT id, username, name, "fatherName", branch, section, batch, year, email
         FROM ${userSchema}."StudentProfile"
        WHERE upper(username) = ANY($1::text[])`,
      [chunk],
    );
    for (const row of result.rows) {
      found.set(String(row.username).toUpperCase(), row);
    }
  }
  return found;
}

async function fetchCredentials(client, authSchema, usernames) {
  const found = new Map();
  for (let start = 0; start < usernames.length; start += 1000) {
    const chunk = usernames.slice(start, start + 1000);
    const result = await client.query(
      `SELECT username, role, "isDisabled", "mustChangePassword", "realEmail"
         FROM ${authSchema}."AuthCredential"
        WHERE upper(username) = ANY($1::text[])`,
      [chunk],
    );
    for (const row of result.rows) {
      found.set(String(row.username).toUpperCase(), row);
    }
  }
  return found;
}

async function fetchBatchProfiles(client, userSchema, batch) {
  const result = await client.query(
    `SELECT username, name, "fatherName", branch, section, year
       FROM ${userSchema}."StudentProfile"
      WHERE batch = $1
      ORDER BY username`,
    [batch],
  );
  return result.rows;
}

function profileChanges(existing, row, batch, year) {
  if (!existing) return null;
  const nextEmail = existing.email ? String(existing.email) : row.email;
  const changes = {};
  const compare = [
    ["name", existing.name, row.name],
    ["fatherName", existing.fatherName, row.fatherName],
    ["branch", existing.branch, row.branch],
    ["section", existing.section, row.section],
    ["batch", existing.batch, batch],
    ["year", existing.year, year],
    ["email", existing.email, nextEmail],
  ];
  // Names are matched without case so a re-import does not churn hundreds of
  // rows just because the registrar file is title case and the portal stored
  // uppercase. Real spelling corrections still flow through.
  const caseInsensitiveFields = new Set(["name", "fatherName"]);
  for (const [field, current, next] of compare) {
    const same = caseInsensitiveFields.has(field)
      ? collapseWhitespace(current).toUpperCase() ===
        collapseWhitespace(next).toUpperCase()
      : String(current ?? "").trim() === String(next ?? "").trim();
    if (!same) {
      changes[field] = { from: current ?? "", to: next ?? "" };
    }
  }
  return changes;
}

async function main() {
  const args = parseArgs();
  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.file) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }
  if (!args.databaseUrl) {
    throw new Error(
      "DATABASE_URL is required (or pass --database-url=<postgres url>).",
    );
  }

  const userSchema = quoteIdent(
    process.env.USER_DB_SCHEMA,
    DEFAULT_USER_SCHEMA,
  );
  const authSchema = quoteIdent(
    process.env.AUTH_DB_SCHEMA,
    DEFAULT_AUTH_SCHEMA,
  );
  const bcryptRounds = Number(
    process.env.IMPORT_BCRYPT_ROUNDS || DEFAULT_BCRYPT_ROUNDS,
  );
  if (
    !Number.isInteger(bcryptRounds) ||
    bcryptRounds < 4 ||
    bcryptRounds > 15
  ) {
    throw new Error(
      "IMPORT_BCRYPT_ROUNDS must be an integer between 4 and 15.",
    );
  }

  console.log(`[import] ${args.apply ? "APPLY" : "DRY RUN"}`);
  console.log(`[import] file: ${args.file}`);

  const rows = await readWorkbook(args.file);
  if (rows.length === 0) {
    throw new Error("Workbook has no student rows.");
  }

  const inferredBatch = inferBatch(rows.map((row) => row.id));
  const batch = args.batch || inferredBatch;
  if (!batch) {
    throw new Error("Could not infer --batch from the student IDs.");
  }
  const year = args.year || defaultYearForBatch(batch);
  if (!year) {
    throw new Error("Could not infer --year from the batch; pass --year.");
  }

  const errors = validateRows(rows, batch, year);
  if (errors.length > 0) {
    console.error(`[import] ${errors.length} validation error(s):`);
    for (const error of errors.slice(0, 50)) {
      console.error(`  row ${error.row} · ${error.field}: ${error.message}`);
    }
    process.exitCode = 1;
    return;
  }

  if (args.apply && args.confirm !== `IMPORT-${batch}`) {
    throw new Error(
      `Refusing to write. Re-run with --apply --confirm=IMPORT-${batch}.`,
    );
  }

  for (const row of rows) {
    row.batch = row.batch || batch;
    row.year = row.year || year;
    row.email = row.email || defaultEmailFor(row.id);
  }

  const usernames = [...new Set(rows.map((row) => row.id.toUpperCase()))];
  const client = new Client({ connectionString: args.databaseUrl });
  await client.connect();

  try {
    const existingProfiles = await fetchProfiles(client, userSchema, usernames);
    const existingCredentials = await fetchCredentials(
      client,
      authSchema,
      usernames,
    );

    const profileCreates = [];
    const profileUpdates = [];
    const profileUnchanged = [];
    const authCreates = [];
    const authExisting = [];
    const conflicts = [];

    for (const row of rows) {
      const key = row.id.toUpperCase();
      const existingProfile = existingProfiles.get(key);
      if (!existingProfile) {
        profileCreates.push(row);
      } else {
        const changes = profileChanges(
          existingProfile,
          row,
          row.batch,
          row.year,
        );
        if (changes && Object.keys(changes).length > 0) {
          profileUpdates.push({ row, existing: existingProfile, changes });
        } else {
          profileUnchanged.push(row);
        }
      }

      const existingCredential = existingCredentials.get(key);
      if (!existingCredential) {
        authCreates.push(row);
      } else if (String(existingCredential.role || "") !== "student") {
        conflicts.push({
          username: row.id,
          reason: `credential role is ${existingCredential.role}`,
        });
      } else {
        authExisting.push({ row, credential: existingCredential });
      }
    }

    const missingFromFile = (
      await fetchBatchProfiles(client, userSchema, batch)
    ).filter((row) => !usernames.includes(String(row.username).toUpperCase()));

    const existingPending = authExisting.filter(
      ({ credential }) =>
        !credential.isDisabled && credential.mustChangePassword,
    ).length;
    const existingRegistered = authExisting.filter(
      ({ credential }) =>
        !credential.isDisabled && !credential.mustChangePassword,
    ).length;
    const existingDisabled = authExisting.filter(
      ({ credential }) => credential.isDisabled,
    ).length;

    const branchCounts = {};
    const sectionCounts = {};
    for (const row of rows) {
      branchCounts[row.branch] = (branchCounts[row.branch] || 0) + 1;
      sectionCounts[row.section] = (sectionCounts[row.section] || 0) + 1;
    }

    const report = {
      generatedAt: new Date().toISOString(),
      apply: args.apply,
      file: args.file,
      batch,
      year,
      rows: rows.length,
      profiles: {
        create: profileCreates.length,
        update: profileUpdates.length,
        unchanged: profileUnchanged.length,
      },
      credentials: {
        create: authCreates.length,
        existing: authExisting.length,
        pendingFirstLogin: existingPending,
        registered: existingRegistered,
        disabled: existingDisabled,
        conflicts: conflicts.length,
      },
      branches: branchCounts,
      sections: sectionCounts,
      creates: profileCreates.map((row) => row.id),
      updates: profileUpdates.map(({ row, changes }) => ({
        username: row.id,
        changes,
      })),
      missingFromFile: missingFromFile.map((row) => ({
        username: row.username,
        name: row.name,
        branch: row.branch,
        section: row.section,
        year: row.year,
      })),
      conflicts,
    };

    const reportPath =
      args.report || path.join("/tmp", `uniz-import-${batch}.json`);
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

    console.log(
      `[import] batch ${batch} · year ${year} · ${rows.length} students`,
    );
    console.log(
      `[import] profiles: ${profileCreates.length} create · ${profileUpdates.length} update · ${profileUnchanged.length} unchanged`,
    );
    console.log(
      `[import] credentials: ${authCreates.length} create · ${authExisting.length} existing (${existingPending} pending first login, ${existingRegistered} registered, ${existingDisabled} disabled)`,
    );
    if (conflicts.length > 0) {
      console.log(`[import] credential conflicts: ${conflicts.length}`);
      for (const conflict of conflicts.slice(0, 20)) {
        console.log(`  ${conflict.username}: ${conflict.reason}`);
      }
    }
    if (missingFromFile.length > 0) {
      console.log(
        `[import] ${missingFromFile.length} student(s) in batch ${batch} are not in this workbook (left untouched):`,
      );
      for (const row of missingFromFile.slice(0, 20)) {
        console.log(`  ${row.username} · ${row.name || "(no name)"}`);
      }
    }
    console.log(
      `[import] default password for new accounts: ${issuedPasswordLabel(
        "{ID}",
      )} (case-insensitive)`,
    );
    console.log(`[import] report: ${reportPath}`);

    if (!args.apply) {
      console.log(
        `[import] dry run only. Re-run with --apply --confirm=IMPORT-${batch} to write.`,
      );
      return;
    }

    for (const row of authCreates) {
      row.passwordHash = await bcrypt.hash(
        defaultPasswordFor(row.id),
        bcryptRounds,
      );
    }

    await client.query("BEGIN");
    try {
      for (const row of profileCreates) {
        await client.query(
          `INSERT INTO ${userSchema}."StudentProfile"
             ("id", "username", "name", "email", "gender", "fatherName",
              "branch", "section", "batch", "year", "updatedAt")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
          [
            randomUUID(),
            row.id,
            row.name,
            row.email,
            row.gender || "",
            row.fatherName,
            row.branch,
            row.section,
            row.batch,
            row.year,
          ],
        );
      }

      for (const { row, existing, changes } of profileUpdates) {
        // Only take the workbook value for fields that actually changed.
        // Everything else keeps the stored value, including name casing.
        const value = (field, fallback) =>
          changes[field] ? fallback : existing[field];
        await client.query(
          `UPDATE ${userSchema}."StudentProfile"
              SET name = $2,
                  "fatherName" = $3,
                  branch = $4,
                  section = $5,
                  batch = $6,
                  year = $7,
                  email = $8,
                  "updatedAt" = NOW()
            WHERE id = $1`,
          [
            existing.id,
            value("name", row.name),
            value("fatherName", row.fatherName),
            value("branch", row.branch),
            value("section", row.section),
            value("batch", row.batch),
            value("year", row.year),
            changes.email ? row.email : existing.email,
          ],
        );
      }

      for (const row of authCreates) {
        await client.query(
          `INSERT INTO ${authSchema}."AuthCredential"
             ("id", "username", "passwordHash", "role", "createdAt", "updatedAt",
              "isDisabled", "mustChangePassword", "tokenVersion", "realEmail")
           VALUES ($1, $2, $3, 'student', NOW(), NOW(), false, true, 0, $4)
           ON CONFLICT (username) DO NOTHING`,
          [randomUUID(), row.id, row.passwordHash, row.email],
        );
      }

      for (const { row, credential } of authExisting) {
        if (
          !credential.realEmail &&
          row.email &&
          row.email !== `${row.id.toLowerCase()}@rguktong.ac.in`
        ) {
          await client.query(
            `UPDATE ${authSchema}."AuthCredential"
                SET "realEmail" = $2, "updatedAt" = NOW()
              WHERE username = $1
                AND (("realEmail" IS NULL) OR "realEmail" = '')`,
            [credential.username, row.email],
          );
        }
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    // Import history is a convenience record; it must not roll back students.
    try {
      await client.query(
        `INSERT INTO ${userSchema}."UploadHistory"
           ("id", "type", "filename", "totalRows", "successCount", "failCount",
            "errors", "status", "uploadedBy", "createdAt")
         VALUES ($1, 'STUDENTS', $2, $3, $4, $5, $6::jsonb, $7, $8, NOW())`,
        [
          randomUUID(),
          path.basename(args.file),
          rows.length,
          profileCreates.length + profileUpdates.length,
          conflicts.length,
          JSON.stringify({
            batch,
            year,
            profileCreates: profileCreates.length,
            profileUpdates: profileUpdates.length,
            credentialsCreated: authCreates.length,
            missingFromFile: missingFromFile.map((row) => row.username),
            conflicts,
          }),
          conflicts.length > 0 ? "PARTIAL" : "COMPLETED",
          "system:import-students",
        ],
      );
    } catch (error) {
      console.warn(
        `[import] student data applied, but upload history was not recorded: ${error.message}`,
      );
    }

    console.log(
      `[import] applied ${profileCreates.length} new student(s), updated ${profileUpdates.length}, created ${authCreates.length} login account(s).`,
    );
    console.log(
      "[import] existing passwords and first-login flags were left unchanged.",
    );
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[import] failed: ${error.message}`);
    if (process.env.IMPORT_DEBUG === "1") console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  defaultEmailFor,
  defaultPasswordFor,
  defaultYearForBatch,
  inferBatch,
  isValidStudentId,
  issuedPasswordLabel,
  normalizeBatch,
  normalizeSection,
  normalizeStudentId,
  parseWorksheet,
  resolveBranch,
  validateRows,
};
