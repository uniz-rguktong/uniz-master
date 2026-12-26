type CatalogSubject = { code: string; semester?: string | null };

/**
 * A subject's year is saved as "E1-SEM-1". Seeded rows save only "SEM-1" and
 * carry the year in the code ("CSE-E1-SEM-1-01"), so either one counts.
 */
export function isSubjectForYear(subject: CatalogSubject, year: string): boolean {
  const wanted = year.toUpperCase();
  return (
    String(subject.semester || "")
      .toUpperCase()
      .startsWith(`${wanted}-`) ||
    subject.code.toUpperCase().includes(`-${wanted}-`)
  );
}
