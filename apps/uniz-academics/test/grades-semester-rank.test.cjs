const test = require("node:test");
const assert = require("node:assert/strict");

const {
  semesterRank,
  matchesSemesterSelection,
  summarizeGrades,
} = require("../dist/utils/grades.util");

test("academic-year semester ids map onto the E1..E4 timeline", () => {
  assert.equal(semesterRank("AY-2026-27-O21-SEM-1"), 6); // E4 SEM-1
  assert.equal(semesterRank("AY-2026-27-O22-SEM-1"), 4); // E3 SEM-1
  assert.equal(semesterRank("AY-2026-27-O23-SEM-1"), 2); // E2 SEM-1
  assert.equal(semesterRank("O21-E3-SEM-2"), 5);
  assert.equal(semesterRank("not-a-semester"), null);
});

test("an AY semester only appears under its own year", () => {
  const id = "AY-2026-27-O21-SEM-1";
  assert.equal(matchesSemesterSelection(id, "E4", "SEM-1"), true);
  for (const year of ["E1", "E2", "E3"]) {
    assert.equal(matchesSemesterSelection(id, year, "SEM-1"), false);
  }
  assert.equal(matchesSemesterSelection(id, "E4", "SEM-2"), false);
});

test("a remedial pass under another subject id clears the backlog", () => {
  const row = (subjectId, points, attemptNumber, semesterId = "O21-E1-SEM-2") => ({
    semesterId,
    subjectId,
    grade: points,
    attemptNumber,
    subject: { code: "23EC1203", credits: 3 },
  });
  const summary = summarizeGrades([
    row("HIST-23EC1203", 0, 1),
    row("23EC1203", 6, 2, "O21-E4-SEM-1"),
  ]);
  assert.equal(summary.totalBacklogs, 0);
  assert.equal(summary.effectiveGrades.length, 1);
  assert.equal(summary.effectiveGrades[0].grade, 6);
  assert.equal(summary.effectiveGrades[0].semesterId, "O21-E1-SEM-2");
});

test("AY semester gets its own SGPA and counts toward CGPA", () => {
  const grade = (semesterId, subjectId, points) => ({
    semesterId,
    subjectId,
    grade: points,
    attemptNumber: 1,
    subject: { credits: 3 },
  });
  const grades = [
    grade("O21-E3-SEM-2", "a", 8),
    grade("AY-2026-27-O21-SEM-1", "b", 10),
  ];
  const summary = summarizeGrades(grades, 6);
  assert.equal(summary.gpaBySemester["AY-2026-27-O21-SEM-1"].gpa, 10);
  assert.equal(summary.cgpa, 9);
});
