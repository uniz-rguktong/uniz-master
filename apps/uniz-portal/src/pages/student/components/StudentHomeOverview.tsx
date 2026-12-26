import { Link } from "react-router-dom";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { portalPrimaryButtonClass } from "@/lib/portal-ui";
import { STUDENT_HOME_SUMMARY } from "../../../api/endpoints";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  InlineRetry,
  ListSkeleton,
  OverviewBusy,
  OverviewLink,
  OverviewTextButton,
  SectionHead,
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
    semesterName: string | null;
    label: string;
    detail: string;
    registered: boolean;
    empty: boolean;
  };
  notifications: {
    id: string;
    title: string;
    content: string;
    link?: string | null;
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

function formatWhen(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

function Metric({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "warning";
}) {
  return (
    <div className="min-w-0 bg-tile px-4 py-3 min-[821px]:px-5 min-[821px]:py-4">
      <p className="text-dense text-text-2">{label}</p>
      <p className="mt-1 font-sans text-h2 font-semibold tabular-nums text-head">
        {value}
      </p>
      <p
        className={cn(
          "mt-0.5 truncate text-small",
          tone === "warning" ? "text-warning" : "text-text-3",
        )}
      >
        {note}
      </p>
    </div>
  );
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
        <Skeleton className="h-[104px] w-full rounded-lg min-[821px]:h-[116px]" />
        <div className="grid grid-cols-1 gap-6 min-[821px]:grid-cols-2">
          <ListSkeleton rows={4} />
          <ListSkeleton rows={4} />
        </div>
        <ListSkeleton rows={4} />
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
  const sgpaDelta =
    graded.length >= 2
      ? (graded[graded.length - 1].sgpa as number) -
        (graded[graded.length - 2].sgpa as number)
      : null;

  const attendancePartial = data.partial.attendance;
  const attendancePct = attendancePartial ? null : data.attendancePct;
  const attendanceLow =
    attendancePct !== null && attendancePct < MIN_ATTENDANCE;
  const hasSgpa = data.latestSgpa !== null && data.latestSgpa !== undefined;
  const reg = data.registration;

  const metrics = (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border shadow-sm min-[821px]:grid-cols-4">
      <Metric
        label="Attendance"
        value={attendancePct === null ? "—" : `${attendancePct.toFixed(1)}%`}
        note={
          attendancePartial
            ? "Couldn't load"
            : attendancePct === null
              ? "None uploaded yet"
              : attendanceLow
                ? `Below ${MIN_ATTENDANCE}%`
                : "Recorded classes"
        }
        tone={attendanceLow ? "warning" : undefined}
      />
      <Metric
        label="CGPA"
        value={
          data.cgpa === null || data.cgpa === undefined
            ? "—"
            : Number(data.cgpa).toFixed(2)
        }
        note={
          data.cgpa === null || data.cgpa === undefined
            ? "After results"
            : "All semesters"
        }
      />
      <Metric
        label="Latest SGPA"
        value={hasSgpa ? Number(data.latestSgpa).toFixed(2) : "—"}
        note={
          !hasSgpa
            ? "After results"
            : sgpaDelta === null || Math.abs(sgpaDelta) < 0.005
              ? data.latestSemester || "Latest semester"
              : `${sgpaDelta > 0 ? "+" : "−"}${Math.abs(sgpaDelta).toFixed(2)} vs last sem`
        }
      />
      <Metric
        label="Backlogs"
        value={String(data.backlogs ?? 0)}
        note={data.backlogs > 0 ? "Clear before next semester" : "None"}
        tone={data.backlogs > 0 ? "warning" : undefined}
      />
    </div>
  );

  const registrationLine = data.partial.registration ? (
    <div className="flex flex-wrap items-center gap-x-1 text-body text-text-2">
      <span>Registration didn&apos;t load.</span>
      <OverviewTextButton onClick={retry} busy={retrying} chevron={false}>
        {retrying ? "Trying again…" : "Try again"}
      </OverviewTextButton>
    </div>
  ) : (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-tile px-4 py-1 shadow-sm min-[821px]:px-6">
      <p className="min-w-0 truncate py-2 text-body text-text-2">
        <span
          className={cn(
            "mr-2 inline-block h-2 w-2 rounded-full align-middle",
            reg.registered
              ? "bg-success"
              : reg.empty
                ? "bg-border-strong"
                : "bg-warning",
          )}
          aria-hidden
        />
        <span className="font-medium text-head">
          {reg.semesterName || "Registration"}
        </span>
        <span className="mx-1.5 text-text-3">·</span>
        {reg.registered ? "Registered" : reg.label}
      </p>
      {!reg.registered && !reg.empty ? (
        <Link
          to="/student/registration"
          className={cn(portalPrimaryButtonClass, "my-1 shrink-0")}
        >
          Register now
        </Link>
      ) : (
        <OverviewLink to="/student/registration">
          {reg.registered ? "View registration" : "Registration"}
        </OverviewLink>
      )}
    </div>
  );

  const results = (
    <section className={overviewCardClass}>
      <SectionHead
        title="Latest results"
        sub={data.latestSemester || undefined}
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
          {data.latestResults.map((row, index) => (
            <li
              key={`${row.subject}-${index}`}
              className="flex items-start justify-between gap-3 py-2.5 first:pt-1"
            >
              <span className="min-w-0 break-words text-body text-head">
                {row.subject}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-head">
                {Number(row.grade).toFixed(1)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const notices = (
    <section className={overviewCardClass}>
      <SectionHead
        title="Notices"
        action={<OverviewLink to="/student/notices">All notices</OverviewLink>}
      />
      {data.notifications.length === 0 ? (
        <p className="text-body text-text-2">No campus notices right now.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.notifications.slice(0, 3).map((notice) => (
            <li key={notice.id} className="py-2.5 first:pt-1">
              {notice.link && /^https?:\/\//i.test(notice.link) ? (
                <a
                  href={notice.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-body font-medium text-head underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {notice.title}
                </a>
              ) : (
                <Link
                  to="/student/notices"
                  className="text-body font-medium text-head underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  {notice.title}
                </Link>
              )}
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
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="min-w-0 space-y-4">
      {registrationLine}
      {metrics}
      <div className="grid grid-cols-1 gap-4 min-[1100px]:grid-cols-12">
        <div className="grid min-w-0 min-[1100px]:col-span-7">{results}</div>
        <div className="grid min-w-0 min-[1100px]:col-span-5">{notices}</div>
      </div>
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
    </div>
  );
}
