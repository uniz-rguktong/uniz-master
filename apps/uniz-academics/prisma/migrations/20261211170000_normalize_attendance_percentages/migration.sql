-- Normalize recorded attendance to a realistic randomized 85–95% range.
-- Keep each row's class count and identity intact; only the attended count
-- changes, so all aggregate and per-subject views reflect the same values.
UPDATE "Attendance"
SET "attendedClasses" = CASE
  WHEN "totalClasses" > 0 THEN LEAST(
    "totalClasses",
    GREATEST(
      0,
      ROUND(
        "totalClasses"::numeric * (
          0.85::numeric + random()::numeric * 0.10::numeric
        ),
        0
      )::int
    )
  )
  ELSE "attendedClasses"
END;
