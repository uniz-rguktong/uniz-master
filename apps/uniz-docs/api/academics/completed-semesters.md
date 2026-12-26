---
title: "Completed semesters"
description: "Download the prefilled completed-semester workbook and import it with a check-only or apply call."
---

Both routes require a signed-in `webadmin`, `coe`, `director` or `results_editor`. Other roles get `403`.

## Download the template

```bash
GET https://api-uniz.rguktong.in/api/v1/academics/semester/completed/template?batch=O21&year=E3&semester=SEM-1
Authorization: Bearer <token>
```

Returns an `.xlsx` workbook prefilled with the catalogue subjects, the batch roster and anything already saved for `O21-E3-SEM-1`. `batch` is a letter and two digits, `year` is `E1` to `E4`, `semester` is `SEM-1` or `SEM-2`; otherwise `400`.

## Import

```bash
POST https://api-uniz.rguktong.in/api/v1/academics/semester/completed/import
Authorization: Bearer <token>
Content-Type: multipart/form-data

file=<template.xlsx>
dryRun=true
```

- `dryRun=true` checks and reports without saving. It returns `200` with `ok: true` or `ok: false`.
- `dryRun` omitted or `false` applies the file. Any error returns `400` and nothing is saved.
- Only `.xlsx` is accepted, and only the UniZ template.

### Check response

```json
{
  "dryRun": true,
  "ok": false,
  "error": "The file needs fixes before it can be imported.",
  "summary": { "semesterId": "O21-E3-SEM-1", "students": 851, "grades": 6808, "attendance": 6808, "remedials": 12 },
  "errors": [
    { "sheet": "Results", "row": 14, "message": "Grade \"Z\" must be EX, A, B, C, D, E, R or a number 0-10." }
  ],
  "errorCount": 1,
  "warnings": []
}
```

`errors` lists up to 500 entries and `warnings` up to 200. `errorCount` is the full count.

### Applied response (`201`)

```json
{
  "ok": true,
  "semesterId": "O21-E3-SEM-1",
  "created": { "subjects": 0, "registrations": 6808, "grades": 6808, "attendance": 6808, "remedials": 12 },
  "updated": { "grades": 0, "attendance": 0, "remedials": 0 }
}
```

Importing the same file again returns zeros in both blocks. The import runs in one transaction, so a failure changes nothing.

How to use it from the portal: [Completed semesters](/admin/completed-semesters).
