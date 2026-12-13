/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Shield,
  ShieldAlert,
  KeyRound,
  Edit3,
  Trash2,
  Loader2,
} from "lucide-react";

import { apiClient } from "../../../api/apiClient";
import { GET_CURRENT_SUBJECTS } from "../../../api/endpoints";
import { enableOutingsAndOutpasses } from "@/config/featureFlags";
import {
  adminPrimaryButtonClass,
  adminGhostButtonClass,
  adminDangerButtonClass,
} from "../../../components/admin/admin-ui";
import { Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";

const SemesterTrendCharts = lazy(
  () => import("../../student/components/SemesterTrendCharts"),
);

interface StudentDashboardProps {
  data: any;
  readOnly?: boolean;
  onSuspendToggle?: (username: string, currentStatus: boolean) => void;
  onResetPassword?: (username: string) => void;
  onDeleteStudent?: (username: string) => void;
  onEditDetails?: (student: any) => void;
  isActionLoading?: boolean;
}

const MIN_ATTENDANCE = 75;

/* ───────────────────────── helpers ───────────────────────── */

function semesterOrder(id: string): {
  key: number;
  label: string;
  full: string;
} {
  const value = String(id || "").toUpperCase();
  const e = value.match(/^(?:([A-Z]\d{2})-)?E(\d+)-SEM-?([12])$/);
  if (e) {
    return {
      key: (Number(e[2]) - 1) * 2 + (Number(e[3]) - 1),
      label: `E${e[2]} · S${e[3]}`,
      full: `E${e[2]} · Semester ${e[3]}${e[1] ? ` (${e[1]})` : ""}`,
    };
  }
  const ay = value.match(/^AY-(\d{4})-(\d{2})-SEM-?([12])$/);
  if (ay) {
    return {
      key: 100 + (Number(ay[1]) - 2000) * 2 + (Number(ay[3]) - 1),
      label: `${ay[1].slice(2)}-${ay[2]} · S${ay[3]}`,
      full: `AY ${ay[1]}-${ay[2]} · Semester ${ay[3]}`,
    };
  }
  return { key: 1000, label: value, full: value };
}

const bySemesterDesc = (a: string, b: string) =>
  semesterOrder(b).key - semesterOrder(a).key;

function fmtDate(value?: string | null, withTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(
    "en-GB",
    withTime
      ? {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }
      : { day: "2-digit", month: "short", year: "numeric" },
  );
}

function age(value?: string | null) {
  if (!value) return null;
  const born = new Date(value);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let years = now.getFullYear() - born.getFullYear();
  const beforeBirthday =
    now.getMonth() < born.getMonth() ||
    (now.getMonth() === born.getMonth() && now.getDate() < born.getDate());
  if (beforeBirthday) years -= 1;
  return years >= 0 && years < 120 ? years : null;
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function clean(value: any): string {
  const text = String(value ?? "").trim();
  return !text ||
    /^n\/?a$/i.test(text) ||
    text === "undefined" ||
    text === "null"
    ? "—"
    : text;
}

function genderLabel(value?: string) {
  if (value === "M") return "Male";
  if (value === "F") return "Female";
  return clean(value);
}

function pctClass(pct: number) {
  return pct < MIN_ATTENDANCE ? "text-warning" : "text-head";
}

/* ───────────────────────── building blocks ───────────────────────── */

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-tile">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 min-[640px]:px-5">
        <h3 className="font-serif text-[18px] font-normal leading-6 tracking-[-0.01em] text-head">
          {title}
        </h3>
        {aside}
      </div>
      <div className="p-4 min-[640px]:p-5">{children}</div>
    </section>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-4 min-[560px]:grid-cols-2">
      {children}
    </dl>
  );
}

function Fact({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cn("min-w-0", wide && "min-[560px]:col-span-2")}>
      <dt className="text-small text-text-3">{label}</dt>
      <dd className="mt-0.5 break-words text-body text-head [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-body text-text-2">{children}</p>;
}

function DataTable({
  head,
  rows,
}: {
  head: { label: string; align?: "right" }[];
  rows: ReactNode[][];
}) {
  return (
    <div className="-mx-4 overflow-x-auto min-[640px]:-mx-5">
      <table className="w-full min-w-[440px] border-collapse text-left text-dense">
        <thead>
          <tr className="border-y border-border bg-surface-2 text-small text-text-3">
            {head.map((cell, index) => (
              <th
                key={cell.label}
                scope="col"
                className={cn(
                  "px-4 py-2 font-medium first:pl-4 min-[640px]:first:pl-5 last:pr-4 min-[640px]:last:pr-5",
                  cell.align === "right" && "text-right",
                  index === 0 && "w-[120px]",
                )}
              >
                {cell.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((cells, rowIndex) => (
            <tr key={rowIndex}>
              {cells.map((cell, index) => (
                <td
                  key={index}
                  className={cn(
                    "px-4 py-2.5 align-top text-head first:pl-4 min-[640px]:first:pl-5 last:pr-4 min-[640px]:last:pr-5",
                    head[index]?.align === "right" && "text-right tabular-nums",
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SemesterBlock({
  title,
  summary,
  children,
  defaultOpen = false,
}: {
  title: string;
  summary: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details
      open={defaultOpen}
      className="group overflow-hidden rounded-lg border border-border bg-tile"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 marker:hidden hover:bg-selected min-[640px]:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate text-body font-medium text-head">
          {title}
        </span>
        <span className="flex shrink-0 items-center gap-3 text-dense tabular-nums text-text-2">
          {summary}
          <span
            aria-hidden
            className="text-text-3 transition-transform group-open:rotate-90"
          >
            ›
          </span>
        </span>
      </summary>
      <div className="border-t border-border px-4 pb-4 pt-0 min-[640px]:px-5">
        {children}
      </div>
    </details>
  );
}

/* ───────────────────────── tabs ───────────────────────── */

function OverviewTab({
  student,
  readOnly,
  onDeleteStudent,
  isActionLoading,
}: {
  student: any;
  readOnly: boolean;
  onDeleteStudent?: (username: string) => void;
  isActionLoading?: boolean;
}) {
  const years = age(student.date_of_birth);
  return (
    <div className="space-y-4">
      <Section title="Personal">
        <Facts>
          <Fact label="Full name" value={clean(student.name)} />
          <Fact label="Student ID" value={clean(student.username)} />
          <Fact label="Institute email" value={clean(student.email)} />
          <Fact label="Phone" value={clean(student.phone_number)} />
          <Fact label="Gender" value={genderLabel(student.gender)} />
          <Fact
            label="Date of birth"
            value={
              student.date_of_birth
                ? `${fmtDate(student.date_of_birth)}${years !== null ? ` · ${years} yrs` : ""}`
                : "—"
            }
          />
          <Fact label="Blood group" value={clean(student.blood_group)} />
          <Fact label="Category" value={clean(student.category)} />
        </Facts>
      </Section>

      <Section title="Enrollment">
        <Facts>
          <Fact label="Branch" value={clean(student.branch)} />
          <Fact label="Batch" value={clean(student.batch)} />
          <Fact label="Year" value={clean(student.year)} />
          <Fact label="Semester" value={clean(student.semester)} />
          <Fact label="Section" value={clean(student.section)} />
          <Fact label="Campus" value={clean(student.campus)} />
          <Fact label="Room number" value={clean(student.roomno)} />
          <Fact
            label="Presence"
            value={student.is_in_campus ? "In campus" : "Outside campus"}
          />
        </Facts>
      </Section>

      <Section title="Family">
        <div className="grid grid-cols-1 gap-8 min-[700px]:grid-cols-2">
          {[
            {
              who: "Father",
              name: student.father_name,
              job: student.father_occupation,
              mail: student.father_email,
              address: student.father_address,
            },
            {
              who: "Mother",
              name: student.mother_name,
              job: student.mother_occupation,
              mail: student.mother_email,
              address: student.mother_address,
            },
          ].map((parent) => (
            <div key={parent.who} className="min-w-0 space-y-4">
              <p className="text-dense font-semibold text-head">{parent.who}</p>
              <dl className="space-y-4">
                <Fact label="Name" value={clean(parent.name)} />
                <Fact label="Occupation" value={clean(parent.job)} />
                <Fact label="Email" value={clean(parent.mail)} />
                <Fact label="Address" value={clean(parent.address)} />
              </dl>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Record">
        <Facts>
          <Fact
            label="Account status"
            value={student.is_suspended ? "Suspended" : "Active"}
          />
          <Fact
            label="Pending request"
            value={
              student.has_pending_requests ? "Yes, awaiting action" : "None"
            }
          />
          <Fact
            label="Profile created"
            value={fmtDate(student.created_at, true)}
          />
          <Fact
            label="Last updated"
            value={fmtDate(student.updated_at, true)}
          />
          <Fact label="Profile ID" value={clean(student._id)} wide />
        </Facts>
      </Section>

      {!readOnly && onDeleteStudent ? (
        <Section title="Danger zone">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[46ch] text-body text-text-2">
              Permanently removes the profile, login, grades, attendance and
              request history.
            </p>
            <button
              type="button"
              onClick={() => onDeleteStudent(student.username)}
              disabled={isActionLoading}
              className={adminDangerButtonClass}
            >
              <Trash2 className="h-4 w-4" />
              Delete permanently
            </button>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

function AcademicsTab({ student }: { student: any }) {
  const gpaStats: Record<string, any> = student.gpa_stats || {};
  const attendanceSummary: Record<string, any> =
    student.attendance_summary || {};
  const grades: any[] = Array.isArray(student.grades) ? student.grades : [];

  const trend = useMemo(() => {
    const ids = new Set([
      ...Object.keys(gpaStats),
      ...Object.keys(attendanceSummary),
    ]);
    let points = 0;
    let credits = 0;
    return [...ids]
      .sort((a, b) => semesterOrder(a).key - semesterOrder(b).key)
      .map((id) => {
        const g = gpaStats[id];
        const a = attendanceSummary[id];
        const graded = g && Number(g.credits) > 0;
        if (graded) {
          points += Number(g.gpa) * Number(g.credits);
          credits += Number(g.credits);
        }
        return {
          semesterId: id,
          label: semesterOrder(id).label,
          sgpa: graded ? Number(g.gpa) : null,
          cgpa:
            graded && credits > 0
              ? Math.round((points / credits) * 100) / 100
              : null,
          attendancePct: a && Number(a.total) > 0 ? Number(a.percentage) : null,
          inProgress: !graded,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student.gpa_stats, student.attendance_summary]);

  const bySemester = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const grade of grades) {
      const list = map.get(grade.semesterId) ?? [];
      list.push(grade);
      map.set(grade.semesterId, list);
    }
    return [...map.entries()].sort(([a], [b]) => bySemesterDesc(a, b));
  }, [grades]);

  if (!bySemester.length && !trend.length) {
    return <Empty>No grades have been published for this student yet.</Empty>;
  }

  return (
    <div className="space-y-4">
      {trend.length > 0 ? (
        <Suspense
          fallback={<Skeleton className="h-[300px] w-full rounded-lg" />}
        >
          <SemesterTrendCharts trend={trend} compact />
        </Suspense>
      ) : null}

      <div className="space-y-3">
        {bySemester.map(([semesterId, rows], index) => {
          const stat = gpaStats[semesterId];
          const order = semesterOrder(semesterId);
          return (
            <SemesterBlock
              key={semesterId}
              title={order.full}
              defaultOpen={index === 0}
              summary={
                <>
                  <span>{plural(rows.length, "subject")}</span>
                  {stat ? (
                    <span className="font-semibold text-head">
                      SGPA {Number(stat.gpa).toFixed(2)}
                    </span>
                  ) : null}
                </>
              }
            >
              <DataTable
                head={[
                  { label: "Code" },
                  { label: "Subject" },
                  { label: "Credits", align: "right" },
                  { label: "Attempt", align: "right" },
                  { label: "Grade", align: "right" },
                ]}
                rows={rows.map((grade) => [
                  <span className="whitespace-nowrap tabular-nums">
                    {clean(grade.subject?.code)}
                  </span>,
                  clean(grade.subject?.name),
                  clean(grade.subject?.credits),
                  grade.attemptNumber ?? 1,
                  <span
                    className={cn(
                      "font-semibold",
                      Number(grade.grade) < 5 ? "text-error" : "text-head",
                    )}
                  >
                    {Number(grade.grade).toFixed(1)}
                  </span>,
                ])}
              />
              {stat ? (
                <p className="mt-3 text-small text-text-3">
                  {Number(stat.credits).toFixed(1)} credits ·{" "}
                  {stat.status === "PASSED"
                    ? "Passed"
                    : "Backlog in this semester"}
                </p>
              ) : null}
            </SemesterBlock>
          );
        })}
      </div>
    </div>
  );
}

function AttendanceTab({ student }: { student: any }) {
  const summary: Record<string, any> = student.attendance_summary || {};
  const rows: any[] = Array.isArray(student.attendance)
    ? student.attendance
    : [];

  const grouped = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const row of rows) {
      const list = map.get(row.semesterId) ?? [];
      list.push(row);
      map.set(row.semesterId, list);
    }
    return [...map.entries()].sort(([a], [b]) => bySemesterDesc(a, b));
  }, [rows]);

  if (!grouped.length) {
    return <Empty>No attendance has been recorded for this student yet.</Empty>;
  }

  return (
    <div className="space-y-3">
      {grouped.map(([semesterId, list], index) => {
        const s = summary[semesterId];
        const pct = s ? Number(s.percentage) : null;
        return (
          <SemesterBlock
            key={semesterId}
            title={semesterOrder(semesterId).full}
            defaultOpen={index === 0}
            summary={
              pct !== null ? (
                <span className={cn("font-semibold", pctClass(pct))}>
                  {pct.toFixed(1)}%
                </span>
              ) : null
            }
          >
            <DataTable
              head={[
                { label: "Code" },
                { label: "Subject" },
                { label: "Attended", align: "right" },
                { label: "Total", align: "right" },
                { label: "%", align: "right" },
              ]}
              rows={list.map((row) => {
                const value = Number(row.percentage);
                return [
                  <span className="whitespace-nowrap tabular-nums">
                    {clean(row.subjectCode || row.subject?.code)}
                  </span>,
                  clean(row.subjectName || row.subject?.name),
                  row.attendedClasses,
                  row.totalClasses,
                  <span className={cn("font-semibold", pctClass(value))}>
                    {value.toFixed(1)}
                  </span>,
                ];
              })}
            />
            {s ? (
              <p className="mt-3 text-small text-text-3">
                {s.attended} of {s.total} classes attended
              </p>
            ) : null}
          </SemesterBlock>
        );
      })}
    </div>
  );
}

function RegistrationTab({ studentId }: { studentId: string }) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [semesters, setSemesters] = useState<any[]>([]);

  useEffect(() => {
    let live = true;
    setState("loading");
    apiClient<any>(GET_CURRENT_SUBJECTS(studentId), {}, false)
      .then((res) => {
        if (!live) return;
        if (!res) {
          setState("error");
          return;
        }
        setSemesters(Array.isArray(res.semesters) ? res.semesters : []);
        setState("ready");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [studentId]);

  if (state === "loading")
    return <Skeleton className="h-40 w-full rounded-lg" />;
  if (state === "error")
    return <Empty>Registration history couldn&apos;t be loaded.</Empty>;
  if (!semesters.length) return <Empty>No registrations on record.</Empty>;

  return (
    <div className="space-y-3">
      {semesters.map((semester, index) => {
        const subjects: any[] = semester.subjects ?? [];
        const credits = subjects.reduce(
          (sum, r) => sum + Number(r.subject?.credits || 0),
          0,
        );
        return (
          <SemesterBlock
            key={semester.id}
            title={semesterOrder(semester.id).full}
            defaultOpen={index === 0}
            summary={
              subjects.length ? (
                <>
                  <span>{plural(subjects.length, "subject")}</span>
                  <span className="font-semibold text-head">{credits} cr</span>
                </>
              ) : (
                <span>Not registered</span>
              )
            }
          >
            {subjects.length ? (
              <DataTable
                head={[
                  { label: "Code" },
                  { label: "Subject" },
                  { label: "Credits", align: "right" },
                  { label: "Status", align: "right" },
                ]}
                rows={subjects.map((r) => [
                  <span className="whitespace-nowrap tabular-nums">
                    {clean(r.subject?.code)}
                  </span>,
                  clean(r.subject?.name),
                  clean(r.subject?.credits),
                  clean(
                    String(r.status || "")
                      .replace(/_/g, " ")
                      .toLowerCase(),
                  ),
                ])}
              />
            ) : (
              <p className="pt-3 text-body text-text-2">
                No subjects registered for {semester.name}.
              </p>
            )}
          </SemesterBlock>
        );
      })}
    </div>
  );
}

function RequestsTab({ student }: { student: any }) {
  const history: any[] = Array.isArray(student.outpass_history)
    ? student.outpass_history
    : [];
  if (!history.length) return <Empty>No outing or outpass requests.</Empty>;
  return (
    <Section title="Outing and outpass history">
      <DataTable
        head={[
          { label: "Type" },
          { label: "Reason" },
          { label: "From" },
          { label: "To" },
          { label: "Status", align: "right" },
        ]}
        rows={history.map((item) => [
          <span className="capitalize">{item.type}</span>,
          clean(item.reason),
          fmtDate(item.fromDay || item.fromTime, true),
          fmtDate(item.toDay || item.toTime, true),
          item.isApproved
            ? "Approved"
            : item.isRejected
              ? "Rejected"
              : item.isExpired
                ? "Expired"
                : "Pending",
        ])}
      />
    </Section>
  );
}

/* ───────────────────────── main ───────────────────────── */

export default function StudentDashboard({
  data,
  readOnly = false,
  onSuspendToggle,
  onResetPassword,
  onDeleteStudent,
  onEditDetails,
  isActionLoading,
}: StudentDashboardProps) {
  const student = data;
  const [tab, setTab] = useState("overview");
  if (!student) return null;

  const totals = Object.values(student.attendance_summary || {}).reduce<{
    attended: number;
    total: number;
  }>(
    (acc, row: any) => ({
      attended: acc.attended + Number(row?.attended || 0),
      total: acc.total + Number(row?.total || 0),
    }),
    { attended: 0, total: 0 },
  );
  const attendancePct =
    totals.total > 0 ? (totals.attended / totals.total) * 100 : null;
  const earnedCredits = Object.values(student.gpa_stats || {}).reduce<number>(
    (sum, row: any) => sum + Number(row?.credits || 0),
    0,
  );
  const cgpa = Number(student.cgpa);
  const backlogs = Number(student.total_backlogs || 0);
  const hasCgpa = Number.isFinite(cgpa) && cgpa > 0;

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "academics", label: "Academics" },
    { id: "attendance", label: "Attendance" },
    { id: "registration", label: "Registration" },
    ...(enableOutingsAndOutpasses
      ? [{ id: "requests", label: "Requests" }]
      : []),
  ];

  return (
    <div className="space-y-5 pb-10 font-sans">
      <div className="flex min-w-0 items-center gap-4">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-border bg-tint">
          {student.profile_url ? (
            <img
              src={student.profile_url}
              alt={student.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center font-serif text-h2 text-head">
              {(student.name || "S")[0]}
            </span>
          )}
          {isActionLoading ? (
            <div className="absolute inset-0 animate-pulse bg-tint" />
          ) : null}
        </div>
        <div className="min-w-0">
          <h2 className="break-words font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head">
            {student.name}
          </h2>
          <p className="mt-0.5 text-dense text-text-2">
            {[student.username, student.branch, student.year, student.batch]
              .filter(Boolean)
              .join(" · ") || "—"}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={student.is_suspended ? "error" : "success"}>
              {student.is_suspended ? "Suspended" : "Active"}
            </Badge>
            <Badge tone="neutral">
              {student.is_in_campus ? "In campus" : "Outside campus"}
            </Badge>
            {student.has_pending_requests ? (
              <Badge tone="warning">Pending request</Badge>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border min-[560px]:grid-cols-4">
        {[
          {
            label: "CGPA",
            value: hasCgpa ? cgpa.toFixed(2) : "—",
            note: hasCgpa ? "All semesters" : "No results",
          },
          {
            label: "Attendance",
            value:
              attendancePct === null ? "—" : `${attendancePct.toFixed(1)}%`,
            note:
              attendancePct === null
                ? "None recorded"
                : attendancePct < MIN_ATTENDANCE
                  ? `Below ${MIN_ATTENDANCE}%`
                  : `${totals.attended}/${totals.total} classes`,
            warn: attendancePct !== null && attendancePct < MIN_ATTENDANCE,
          },
          {
            label: "Backlogs",
            value: String(backlogs),
            note: backlogs > 0 ? "Needs clearing" : "None",
            warn: backlogs > 0,
          },
          {
            label: "Credits earned",
            value: earnedCredits ? earnedCredits.toFixed(1) : "—",
            note: "Graded semesters",
          },
        ].map((metric) => (
          <div key={metric.label} className="min-w-0 bg-tile px-4 py-3">
            <p className="text-small text-text-3">{metric.label}</p>
            <p className="mt-0.5 font-sans text-[22px] font-semibold leading-8 tabular-nums text-head">
              {metric.value}
            </p>
            <p
              className={cn(
                "truncate text-small",
                metric.warn ? "text-warning" : "text-text-3",
              )}
            >
              {metric.note}
            </p>
          </div>
        ))}
      </div>

      {!readOnly ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onEditDetails?.(student)}
            className={adminPrimaryButtonClass}
          >
            <Edit3 className="h-4 w-4" />
            Edit profile
          </button>
          <button
            type="button"
            onClick={() => onResetPassword?.(student.username)}
            disabled={isActionLoading}
            className={adminGhostButtonClass}
          >
            <KeyRound className="h-4 w-4" />
            Reset password
          </button>
          <button
            type="button"
            onClick={() =>
              onSuspendToggle?.(student.username, student.is_suspended)
            }
            disabled={isActionLoading}
            className={
              student.is_suspended
                ? adminPrimaryButtonClass
                : adminGhostButtonClass
            }
          >
            {isActionLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : student.is_suspended ? (
              <Shield className="h-4 w-4" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
            {student.is_suspended ? "Restore access" : "Suspend"}
          </button>
        </div>
      ) : null}

      <Tabs
        tabs={tabs}
        value={tab}
        onChange={setTab}
        label="Student record sections"
      />

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "overview" ? (
          <OverviewTab
            student={student}
            readOnly={readOnly}
            onDeleteStudent={onDeleteStudent}
            isActionLoading={isActionLoading}
          />
        ) : null}
        {tab === "academics" ? <AcademicsTab student={student} /> : null}
        {tab === "attendance" ? <AttendanceTab student={student} /> : null}
        {tab === "registration" ? (
          <RegistrationTab studentId={student.username} />
        ) : null}
        {tab === "requests" ? <RequestsTab student={student} /> : null}
      </div>
    </div>
  );
}
