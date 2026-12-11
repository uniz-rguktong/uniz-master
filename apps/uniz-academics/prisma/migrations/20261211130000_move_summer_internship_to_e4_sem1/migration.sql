-- Keep the curriculum catalog aligned with the academic layout:
-- Summer Internship belongs to E4-SEM-1, not E3-SEM-2.
--
-- If an old subject is already referenced by grades or registrations, preserve
-- that historical subject and create the corrected E4 subject alongside it.
-- Otherwise the unused catalog row can be moved in place.
DO $$
DECLARE
  source_subject RECORD;
  target_code TEXT;
BEGIN
  FOR source_subject IN
    SELECT id, code, name, credits, department
    FROM "Subject"
    WHERE LOWER(TRIM(name)) IN ('summer internship', 'summer internship project')
      AND UPPER(semester) = 'E3-SEM-2'
  LOOP
    target_code := regexp_replace(
      source_subject.code,
      'E3S2',
      'E4S1',
      1,
      1,
      'i'
    );

    IF target_code = source_subject.code THEN
      target_code := source_subject.department || '-E4S1-INTERNSHIP';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM "Grade"
      WHERE "subjectId" = source_subject.id
    ) OR EXISTS (
      SELECT 1
      FROM "Registration"
      WHERE "subjectId" = source_subject.id
    ) OR EXISTS (
      SELECT 1
      FROM "BranchAllocation"
      WHERE "subjectId" = source_subject.id
    ) OR EXISTS (
      SELECT 1
      FROM "Attendance"
      WHERE "subjectId" = source_subject.id
    ) THEN
      INSERT INTO "Subject" ("id", "code", "name", "credits", "department", "semester")
      VALUES (
        target_code,
        target_code,
        source_subject.name,
        source_subject.credits,
        source_subject.department,
        'E4-SEM-1'
      )
      ON CONFLICT ("code") DO UPDATE
      SET
        "name" = EXCLUDED."name",
        "credits" = EXCLUDED."credits",
        "department" = EXCLUDED."department",
        "semester" = EXCLUDED."semester";
    ELSE
      UPDATE "Subject"
      SET
        "code" = target_code,
        "semester" = 'E4-SEM-1'
      WHERE "id" = source_subject.id;
    END IF;
  END LOOP;
END $$;
