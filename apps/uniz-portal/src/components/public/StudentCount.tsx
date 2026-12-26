import { useEffect, useState } from "react";
import { PUBLIC_STUDENT_COUNT } from "@/api/endpoints";

/**
 * Live student count on the portal home. Renders nothing until a real number
 * arrives; the fixed height keeps the page from shifting.
 */
export function StudentCount() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(PUBLIC_STUDENT_COUNT, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setCount(Number(data?.count) || 0))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return (
    <p className="mt-4 min-h-6 text-body text-navy-300">
      {count > 0 ? (
        <>
          Used by{" "}
          <span className="font-semibold tabular-nums text-white">
            {count.toLocaleString("en-IN")}
          </span>{" "}
          {count === 1 ? "student" : "students"} for campus operations
        </>
      ) : null}
    </p>
  );
}
