import { describe, expect, it } from "vitest";
import { isSubjectForYear } from "../src/utils/subjectFilter";

describe("isSubjectForYear", () => {
  it("keeps an imported subject whose code has no year", () => {
    expect(isSubjectForYear({ code: "23CS1101", semester: "E1-SEM-1" }, "E1")).toBe(true);
  });

  it("keeps a seeded subject whose year is only in the code", () => {
    expect(isSubjectForYear({ code: "CSE-E1-SEM-1-01", semester: "SEM-1" }, "E1")).toBe(true);
  });

  it("drops another year's subject", () => {
    expect(isSubjectForYear({ code: "23CS2101", semester: "E2-SEM-1" }, "E1")).toBe(false);
  });
});
