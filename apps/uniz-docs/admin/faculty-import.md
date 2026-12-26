---
title: "Faculty and staff import"
description: "Create and update staff accounts from one strict Excel template, with a check before anything is saved."
---

Use this to add many staff accounts at once, or to correct names, departments, designations and contacts. Each new person gets a profile and a login.

## Who can use it

`webadmin`, `director` and `coe`. The webadmin account itself can never be created or changed here.

## Steps

### 1. Download the template

**Admin → Faculty Management → Bulk Add → Download template.** The workbook is filled with the current staff, so you can edit rows and upload it again.

### 2. Fill it in

| Column | Rule |
| ------ | ---- |
| Username | Lowercase letters, digits, dot, dash or underscore, starting with a letter (for example `hod_cse`, `ramesh.kumar`). Student IDs are rejected. |
| Name | 2 to 100 characters |
| Email | **Required for a new account.** A mailbox the person can open. The first-login code is sent here. |
| Department | CSE, ECE, EEE, CIVIL, MECH, AIML, BS&H or ALL. A `hod` needs a real department, not ALL. |
| Designation | Optional |
| Role | teacher, faculty, hod, dean, director, coe, ao, swo, dsw, librarian or results_editor |
| Contact | Optional, 10 to 15 digits |

Department and Role have dropdowns in the sheet.

### 3. Check, then import

Upload the file and choose **Check file**. Nothing is saved. You see how many accounts would be created and updated, and every problem with its row. **Import** unlocks only for the exact file that passed.

## What the import does

- **New username:** creates the profile and the login. The starting password is `username@rguktong`, and the person must change it at first login. If the login cannot be created, the profile is removed again and the row is reported. A profile never exists without a login.
- **Existing username:** updates name, department, designation and contact.
- **Role or email of an existing person differs:** the row is rejected. Change those on the [Roles screen](/admin/roles-directory).

## Why a file is rejected

Anything other than the UniZ faculty template is refused before a row is read: CSV or `.xls`, missing or extra sheets, edited template marker, renamed or reordered headers. Row problems include an invalid username, a duplicate username or email, an email that already belongs to someone else, a student username, an unknown department or role, and a missing email on a new account.

See also: [Roles](/roles), [Completed semesters](/admin/completed-semesters).
