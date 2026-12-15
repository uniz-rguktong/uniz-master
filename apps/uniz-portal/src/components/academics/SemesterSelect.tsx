import { portalLabelClass, portalSelectClass } from "@/lib/portal-ui";

export const ACADEMIC_YEARS = ["E1", "E2", "E3", "E4"] as const;

/** Years up to and including the student's own year. All years if unknown. */
export function yearsUpTo(currentYear?: string | null) {
  const index = ACADEMIC_YEARS.indexOf(
    (currentYear || "").toUpperCase() as (typeof ACADEMIC_YEARS)[number],
  );
  return index >= 0 ? ACADEMIC_YEARS.slice(0, index + 1) : [...ACADEMIC_YEARS];
}

/**
 * One select for year and semester ("E2 · Semester 1"), in place of two
 * dependent selects. Later years than the student's own are left out.
 */
export function SemesterSelect({
  id,
  year,
  semester,
  currentYear,
  extraYears = [],
  onChange,
  disabled,
}: {
  id: string;
  year: string;
  semester: 1 | 2;
  currentYear?: string | null;
  extraYears?: string[];
  onChange: (year: string, semester: 1 | 2) => void;
  disabled?: boolean;
}) {
  const years = Array.from(new Set([...yearsUpTo(currentYear), ...extraYears]));
  return (
    <div>
      <label className={portalLabelClass} htmlFor={id}>
        Semester
      </label>
      <select
        id={id}
        value={`${year}|${semester}`}
        disabled={disabled}
        onChange={(event) => {
          const [nextYear, nextSem] = event.target.value.split("|");
          onChange(nextYear, nextSem === "2" ? 2 : 1);
        }}
        className={portalSelectClass}
      >
        {years.map((y) => (
          <optgroup key={y} label={y}>
            <option value={`${y}|1`}>{y} · Semester 1</option>
            <option value={`${y}|2`}>{y} · Semester 2</option>
          </optgroup>
        ))}
      </select>
    </div>
  );
}
