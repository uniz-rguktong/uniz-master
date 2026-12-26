---
title: "Completed semesters"
description: "Load a finished semester (subjects, registrations, results, attendance and remedials) from one Excel workbook. Students do not register again."
---

Use this for any semester that is already over: past semesters of every batch, and the semester that just ended. One workbook loads the whole semester. Students never register again, because registrations are created from their results and attendance.

For a semester that has not happened yet, use [Semester registration](/admin/semester-registration) instead.

## Who can use it

| Role | Access |
| ---- | ------ |
| `webadmin`, `coe`, `director` | Download the template and import |
| `results_editor` | Download the template and import. This role can also upload grades and attendance, and nothing else. See [Roles](/roles). |

## The rule: batch decides the year

A student's year follows their **batch**, not their ID prefix.

| Batch | Year now |
| ----- | -------- |
| O21 | E4 |
| O22 | E3 |
| O23 | E2 |
| O24 | E1 |

A student with ID `O200039` in batch O21 is an E4 student. A workbook covers **one batch** and every student in it must belong to that batch. Semester IDs always look like `O21-E3-SEM-1` (batch, year, semester). The academic calendar is derived from them (O21 E3 is AY 2025-26).

## Steps

### 1. Download the template

**Admin → Completed Semesters.** Choose the batch, academic year and semester, then **Download template**.

The template is already filled in:

- **Subjects** from the subject catalogue for that year and semester, or from the saved semester if it already exists.
- **Results** and **Attendance** with every student of the batch and the subjects of their branch, with Grade and attendance left blank.
- If the semester was imported before, the saved grades, attendance and remedial attempts are filled in too, so you can correct and upload again.

### 2. Fill it in

| Sheet | One row per | Columns |
| ----- | ----------- | ------- |
| Semester | (do not edit) | Template, version, batch, year, semester, semester ID, calendar |
| Subjects | subject and branch | Branch, Subject Code, Subject Name, Subject Type, Credits |
| Results | student and subject | Student ID, Student Name, Branch, Subject Code, **Grade** |
| Attendance | student and subject | Student ID, Student Name, Branch, Subject Code, **Total Classes**, **Attended Classes** |
| Remedials | extra attempt | Student ID, Subject Code, Attempt, Grade, Pass Date |

- **Branch** is CSE, ECE, EEE, CIVIL, MECH, AIML, BS&H or ALL. Use ALL for a subject every branch takes.
- **Subject Type** is CORE, ELECTIVE, OPEN_ELECTIVE or PE.
- **Grade** is EX, A, B, C, D, E or R, or a number from 0 to 10. Leave it blank when the student did not take the subject. Blank rows are skipped.
- **Attendance** needs both numbers as whole numbers, and Attended cannot exceed Total. Leave both blank to skip.
- **Remedials:** Attempt 2 is the first remedial, 3 the next. The original failed grade stays on record and the latest attempt counts for CGPA. Each remedial needs a first-attempt result for the same student and subject.
- **Credits drive CGPA.** If a subject code already exists in the catalogue with different credits, the file is rejected. Fix the sheet or edit the catalogue first.

### 3. Check the file

Upload the file and choose **Check file**. Nothing is saved. The screen shows what would be imported (students, registrations, results, attendance, remedials) and lists every problem with its sheet and row.

### 4. Import

When the check is clean, choose **Import semester**. It is enabled only for the exact file that passed the check.

The import is safe to repeat. Uploading the same file again changes nothing, and uploading a corrected file updates the rows that changed. It never creates duplicates.

## What gets created

- The semester `O21-E3-SEM-1`, marked closed so students cannot register.
- Any subject not yet in the catalogue, and the branch allocations.
- A registration for every student and subject that has a result or attendance row.
- Results (attempt 1), remedial attempts, and attendance, all tagged with the workbook's **batch**.

## Why a file is rejected

The importer accepts only the UniZ template. These are rejected before any row is read:

| Problem | Message starts with |
| ------- | ------------------- |
| CSV, `.xls`, or a file that is not a workbook | "Only the .xlsx..." / "not a readable .xlsx" |
| A sheet missing, renamed or added | "missing sheet" / "Unexpected sheet" |
| Edited or missing template marker, or older template version | "Not a UniZ completed-semester template" |
| Semester sheet edited (ID or calendar does not match) | "Semester ID must be..." |
| Header cells renamed, reordered, or extra columns | "Header row must be exactly..." |

Row problems are listed with the sheet and row number: unknown student, a student in a different batch, a subject not on the Subjects sheet, a bad grade, duplicate rows, attended greater than total, remedial without a first attempt, and credits that disagree with the catalogue.

## Direct edits

The [database browser](/admin/database) can fix a single value. For anything more than a few rows, change the workbook and upload it again, so the change is checked and repeatable.

See also: [API reference](/api/academics/completed-semesters), [Roles](/roles).
