import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CalendarCheck,
  Check,
  ClipboardCheck,
  GraduationCap,
  LifeBuoy,
} from "lucide-react";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { STUDENT_HOME_SUMMARY } from "../../../api/endpoints";
import {
  InlineRetry,
  ListSkeleton,
  OverviewBusy,
  OverviewLink,
  OverviewStat,
  OverviewTextButton,
  SectionHead,
  StatGrid,
  StatSkeleton,
  overviewCardClass,
} from "@/components/ui/overview";

type HomeSummary = {
  cgpa: number | null;
  backlogs: number;
  attendancePct: number | null;
  latestSemester: string | null;
  latestSgpa: number | null;
  latestResults: { subject: string; grade: number }[];
  trend?: {
    semesterId: string;
    label: string;
    sgpa: number | null;
    cgpa: number | null;
    attendancePct: number | null;
    inProgress: boolean;
  }[];
  registration: {
    label: string;
    detail: string;
    registered: boolean;
    empty: boolean;
  };
  notifications: {
    id: string;
    title: string;
    content: string;
    createdAt: string;
  }[];
  partial: {
    attendance: boolean;
    results: boolean;
    registration: boolean;
  };
};

const SemesterTrendCharts = lazy(() => import("./SemesterTrendCharts"));

const MIN_ATTENDANCE = 75;

/** RGUKT letter grade for a 10-point grade value. */
function gradeLetter(grade: number) {
  if (grade >= 10) return "Ex";
  if (grade >= 9) return "A";
  if (grade >= 8) return "B";
  if (grade >= 7) return "C";
  if (grade >= 6) return "D";
  if (grade >= 5) return "E";
  return "F";
}

function gradeTone(grade: number) {
  if (grade >= 9) return "var(--success)";
  if (grade >= 7) return "var(--navy-600)";
  if (grade >= 5) return "var(--warning)";
  return "var(--error)";
}

function RingGauge({
  value,
  max,
  display,
  label,
  note,
  low = false,
}: {
  value: number | null;
  max: number;
  display: string;
  label: string;
  note?: string;
  low?: boolean;
}) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const ratio = value === null ? 0 : Math.max(0, Math.min(1, value / max));
  return (
    <div className="flex min-w-0 flex-col items-center text-center">
      <div className="relative aspect-square w-full max-w-[150px]">
        <svg
          viewBox="0 0 120 120"
          className="h-full w-full -rotate-90"
          aria-hidden
        >
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            strokeWidth="9"
            stroke="var(--navy-700)"
          />
          {ratio > 0 ? (
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              strokeWidth="9"
              strokeLinecap="round"
              stroke={low ? "var(--warning)" : "var(--white)"}
              strokeDasharray={`${circumference * ratio} ${circumference}`}
            />
          ) : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-sans text-[clamp(1.25rem,5vw,1.75rem)] font-semibold leading-none tabular-nums text-white">
            {display}
          </span>
        </div>
      </div>
      <p className="mt-2 text-dense font-medium text-white">{label}</p>
      {note ? (
        <p className={cn("text-small", low ? "text-white" : "text-navy-300")}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

const quickActions = [
  {
    to: "/student/attendance",
    label: "Attendance",
    hint: "Subject-wise",
    icon: CalendarCheck,
  },
  {
    to: "/student/gradehub",
    label: "Results",
    hint: "Grades, SGPA",
    icon: GraduationCap,
  },
  {
    to: "/student/registration",
    label: "Registration",
    hint: "Subjects",
    icon: ClipboardCheck,
  },
  {
    to: "/student/notifications",
    label: "Notices",
    hint: "Campus news",
    icon: Bell,
  },
  {
    to: "/student/help",
    label: "Help",
    hint: "Guides",
    icon: LifeBuoy,
  },
];

function formatWhen(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export default function StudentHomeOverview() {
  const [data, setData] = useState<HomeSummary | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const dataRef = useRef<HomeSummary | null>(null);
  const statusRef = useRef(status);
  dataRef.current = data;
  statusRef.current = status;

  useEffect(() => {
    const token = (localStorage.getItem("student_token") || "").replace(
      /"/g,
      "",
    );
    if (!token) {
      setStatus("error");
      setRetrying(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let live = true;
    const keepVisible =
      dataRef.current != null || statusRef.current === "error";
    if (!keepVisible) setStatus("loading");
    fetch(STUDENT_HOME_SUMMARY, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !json.data) {
          throw new Error(json?.message || "failed");
        }
        if (!live) return;
        setData(json.data);
        setStatus("ready");
        setRetrying(false);
      })
      .catch(() => {
        if (!live) return;
        if (!dataRef.current) setStatus("error");
        setRetrying(false);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt]);

  const retry = () => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  };

  if (status === "loading") {
    return (
      <OverviewBusy>
        <Skeleton className="h-[260px] w-full rounded-xl min-[821px]:h-[240px]" />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(136px,1fr))] gap-3 min-[821px]:gap-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <StatSkeleton key={index} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 min-[821px]:grid-cols-2">
          <ListSkeleton rows={4} />
          <ListSkeleton rows={4} />
        </div>
        <div className="grid grid-cols-1 gap-6 min-[1100px]:grid-cols-12">
          <div className="min-[1100px]:col-span-7">
            <ListSkeleton rows={5} />
          </div>
          <div className="min-[1100px]:col-span-5">
            <ListSkeleton rows={3} />
          </div>
        </div>
      </OverviewBusy>
    );
  }

  if (status === "error" || !data) {
    return (
      <InlineRetry
        title="Overview didn't load"
        body="Attendance, results and registration are unavailable right now. Your profile is below."
        onRetry={retry}
        busy={retrying}
      />
    );
  }

  const trend = data.trend ?? [];
  const graded = trend.filter((point) => point.sgpa !== null);
  const lastGraded = graded[graded.length - 1];
  const prevGraded = graded[graded.length - 2];
  const sgpaDelta =
    lastGraded && prevGraded
      ? (lastGraded.sgpa as number) - (prevGraded.sgpa as number)
      : null;
  const best = graded.reduce<(typeof graded)[number] | null>(
    (top, point) =>
      !top || (point.sgpa as number) > (top.sgpa as number) ? point : top,
    null,
  );

  const attendancePartial = data.partial.attendance;
  const attendancePct = attendancePartial ? null : data.attendancePct;
  const attendanceLow =
    attendancePct !== null && attendancePct < MIN_ATTENDANCE;
  const cgpa =
    data.cgpa === null || data.cgpa === undefined ? null : Number(data.cgpa);

  const reg = data.registration;
  const regTone = reg.registered
    ? "success"
    : reg.empty
      ? "neutral"
      : "warning";
  const regPill =
    regTone === "success" ? "bg-white/15 text-white" : "bg-white/10 text-white";

  const hero = (
    <section className="overflow-hidden rounded-xl bg-navy-900 text-white">
      <div className="grid gap-6 p-5 min-[640px]:p-7 min-[821px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] min-[821px]:items-center min-[821px]:gap-10 min-[821px]:p-9">
        <div className="min-w-0">
          <p className="text-small font-medium uppercase tracking-[0.08em] text-navy-300">
            Current semester
          </p>
          <h2 className="mt-2 break-words font-serif text-[clamp(1.5rem,4.2vw,2.25rem)] font-normal leading-[1.15] tracking-[-0.01em]">
            {data.partial.registration
              ? "Semester unavailable"
              : reg.semesterName || "No semester open"}
          </h2>
          {data.partial.registration ? (
            <button
              type="button"
              onClick={retry}
              disabled={retrying}
              className="mt-4 inline-flex min-h-11 items-center rounded-full bg-white px-5 text-dense font-semibold text-navy-900 hover:bg-navy-100 disabled:opacity-60"
            >
              {retrying ? "Trying again…" : "Try again"}
            </button>
          ) : (
            <>
              <span
                className={cn(
                  "mt-3 inline-flex min-h-7 items-center gap-1.5 rounded-full px-3 text-small font-medium",
                  regPill,
                )}
              >
                {regTone === "success" ? (
                  <Check size={14} strokeWidth={2} aria-hidden />
                ) : (
                  <AlertTriangle size={14} strokeWidth={1.75} aria-hidden />
                )}
                {reg.registered ? "Registered" : reg.label}
              </span>
              <p className="mt-3 max-w-[46ch] text-body text-navy-300">
                {reg.detail}
              </p>
              <Link
                to="/student/registration"
                className="mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white px-5 text-dense font-semibold text-navy-900 transition-colors hover:bg-navy-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                View registration
                <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden />
              </Link>
            </>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 min-[821px]:gap-6">
          <RingGauge
            value={cgpa}
            max={10}
            display={cgpa === null ? "—" : cgpa.toFixed(2)}
            label="CGPA"
            note={cgpa === null ? "After results" : "out of 10"}
          />
          <RingGauge
            value={attendancePct}
            max={100}
            display={
              attendancePct === null ? "—" : `${attendancePct.toFixed(1)}%`
            }
            label="Attendance"
            note={
              attendancePartial
                ? "Couldn't load"
                : attendancePct === null
                  ? "None uploaded yet"
                  : attendanceLow
                    ? `Below ${MIN_ATTENDANCE}%`
                    : `${MIN_ATTENDANCE}% minimum`
            }
            low={attendanceLow}
          />
        </div>
      </div>
    </section>
  );

  const kpis = (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(136px,1fr))] gap-3 min-[821px]:gap-4">
      <OverviewStat
        label="Latest SGPA"
        value={
          data.latestSgpa === null || data.latestSgpa === undefined
            ? "—"
            : Number(data.latestSgpa).toFixed(2)
        }
        line={
          data.latestSgpa === null || data.latestSgpa === undefined
            ? "After results"
            : sgpaDelta === null || Math.abs(sgpaDelta) < 0.005
              ? data.latestSemester || "Latest semester"
              : `${sgpaDelta > 0 ? "▲" : "▼"} ${Math.abs(sgpaDelta).toFixed(2)} vs last sem`
        }
        status={sgpaDelta !== null && sgpaDelta > 0.005 ? "success" : undefined}
      />
      <OverviewStat
        label="Best semester"
        value={best ? (best.sgpa as number).toFixed(2) : "—"}
        line={best ? best.label : "After results"}
      />
      <OverviewStat
        label="Semesters graded"
        value={String(graded.length)}
        line={graded.length === 1 ? "1 semester" : "Completed so far"}
      />
      <OverviewStat
        label="Backlogs"
        value={String(data.backlogs ?? 0)}
        line={data.backlogs > 0 ? "Clear before next sem" : "None"}
        status={data.backlogs > 0 ? "warning" : "success"}
      />
    </div>
  );

  const actions = (
    <nav aria-label="Quick links">
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {quickActions.map(({ to, label, hint, icon: Icon }) => (
          <li key={to} className="min-w-0">
            <Link
              to={to}
              className="group flex min-h-[72px] flex-col items-start gap-2 min-[480px]:flex-row min-[480px]:items-center min-[480px]:gap-3 rounded-lg border border-border bg-tile p-3 transition-colors hover:border-border-strong hover:bg-selected focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-selected text-accent">
                <Icon size={20} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block break-words text-dense font-semibold text-head">
                  {label}
                </span>
                <span className="block text-small leading-snug text-text-3">
                  {hint}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  const results = (
    <section className={overviewCardClass}>
      <SectionHead
        title="Latest results"
        sub={
          [
            data.latestSemester,
            data.latestSgpa !== null && data.latestSgpa !== undefined
              ? `SGPA ${Number(data.latestSgpa).toFixed(2)}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined
        }
        action={
          data.latestResults.length > 0 ? (
            <OverviewLink to="/student/gradehub">All results</OverviewLink>
          ) : null
        }
      />
      {data.partial.results ? (
        <div className="flex flex-wrap items-center gap-x-1 text-body text-text-2">
          <span>Results didn&apos;t load.</span>
          <OverviewTextButton onClick={retry} busy={retrying} chevron={false}>
            {retrying ? "Trying again…" : "Try again"}
          </OverviewTextButton>
        </div>
      ) : data.latestResults.length === 0 ? (
        <p className="text-body text-text-2">
          No results published yet. They appear here once the exam cell
          publishes them.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {data.latestResults.map((row, index) => {
            const grade = Number(row.grade);
            const tone = gradeTone(grade);
            return (
              <li
                key={`${row.subject}-${index}`}
                className="flex items-center justify-between gap-3 py-3 first:pt-1"
              >
                <span className="min-w-0 break-words text-body text-head">
                  {row.subject}
                </span>
                <span
                  className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-small font-semibold tabular-nums"
                  style={{
                    color: tone,
                    backgroundColor: `color-mix(in srgb, ${tone} 10%, var(--surface))`,
                  }}
                >
                  {gradeLetter(grade)}
                  <span className="font-normal opacity-80">
                    {grade.toFixed(1)}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const notices = (
    <section className={overviewCardClass}>
      <SectionHead
        title="Notices"
        action={
          <OverviewLink to="/student/notifications">All notices</OverviewLink>
        }
      />
      {data.notifications.length === 0 ? (
        <p className="text-body text-text-2">No campus notices right now.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.notifications.slice(0, 4).map((notice) => (
            <li key={notice.id} className="flex gap-3 py-3 first:pt-1">
              <span
                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent"
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="text-body font-medium text-head [overflow-wrap:anywhere]">
                  {notice.title}
                </p>
                {notice.content ? (
                  <p className="mt-0.5 line-clamp-2 text-dense text-text-2 [overflow-wrap:anywhere]">
                    {notice.content}
                  </p>
                ) : null}
                {notice.createdAt ? (
                  <p className="mt-1 text-small text-text-3">
                    {formatWhen(notice.createdAt)}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="min-w-0 space-y-6 min-[821px]:space-y-8">
      {hero}
      {kpis}
      {trend.length > 0 ? (
        <Suspense
          fallback={
            <div className="grid grid-cols-1 gap-6 min-[821px]:grid-cols-2">
              <ListSkeleton rows={4} />
              <ListSkeleton rows={4} />
            </div>
          }
        >
          <SemesterTrendCharts trend={trend} />
        </Suspense>
      ) : null}
      {actions}
      <div className="grid grid-cols-1 items-start gap-6 min-[1100px]:grid-cols-12">
        <div className="min-w-0 min-[1100px]:col-span-7">{results}</div>
        <div className="min-w-0 min-[1100px]:col-span-5">{notices}</div>
      </div>
    </div>
  );
}
