---
title: "UniZ operator handbook"
description: "Plain-language guide for webadmin: student accounts, subjects, semester registration, grades, results, and safe database repairs."
---

# UniZ operator handbook

This is the “what do I click, what does it change, and what if it goes wrong?” guide. It is written for the person operating the portal, not for a developer.

**Golden rule:** use the portal first. Use **Webadmin → Database** only to inspect or repair data when the portal cannot do the job. A database edit can immediately change what students see, and a wrong edit can break other records.

## Before changing anything

1. Sign in as the canonical **`webadmin`** account. The mailbox is `webadmin@rguktong.ac.in`; the username is `webadmin`.
2. Write down what you are changing: batch, student ID, branch, semester ID, subject, and the desired result.
3. In Database, inspect the existing row(s) before editing. Export or copy the original values so you can restore them if needed.
4. Change the smallest possible number of fields/rows.
5. Re-open the portal view and verify the result as the affected student/admin would see it.
6. Check **Database → History** for the saved change. Grid edits are recorded there; use Undo only when the history entry supports it. SQL-panel statements do not have a one-click undo.

Never copy database passwords, connection strings, OTPs, or student passwords into a spreadsheet, chat, screenshot, or ticket. Do not delete rows just to hide a problem. If the correct repair is unclear, stop and ask the system maintainer before saving.

## The full journey, in simple terms

1. **Create the student account and profile.**
2. **Create or check the semester and its subject list.**
3. **Let the academic reviewers approve the branch subject lists.**
4. **Open registration for the correct dates.**
5. **Students register, or an authorized operator imports approved registration responses.**
6. **Check the registration list and student PDF.**
7. **Upload and verify grades.**
8. **Publish results only after grades are confirmed.**

These are separate records. Creating a student does **not** create subjects, registrations, or grades for that student.

## 1. Add students and help them sign in

### Bulk onboarding (normal path)

In the Webadmin workspace, open **Students → Student Bulk Ops → Upload**.

1. Download the student template from the page.
2. Keep the template headers unchanged. Required columns are `Student ID`, `Name`, `Email`, `Branch`, `Year`, and `Section`. Add one student per row.
3. Check roll numbers, names, batch, year, branch, and section against the approved roll list before uploading.
4. Upload the file and wait for the background job to finish. Do not start a second upload just because the first screen is still processing.
5. Check the final success/failure counts. Open **Student Details** or export the cohort and compare its count with the approved roll list.
6. Confirm the student has both an academic profile and a login before telling them to sign in.

The standard upload accepts an Excel workbook (`.xlsx`). Use the portal template rather than guessing column names. Upload validation rejects missing required headers or invalid rows before queueing the job. Processing runs in the background; “upload started” does not mean the import finished successfully.

**Important:** the standard bulk upload may choose a batch from IDs in the file. If the sheet mixes older-prefix IDs into a new cohort, do not assume the ID prefix is the cohort. Verify the resulting `batch` in Student Details/export. For exception cohorts, use an explicitly reviewed import process rather than relying on automatic batch guessing.

### What a student account consists of

- `uniz_user."StudentProfile"` is the academic/profile record: name, roll number (`username`), branch, year, batch, section, and personal details.
- `uniz_auth."AuthCredential"` is the login: same username, password hash, role, disabled state, and first-login password-change flag.
- The login and profile are separate rows in separate schemas. A profile without a credential cannot sign in; a credential without a profile may sign in but lack academic/profile data.
- New accounts are issued a temporary/default password according to the provisioning path and must change it at first login. Do not send or store passwords in this handbook. The onboarding flow may require an email OTP.

If a student cannot log in, check the username spelling first, then whether a matching credential exists and is enabled, then whether the student profile exists. Do not edit a password hash by hand. Use the supported reset/recovery flow.

### One student or corrections

Use the individual student controls in **Student Details** when available. Before changing branch, year, or batch, check whether existing registrations and grades belong to the old academic details. Updating the profile does not automatically move or rewrite those academic records.

## 2. Create a semester and maintain its subject list

Open **Academic → Semester Registration** (Semester Builder).

### Create the semester

1. Create a semester with a unique ID, clear display name, academic year, and batch/cohort.
2. Set registration start/end in **India time (Asia/Kolkata)**. Check the displayed dates carefully.
3. Save as `DRAFT` while building. Do not open registration while the subject list is incomplete.

### Add and maintain subjects

The registration subject catalog is not just a list of names. Each branch/year/batch needs an approved allocation to a semester. An allocation contains the subject link plus the branch, year, batch, mandatory/elective setting, elective group, and approval status.

1. Use the semester’s subject manager or download the registration subject template.
2. Fill a row for every subject allocation. Preserve official subject codes and credit values. Distinguish mandatory subjects from electives.
3. For electives, give the group a clear name and set how many choices students may select.
4. Upload a subject workbook first in **dry run** mode where available. Read every warning/error and fix the sheet.
5. Apply the upload, then check allocations branch by branch. A subject existing in the global `Subject` table alone does not make it available to students.
6. When maintaining the catalog, check whether grades, registrations, or attendance already point to the subject before deleting or replacing it. Prefer editing allocation/custom display fields over deleting a subject that already has academic history.

The workbook importer accepts the generated template and supported campus subject-workbook layouts. Official per-semester display codes/names can be stored on `BranchAllocation` as custom values; the linked `Subject` row has its own stable internal code. Do not assume those two codes are interchangeable.

### Approval and opening

The normal status path is:

`DRAFT → DEAN_REVIEW → HOD_REVIEW → REGISTRATION_OPEN → REGISTRATION_CLOSED`

- Webadmin submits the semester for review.
- Dean approves the semester to send branch allocations to HOD review.
- Each HOD approves their own branch. Once all required branches are approved, registration opens.
- Opening can be blocked while any HOD branch is still pending.
- A configured registration time window is also enforced. `REGISTRATION_OPEN` alone does not bypass a future start date or expired end date.
- Close registration when the window ends or when the operator intentionally ends it.

Do not “fix” an approval block by changing the semester status directly in the database before checking pending branch allocations. That can expose incomplete subjects to students.

## 3. Student registration and imported responses

### Student self-registration

When registration is open and within its date window, the student opens the portal’s **Register** tab:

1. The portal loads the student’s branch/year and matching approved subject allocations.
2. The student selects all mandatory subjects and the allowed number of electives.
3. The portal/API validates the selection and saves one `Registration` row per selected subject.
4. The student can view registered subjects and download the registration PDF.

The API rejects missing mandatory subjects, elective-limit violations, registration outside the window, and a second registration attempt for the same semester. A student with an existing registration should be corrected through an approved admin process; do not ask them to register again.

### Google Form / response workbook import

The academics service has a response-import endpoint, but the codebase does **not** expose a complete response-upload workflow as a normal Semester Builder screen. Treat it as a controlled maintainer/admin operation, not as a casual button.

- Route: `POST /academics/registration/upload` (multipart workbook; fields include `semesterId`, optional `branch`, `dryRun`, and `mode`).
- Do a dry run and inspect all errors before applying.
- `mode=replace` replaces that student’s existing registrations for the selected semester with the imported selection. This is the default if mode is omitted. It can remove prior selections.
- `mode=skip` leaves students who already have registrations untouched.
- The parser supports the configured Google Form workbook layout and chooses the latest submission for duplicate student responses.
- The importer expects the student and subject catalog/approved allocations to exist first. Do not set `skipValidation` for an ordinary import.

After import, use **Registration Tracking** and the registration export to check registered/pending students and totals. Check a few student IDs in the portal and confirm the PDF contents. A matching total alone is not enough.

### O23 snapshot (checked 14 Dec 2026)

O23 onboarding added 956 student profiles and 956 logins. It did **not** import O23 registrations, grades, or semester records. For AY 2026–27 SEM-1, approved O23 allocations were present for six subject branch codes (AIML, CE, CSE, ECE, EEE, ME), but at that check the semester was closed and O23 had zero registration rows. Student profile branch labels use names such as `AI/ML`, `CIVIL`, and `MECH`; allocations use codes such as `AIML`, `CE`, and `ME`. Confirm the mapping/current status in the portal/database before attempting registration. This is a historical snapshot, not a promise about current live data.

## 4. Upload grades and publish results

### Upload grades

Open **Academic → Grades Upload**.

1. Download the template with the correct branch, year, semester, and subject.
2. Use the generated template. Required columns include `Student ID`, `Semester ID`, `Grade (EX, A, B, C, D, E, R)`, and a subject code column (`Subject Code`, `Academic Code`, or `Internal Code`).
3. Keep student IDs, semester IDs, and subject codes exactly as provided. Enter the grade for each student/subject row.
4. Upload once and wait for processing. Read the success/failure counts and every error. A rejected file is not partially approved: fix the source workbook and upload again.
5. Verify through the grade view/export for the same cohort and semester. Spot-check several students, including any failures/repeats/remedials.

Grade rows are in `uniz_academics."Grade"`. They point to a `Subject` using `subjectId`, and are identified by student, subject, semester, and attempt number. A repeated attempt is a separate attempt number; do not delete an old attempt just to enter a new one.

### Publish results

Publishing sends report-card emails in a background job. It is a separate action from uploading grades. The current portal does not show a dedicated grade-result publishing screen; the academics API retains the legacy email-publish endpoint. Do not confuse this with the Semester Builder’s OTP-protected “publish” action, which publishes the semester/registration workflow.

1. Confirm the full grade upload is complete and the grade totals/errors are reviewed.
2. Confirm you selected the intended academic year and semester. The publishing endpoint accepts year (`E1`–`E4`) and semester (`SEM-1`/`SEM-2`) filters; this is not the same thing as an `AcademicSemester` database ID.
3. Only then ask the authorized operator/maintainer to run the approved result-publishing procedure. The retained endpoint is `POST /academics/grades/publish-email`, access limited to webadmin/director/dean; it accepts `{ "semesterId": "SEM-1", "year": "E2" }`. The route is marked deprecated in code, so do not build a new workflow around it without maintainer confirmation.
4. Monitor **Grades publish progress** until done. Check a few recipients/report cards and escalate mail failures before announcing completion.

Do not test publishing on production or repeat it to “see if it worked”; it may email students again. A grade upload changes stored grades; publish is the outward-facing notification step.

## 5. Safe database repair: Webadmin → Database

The Database screen is a privileged, audited point-and-click browser. It is often safer than a hand-written SQL call for a one-row correction, but it does not know the academic meaning of every edit.

### Use the table grid for a one-row correction

1. Open **Management → Database** and select the right schema/table.
2. Search using a unique key (usually student username, semester ID, or row ID). Narrow results before editing.
3. Open the row and confirm the identity and related fields. Do not rely on row order.
4. Edit only the incorrect cell and save. Re-read the row and check **History**.
5. Verify the affected portal page.

### Use SQL only when the grid cannot do it

The SQL panel runs a database command; it does not make the command safe. Before writing:

1. Run a `SELECT` with the exact same `WHERE` clause you plan to use for the change.
2. Check the number of matching rows and inspect their current values.
3. Do not rely on a transaction in the SQL panel. Treat each statement as a live change. For anything involving multiple rows or related tables, stop and ask a maintainer to prepare a reviewed repair.
4. Do not run broad `UPDATE`/`DELETE` statements, schema changes, or guessed SQL copied from chat.
5. SQL-panel writes require typing a confirmation word and are recorded in History, but do not have a one-click undo. Keep the original values and have a reviewed recovery plan first.

Never modify `passwordHash`, auth/session/passkey tables, audit tables, or migration/schema metadata through the Database browser. Never delete a `Subject`, `AcademicSemester`, or student just to make a screen look clean; related records may depend on it.

### “Which table do I look at?”

| What you are fixing | First table to inspect | Related table(s) | Key to match |
|---|---|---|---|
| Student name, batch, branch, year, section | `uniz_user."StudentProfile"` | `uniz_auth."AuthCredential"` for login only | `StudentProfile.username` |
| Student cannot sign in | `uniz_auth."AuthCredential"` | `uniz_user."StudentProfile"` | `username` |
| Import counts/errors | `uniz_user."UploadHistory"` | StudentProfile, AuthCredential | type, filename, createdAt |
| Semester name, status, registration window | `uniz_academics."AcademicSemester"` | BranchAllocation, Registration | semester `id` |
| Wrong/missing subject for a branch/year | `uniz_academics."BranchAllocation"` | Subject, ElectiveGroup, AcademicSemester | semesterId + branch + academicYear + batch |
| Subject master data | `uniz_academics."Subject"` | Grade, Attendance, Registration, BranchAllocation | `Subject.id` / internal code |
| Student’s chosen subjects | `uniz_academics."Registration"` | AcademicSemester, Subject | studentId + semesterId |
| Wrong/missing grade | `uniz_academics."Grade"` | Subject | studentId + semesterId + subjectId + attemptNumber |
| Registration upload preview/errors | API response first | Registration | Use dry run before any writes |

`Registration` has a unique constraint on `(studentId, subjectId, semesterId)`. `Grade` has a unique constraint on `(studentId, subjectId, semesterId, attemptNumber)`. A duplicate-insert error usually means the existing row needs inspection; do not remove the uniqueness constraint.

## Common problems and first checks

| Problem | First check |
|---|---|
| Student says “I cannot log in” | Correct username; credential exists and is enabled; profile exists; first-login password/OTP flow |
| Student not appearing in upload/export | Upload job completed; exact batch/branch/year values; profile row exists |
| Registration tab is missing or empty | Semester status; IST start/end; approved allocation for the student’s branch/year/batch; branch naming |
| Student sees wrong subjects | Their profile branch/year and the semester’s approved `BranchAllocation` rows; mandatory/elective group settings |
| Registration import says subject/student not found | Correct semester ID; IDs/codes match; profile exists; allocations are approved; dry-run error details |
| Grade upload rejects the sheet | Required header spelling; correct semester/subject codes; valid student IDs and grade values |
| Grade is not visible to student | Grade row matches their exact student ID and subject/semester; the grade view’s semester filter |
| Result email did not arrive | Publish job status, recipient email/profile, and mail service status; do not repeat the publish action blindly |

## References

- [Webadmin workspace](/admin/webadmin)
- [Student and academic operations](/admin/academics)
- [Semester registration details](/admin/semester-registration)
- [Database browser details](/admin/database)
