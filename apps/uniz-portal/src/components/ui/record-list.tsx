import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Phone-width list for tabular records. Title and detail on the left, one
 * value on the right, an optional footer line. Desktop keeps the Table.
 */
export function RecordList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-border sm:hidden">{children}</ul>;
}

export function RecordRow({
  title,
  sub,
  value,
  tone,
  footer,
}: {
  title: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  tone?: "warning" | "error";
  footer?: ReactNode;
}) {
  return (
    <li className="px-4 py-3.5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-body font-medium leading-6 text-head [overflow-wrap:anywhere]">
            {title}
          </p>
          {sub ? (
            <p className="mt-0.5 text-small leading-[18px] text-text-3">
              {sub}
            </p>
          ) : null}
        </div>
        <p
          className={cn(
            "shrink-0 font-sans text-[18px] font-semibold leading-6 tabular-nums",
            tone === "warning"
              ? "text-warning"
              : tone === "error"
                ? "text-error"
                : "text-head",
          )}
        >
          {value}
        </p>
      </div>
      {footer ? <div className="mt-2.5">{footer}</div> : null}
    </li>
  );
}

/** Thin attendance bar with the minimum marked. */
export function MeterBar({
  percent,
  marker = 75,
}: {
  percent: number;
  marker?: number;
}) {
  const value = Math.max(
    0,
    Math.min(100, Number.isFinite(percent) ? percent : 0),
  );
  const low = value < marker;
  return (
    <div className="relative h-1.5 w-full rounded-full bg-tint" aria-hidden>
      <div
        className={cn(
          "h-full rounded-full",
          low ? "bg-warning" : "bg-navy-600",
        )}
        style={{ width: `${value}%` }}
      />
      <span
        className="absolute -top-[3px] h-3 w-px bg-text-3"
        style={{ left: `${marker}%` }}
      />
    </div>
  );
}
