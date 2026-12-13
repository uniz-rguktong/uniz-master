import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  attendanceTotals,
  classesToTarget,
  isBelowTarget,
} from "../src/lib/attendance-math";

describe("attendanceTotals", () => {
  it("weights the percentage by classes held", () => {
    const totals = attendanceTotals([
      { totalClasses: 60, attendedClasses: 54 },
      { totalClasses: 6, attendedClasses: 0 },
    ]);
    assert.equal(totals.held, 66);
    assert.equal(totals.attended, 54);
    assert.ok(Math.abs((totals.percent ?? 0) - 81.818) < 0.01);
  });

  it("returns null when no classes were held", () => {
    assert.equal(attendanceTotals([]).percent, null);
    assert.equal(
      attendanceTotals([{ totalClasses: 0, attendedClasses: 0 }]).percent,
      null,
    );
  });
});

describe("classesToTarget", () => {
  it("counts classes to attend when below 75%", () => {
    // 10 of 20 is 50%. After 20 more attended: 30 of 40 is 75%.
    assert.deepEqual(classesToTarget({ totalClasses: 20, attendedClasses: 10 }), {
      kind: "attend",
      count: 20,
    });
  });

  it("reaches exactly 75% after the counted classes", () => {
    for (const [held, attended] of [
      [7, 4],
      [33, 20],
      [1, 0],
    ]) {
      const gap = classesToTarget({ totalClasses: held, attendedClasses: attended });
      assert.equal(gap.kind, "attend");
      const n = gap.kind === "attend" ? gap.count : 0;
      assert.ok((attended + n) / (held + n) >= 0.75);
      assert.ok((attended + n - 1) / (held + n - 1) < 0.75);
    }
  });

  it("counts classes the student can miss when at or above 75%", () => {
    // 30 of 32: can miss 8 and still have 30 of 40.
    assert.deepEqual(classesToTarget({ totalClasses: 32, attendedClasses: 30 }), {
      kind: "spare",
      count: 8,
    });
    assert.deepEqual(classesToTarget({ totalClasses: 4, attendedClasses: 3 }), {
      kind: "spare",
      count: 0,
    });
  });

  it("handles no classes and bad input", () => {
    assert.deepEqual(classesToTarget({ totalClasses: 0, attendedClasses: 0 }), {
      kind: "none",
    });
    assert.deepEqual(
      classesToTarget({ totalClasses: Number.NaN, attendedClasses: 3 }),
      { kind: "none" },
    );
  });
});

describe("isBelowTarget", () => {
  it("treats missing values as below", () => {
    assert.equal(isBelowTarget(null), true);
    assert.equal(isBelowTarget(74.9), true);
    assert.equal(isBelowTarget(75), false);
  });
});
