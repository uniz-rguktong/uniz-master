---
title: "Semester Registration"
description: "How webadmins, deans, and HODs configure semesters, open registration, and track student enrollment."
---

Semester registration in uniZ replaces external spreadsheets for subject enrollment. The full workflow runs inside the admin portal and academics API. "Webadmin" in this workflow means the canonical account only (`webadmin` / `webadmin@rguktong.ac.in`). See [Webadmin workspace](/admin/webadmin).

---

::: tip Semester already over?
Do not use registration for a finished semester. Load it from one Excel workbook with [Completed semesters](/admin/completed-semesters). Students do not register again.
:::

## Who does what

| Role | Responsibilities |
| ---- | ---------------- |
| **Webadmin** | Create semesters, build subject catalog, set registration window (IST), open/close registration, publish with OTP |
| **Dean** | Review and approve branch allocations across departments |
| **HOD** | Review department electives; read-only student list scoped to own branch; registration tracking for department |
| **Director / COE** | Oversight, registration tracking across branches |
| **Student** | Register mandatory + elective subjects during the open window via portal **Register** tab |

---

## Portal workflow (webadmin)

  ### Create semester

Use **Semester Builder** to define name, batch, academic year, subjects, and elective groups. Save as `DRAFT` or submit directly to dean review.

  ### Dean & HOD review

Dean reviews allocations per branch. HOD refines elective names/credits for their department. Status advances through `DEAN_REVIEW` → `HOD_REVIEW` → `APPROVED`.

  ### Set registration window

Configure `registrationStart` and `registrationEnd` in **IST**. Students cannot register outside this window even if status is `REGISTRATION_OPEN`.

  ### Open registration

Advance semester to `REGISTRATION_OPEN`. Students see the **Register** tab in the mobile dock and desktop nav.

  ### Track completion

Semester cards show **Students registered** (distinct student count). Use **Registration tracking** for per-student pending/registered lists with search.

  ### Prepare a batch semester from CSV

Open **Semester subjects** for a draft or Dean-review semester, then use **Download CSV template**. Fill one row per subject allocation, repeating the semester's batch on every row. Upload the CSV and select **Review upload** to check the parsed subject rows and validation errors before saving.

Submitting a valid plan creates or updates subject allocations and sends a draft semester into Dean review. Dean/HOD approval and the normal registration publishing step still apply. This CSV prepares the semester's subject plan; **it does not register students**. Students continue to choose their subjects themselves in the portal's **Register** tab after registration opens. Each batch must have its own semester.

  ### Close registration

Move to `REGISTRATION_CLOSED` when the window ends or manually after the deadline.

---

## Registration window (IST)

Registration open/close times are stored on the semester and interpreted in **Asia/Kolkata**. The student UI and API return clear errors when:

- Status is not `REGISTRATION_OPEN`
- Current time is before `registrationStart`
- Current time is after `registrationEnd`

Students who already registered see a locked state — re-registration is rejected with **409**.

---

## Elective groups

Group electives so students pick exactly N subjects from a set (e.g. one open elective from four options). Configure groups in Semester Builder; the registration API enforces `maxSelections` per group.

---

## Registration publish verification

Publishing a semester directly to students may require email OTP:

1. Request code — sent to the webadmin's registered email
2. Confirm with `POST /academics/semester/:id/publish` and the six-digit code

This verifies the semester-registration publication action. It is separate from
publishing grades/results by email; see [Academics](/admin/academics).

---

## Google Form response import

The academics service has a controlled response-import endpoint, but there is
not a complete response-upload panel in the Semester Builder UI. The route is
`POST /academics/registration/upload` and accepts a workbook, `semesterId`,
optional `branch`, `dryRun`, and `mode`.

Always dry-run first. `mode=replace` is the default and replaces existing
registrations for students represented in the workbook; `mode=skip` leaves
already-registered students unchanged. Treat replace as destructive and review
the preview/errors before applying. See the
[operator handbook](/admin/operator-handbook) for the full step-by-step guide
and database recovery notes.

## API reference

See [Semester Registration API](/api/academics/registration) for full endpoint documentation including:

- `GET /academics/student/available`
- `POST /academics/student/register`
- `GET /academics/registrations/tracking`
- `POST /academics/semester/create`
- `POST /academics/semester/:id/advance`

---

## Seating arrangements

After registration, webadmins can upload exam seating via:

```bash
GET  /academics/seating/template
POST /academics/seating/upload   # multipart Excel
GET  /academics/seating/student  # student view
```

Seating is separate from subject registration but uses the same semester context.
