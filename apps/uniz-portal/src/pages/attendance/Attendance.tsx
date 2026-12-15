import { useState, useEffect, useRef } from "react";
import { useRecoilValue } from "recoil";
import { student, studentAuthLoading } from "../../store";
import { AlertTriangle, Download } from "lucide-react";
import { GET_ATTENDANCE, DOWNLOAD_ATTENDANCE } from "../../api/endpoints";
import { apiClient, downloadFile } from "../../api/apiClient";
import {
  writeAcademicCache,
  readAcademicCache,
  isCacheStale,
} from "../../utils/academicCache";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/Button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatTile } from "@/components/ui/tile";
import { MeterBar, RecordList, RecordRow } from "@/components/ui/record-list";
import { Table, type TableColumn } from "@/components/ui/table";
import { portalSectionTitleClass } from "@/lib/portal-ui";
import { SemesterSelect } from "@/components/academics/SemesterSelect";
import {
  attendanceTotals,
  classesToTarget,
  isBelowTarget,
} from "@/lib/attendance-math";

interface AttendanceRecord {
  subject: string | { name: string; [key: string]: any };
  totalClasses: number;
  attendedClasses: number;
  percentage: string | number;
}

interface AttendanceResponse {
  success: boolean;
  attendance: AttendanceRecord[];
  summary: any;
  msg?: string;
}

function subjectName(record: AttendanceRecord) {
  return typeof record.subject === "string"
    ? record.subject
    : record.subject?.name || "Unknown Subject";
}

function percentValue(record: AttendanceRecord) {
  return parseFloat(String(record.percentage ?? ""));
}

const CURRENT_ACADEMIC_YEAR = "AY-2026-27";

export default function Attendance() {
  const user = useRecoilValue(student);
  const authLoading = useRecoilValue(studentAuthLoading);
  const [selectedYear, setSelectedYear] = useState(CURRENT_ACADEMIC_YEAR);
  const [selectedSemester, setSelectedSemester] = useState("Sem - 1");
  const [attendanceData, setAttendanceData] =
    useState<AttendanceResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [resultsFetched, setResultsFetched] = useState(false);
  const [fromCache, setFromCache] = useState(false);

  // Guard: prevents concurrent duplicate API calls
  const isFetchingRef = useRef(false);
  // Stable primitive deps (avoids re-triggering on every Recoil poll tick)
  const userUsername = user?.username;

  // Ref for auto-scroll to results
  const resultsRef = useRef<HTMLDivElement>(null);

  // Load from cache when year/semester changes
  useEffect(() => {
    if (!userUsername) return;
    const mappedSemester = selectedSemester.replace("Sem - ", "SEM-");
    const cached = readAcademicCache<AttendanceResponse>(
      "attendance",
      userUsername,
      selectedYear,
      mappedSemester,
      true,
    );
    if (cached) {
      setAttendanceData(cached);
      setResultsFetched(true);
      setFromCache(true);
      // Background refresh only if stale AND not already in-flight
      if (
        isCacheStale(
          "attendance",
          userUsername,
          selectedYear,
          mappedSemester,
        ) &&
        !isFetchingRef.current
      ) {
        handleFetchAttendance(true);
      }
    } else {
      setAttendanceData(null);
      setResultsFetched(false);
      setFromCache(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedYear, selectedSemester, userUsername]);

  // Fetch attendance data
  const handleFetchAttendance = async (silent = false) => {
    if (!userUsername) {
      setError("Please sign in to view attendance");
      return;
    }

    if (!selectedYear || !selectedSemester) {
      setError("Please select both a year and a semester");
      return;
    }

    // Strict single-call guard: bail out if a request is already in-flight
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    if (!silent) {
      setIsLoading(true);
      setError("");
      setAttendanceData(null);
    }

    try {
      // Map "Sem - 1" -> "SEM-1" for API consistency
      const mappedSemester = selectedSemester.replace("Sem - ", "SEM-");

      const data = await apiClient<AttendanceResponse>(GET_ATTENDANCE, {
        method: "GET",
        params: {
          studentId: userUsername,
          year: selectedYear,
          semester: mappedSemester,
        },
      });

      if (data && data.success) {
        setAttendanceData(data);
        setResultsFetched(true);
        setFromCache(false);
        writeAcademicCache(
          "attendance",
          userUsername!,
          selectedYear,
          mappedSemester,
          data,
        );

        // Auto-scroll only on manual fetches
        if (!silent) {
          setTimeout(() => {
            resultsRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          }, 100);
        }
      } else {
        setError(data?.msg || "Failed to fetch attendance");
        setAttendanceData(null);
      }
    } catch (err) {
      if (!silent) setError("An error occurred while fetching attendance");
      setAttendanceData(null);
    } finally {
      isFetchingRef.current = false;
      if (!silent) setIsLoading(false);
    }
  };

  // Skeleton Loader Component
  // Show a loading state while the /me call is in-flight to prevent false "Sign In" flash
  // Handle dynamic loading message
  if (authLoading) {
    return (
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-5 w-80" />
        <Skeleton className="mt-4 h-11 w-full" />
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  const records = Array.isArray(attendanceData?.attendance)
    ? attendanceData.attendance
    : [];
  const totals = attendanceTotals(records);
  const belowCount = records.filter((record) =>
    isBelowTarget(percentValue(record)),
  ).length;
  const overallBelow = totals.percent != null && isBelowTarget(totals.percent);
  const semesterNumber: 1 | 2 = selectedSemester === "Sem - 2" ? 2 : 1;

  const columns: TableColumn<AttendanceRecord & { id: string }>[] = [
    {
      id: "subject",
      header: "Subject",
      primary: true,
      clip: false,
      cell: (row) => (
        <span className="font-medium text-head">
          {subjectName(row)}
          <span className="mt-0.5 block text-small font-normal text-text-2 sm:hidden">
            {row.attendedClasses} of {row.totalClasses} attended
          </span>
        </span>
      ),
    },
    {
      id: "attended",
      header: "Attended",
      numeric: true,
      cell: (row) => `${row.attendedClasses} / ${row.totalClasses}`,
    },
    {
      id: "percent",
      header: "Percent",
      numeric: true,
      meta: true,
      cell: (row) => {
        const value = percentValue(row);
        return (
          <span
            className={
              isBelowTarget(value) ? "font-semibold text-warning" : "text-head"
            }
          >
            {Number.isFinite(value) ? `${value.toFixed(1)}%` : "—"}
          </span>
        );
      },
    },
    {
      id: "target",
      header: "To stay at 75%",
      label: "To stay at 75%",
      meta: true,
      clip: false,
      cell: (row) => {
        const gap = classesToTarget(row);
        if (gap.kind === "none")
          return <span className="text-text-2">No classes yet</span>;
        if (gap.kind === "attend") {
          return (
            <Badge tone="warning">
              Attend next {gap.count} {gap.count === 1 ? "class" : "classes"}
            </Badge>
          );
        }
        return gap.count > 0 ? (
          <Badge tone="success">
            Can miss {gap.count} {gap.count === 1 ? "class" : "classes"}
          </Badge>
        ) : (
          <Badge tone="success">At the line, attend the next one</Badge>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        meta="Classes attended in each subject, and what it takes to stay at 75%."
      />

      <section className="border-y border-border py-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <SemesterSelect
            id="attendance-semester"
            year={selectedYear}
            semester={semesterNumber}
            currentYear={user?.year}
            extraYears={[CURRENT_ACADEMIC_YEAR]}
            onChange={(year, semester) => {
              setSelectedYear(year);
              setSelectedSemester(semester === 2 ? "Sem - 2" : "Sem - 1");
              setResultsFetched(false);
              setAttendanceData(null);
              setError("");
            }}
          />
          <Button
            variant={userUsername ? "primary" : "outline"}
            onClick={() => handleFetchAttendance()}
            isLoading={isLoading}
            disabled={isLoading || !userUsername}
            className="w-full sm:w-auto"
          >
            {isLoading ? "Fetching…" : fromCache ? "Refresh" : "Get attendance"}
          </Button>
        </div>
      </section>

      {isLoading && !attendanceData ? (
        <div className="space-y-3" aria-hidden>
          <div className="grid gap-4 min-[821px]:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-[148px] w-full rounded-lg" />
            ))}
          </div>
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : error ? (
        <EmptyState tone="error" title="Attendance unavailable" body={error} />
      ) : !userUsername && !resultsFetched ? (
        <EmptyState
          title="Sign in to view attendance"
          body="Sign in with your university ID to see held and attended classes."
        />
      ) : !resultsFetched ? (
        <EmptyState
          title="Choose a semester"
          body="Pick a semester above, then get attendance."
        />
      ) : records.length === 0 ? (
        <EmptyState
          title="No attendance yet"
          body="This semester has no attendance records."
        />
      ) : (
        <div ref={resultsRef} className="space-y-6">
          <div className="grid grid-cols-2 gap-3 min-[821px]:grid-cols-3 min-[821px]:gap-4">
            <StatTile
              className="col-span-2 min-[821px]:col-span-1"
              label="Overall"
              value={
                totals.percent != null ? `${totals.percent.toFixed(1)}%` : "—"
              }
              line={overallBelow ? "Below 75%" : "At or above 75%"}
              status={overallBelow ? "warning" : undefined}
              icon={overallBelow ? AlertTriangle : undefined}
            />
            <StatTile
              label="Classes attended"
              value={`${totals.attended} / ${totals.held}`}
              line={`${totals.held - totals.attended} missed`}
            />
            <StatTile
              label="Subjects below 75%"
              value={belowCount}
              line={
                belowCount === 0
                  ? "Every subject is on track"
                  : `of ${records.length} subjects`
              }
              status={belowCount > 0 ? "warning" : undefined}
              icon={belowCount > 0 ? AlertTriangle : undefined}
            />
          </div>

          <section className="overflow-hidden rounded-lg border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
              <h2 className={portalSectionTitleClass}>
                {selectedYear} · Semester {semesterNumber}
              </h2>
              <Button
                variant="outline"
                size="compact"
                onClick={async () => {
                  const mappedSemester = selectedSemester.replace(
                    "Sem - ",
                    "SEM-",
                  );
                  const semId = `${selectedYear}-${mappedSemester}`;
                  await downloadFile(
                    DOWNLOAD_ATTENDANCE(semId),
                    `Attendance_${userUsername}_${semId}.pdf`,
                    { studentId: userUsername },
                  );
                }}
              >
                <Download size={16} aria-hidden />
                Download PDF
              </Button>
            </div>
            <RecordList>
              {records.map((record, index) => {
                const value = percentValue(record);
                const low = isBelowTarget(value);
                const gap = classesToTarget(record);
                const hint =
                  gap.kind === "none"
                    ? "No classes yet"
                    : gap.kind === "attend"
                      ? `Attend next ${gap.count} ${gap.count === 1 ? "class" : "classes"}`
                      : gap.count > 0
                        ? `Can miss ${gap.count} ${gap.count === 1 ? "class" : "classes"}`
                        : "At the line, attend the next one";
                return (
                  <RecordRow
                    key={`${subjectName(record)}-${index}`}
                    title={subjectName(record)}
                    sub={`${record.attendedClasses} of ${record.totalClasses} attended`}
                    value={
                      Number.isFinite(value) ? `${value.toFixed(1)}%` : "—"
                    }
                    tone={low ? "warning" : undefined}
                    footer={
                      <div className="space-y-1.5">
                        <MeterBar percent={value} />
                        <p
                          className={
                            low
                              ? "text-small text-warning"
                              : "text-small text-text-3"
                          }
                        >
                          {hint}
                        </p>
                      </div>
                    }
                  />
                );
              })}
            </RecordList>
            <div className="hidden sm:block">
              <Table
                columns={columns}
                rows={records.map((record, index) => ({
                  ...record,
                  id: `${subjectName(record)}-${index}`,
                }))}
                getRowId={(row) => row.id}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
