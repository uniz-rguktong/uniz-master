-- Move live curriculum links for Summer Internship to E4-SEM-1.
-- The previous catalog migration intentionally preserved referenced subjects;
-- this migration repairs the semester links that make them available to
-- registration and current-semester views.
DO $$
DECLARE
  target_semester_id TEXT;
  source_subject RECORD;
  target_subject_id TEXT;
BEGIN
  SELECT id
  INTO target_semester_id
  FROM "AcademicSemester"
  WHERE UPPER(id) = 'E4-SEM-1'
     OR UPPER(id) LIKE '%-E4-SEM-1'
  ORDER BY CASE WHEN UPPER(id) = 'E4-SEM-1' THEN 0 ELSE 1 END, id
  LIMIT 1;

  IF target_semester_id IS NULL THEN
    target_semester_id := 'E4-SEM-1';
    INSERT INTO "AcademicSemester" ("id", "name", "academicYear")
    VALUES ('E4-SEM-1', 'E4 SEM-1', 'E4')
    ON CONFLICT ("id") DO NOTHING;
  END IF;

  FOR source_subject IN
    SELECT id, code, name, department, semester
    FROM "Subject"
    WHERE LOWER(TRIM(name)) IN ('summer internship', 'summer internship project')
  LOOP
    target_subject_id := source_subject.id;

    SELECT id
    INTO target_subject_id
    FROM "Subject"
    WHERE LOWER(TRIM(name)) = LOWER(TRIM(source_subject.name))
      AND UPPER(department) = UPPER(source_subject.department)
      AND (
        UPPER(semester) = 'E4-SEM-1'
        OR UPPER(code) LIKE '%E4S1%'
      )
    ORDER BY id
    LIMIT 1;

    IF target_subject_id IS NULL THEN
      target_subject_id := source_subject.id;
    END IF;

    -- Remove only exact destination duplicates before changing the unique-key
    -- columns. This preserves the destination row and avoids destructive
    -- changes to unrelated subjects.
    DELETE FROM "BranchAllocation" old_row
    WHERE old_row."subjectId" = source_subject.id
      AND UPPER(old_row."semesterId") LIKE '%E3-SEM-2'
      AND EXISTS (
        SELECT 1
        FROM "BranchAllocation" destination
        WHERE destination."branch" = old_row."branch"
          AND destination."subjectId" = target_subject_id
          AND destination."semesterId" = target_semester_id
      );

    UPDATE "BranchAllocation"
    SET "subjectId" = target_subject_id,
        "semesterId" = target_semester_id
    WHERE "subjectId" = source_subject.id
      AND UPPER("semesterId") LIKE '%E3-SEM-2';

    DELETE FROM "Registration" old_row
    WHERE old_row."subjectId" = source_subject.id
      AND UPPER(old_row."semesterId") LIKE '%E3-SEM-2'
      AND EXISTS (
        SELECT 1
        FROM "Registration" destination
        WHERE destination."studentId" = old_row."studentId"
          AND destination."subjectId" = target_subject_id
          AND destination."semesterId" = target_semester_id
      );

    UPDATE "Registration"
    SET "subjectId" = target_subject_id,
        "semesterId" = target_semester_id
    WHERE "subjectId" = source_subject.id
      AND UPPER("semesterId") LIKE '%E3-SEM-2';

    DELETE FROM "Attendance" old_row
    WHERE old_row."subjectId" = source_subject.id
      AND UPPER(old_row."semesterId") LIKE '%E3-SEM-2'
      AND EXISTS (
        SELECT 1
        FROM "Attendance" destination
        WHERE destination."studentId" = old_row."studentId"
          AND destination."subjectId" = target_subject_id
          AND destination."semesterId" = target_semester_id
      );

    UPDATE "Attendance"
    SET "subjectId" = target_subject_id,
        "semesterId" = target_semester_id
    WHERE "subjectId" = source_subject.id
      AND UPPER("semesterId") LIKE '%E3-SEM-2';
  END LOOP;
END $$;
