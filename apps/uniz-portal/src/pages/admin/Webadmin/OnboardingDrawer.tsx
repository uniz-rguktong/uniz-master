import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  MinusCircle,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { ADMIN_ONBOARDING_STUDENTS } from "@/api/endpoints";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { toast } from "@/utils/toast-ref";
import { cn } from "@/lib/utils";

type StudentStatus = "pending" | "registered" | "disabled" | "missing";

type OnboardingStudent = {
  username: string;
  name: string;
  branch: string;
  section: string;
  year: string;
  status: StudentStatus;
};

type OnboardingCounts = {
  total: number;
  pending: number;
  registered: number;
  disabled: number;
  missingAccount: number;
};

type OnboardingPayload = {
  batch: string;
  status: StudentStatus | "all";
  q: string;
  page: number;
  pageSize: number;
  counts: OnboardingCounts;
  filteredTotal: number;
  students: OnboardingStudent[];
};

const STATUS_META: Record<
  StudentStatus,
  { label: string; tone: BadgeTone; icon: LucideIcon }
> = {
  pending: { label: "Pending", tone: "warning", icon: Clock },
  registered: { label: "Registered", tone: "success", icon: CheckCircle2 },
  disabled: { label: "Disabled", tone: "neutral", icon: MinusCircle },
  missing: { label: "No account", tone: "error", icon: AlertCircle },
};

const EMPTY_COUNTS: OnboardingCounts = {
  total: 0,
  pending: 0,
  registered: 0,
  disabled: 0,
  missingAccount: 0,
};

function formatCount(value: number) {
  return Number(value || 0).toLocaleString("en-IN");
}

function listUrl(
  batch: string,
  status: StudentStatus | "all",
  page: number,
  pageSize: number,
  q: string,
) {
  const params = new URLSearchParams({
    batch,
    status,
    page: String(page),
    pageSize: String(pageSize),
  });
  if (q) params.set("q", q);
  return `${ADMIN_ONBOARDING_STUDENTS}?${params.toString()}`;
}

function csvCell(value: string) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Right-side student list for one onboarding batch. It deliberately uses the
 * same portal surface tokens and Badge/Tabs/Button components as the admin
 * overview, so it matches the live dashboard instead of a separate mockup.
 */
export function OnboardingDrawer({
  batch,
  onClose,
}: {
  batch: string;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<StudentStatus | "all">("pending");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<OnboardingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const token = () =>
    (localStorage.getItem("admin_token") || "").replace(/"/g, "");

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 220);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(() => searchRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = original;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");

    fetch(listUrl(batch, status, page, 25, debouncedSearch), {
      headers: { Authorization: `Bearer ${token()}` },
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !json.data) {
          throw new Error(json?.message || "Couldn't load students");
        }
        if (!live) return;
        setData(json.data as OnboardingPayload);
      })
      .catch((err: unknown) => {
        if (!live || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setError(
          err instanceof Error ? err.message : "Couldn't load students",
        );
      })
      .finally(() => {
        if (live) setLoading(false);
      });

    return () => {
      live = false;
      controller.abort();
    };
  }, [batch, status, debouncedSearch, page, reloadKey]);

  const counts = data?.counts || EMPTY_COUNTS;
  const students = data?.students || [];
  const filteredTotal = data?.filteredTotal || 0;
  const pageSize = data?.pageSize || 25;
  const currentPage = data?.page || page;
  const pages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const start = filteredTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, filteredTotal);

  const tabs = [
    { id: "pending", label: `Pending ${formatCount(counts.pending)}` },
    { id: "registered", label: `Registered ${formatCount(counts.registered)}` },
    { id: "disabled", label: `Disabled ${formatCount(counts.disabled)}` },
    ...(counts.missingAccount > 0
      ? [
          {
            id: "missing",
            label: `No account ${formatCount(counts.missingAccount)}`,
          },
        ]
      : []),
    { id: "all", label: `All ${formatCount(counts.total)}` },
  ];

  async function exportCsv() {
    setExporting(true);
    try {
      const res = await fetch(listUrl(batch, status, 1, 2000, debouncedSearch), {
        headers: { Authorization: `Bearer ${token()}` },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.message || "Couldn't export students");
      }
      const rows = (json.data.students || []) as OnboardingStudent[];
      const header = [
        "Student ID",
        "Name",
        "Branch",
        "Section",
        "Year",
        "Status",
      ];
      const lines = [
        header,
        ...rows.map((row) => [
          row.username,
          row.name,
          row.branch,
          row.section,
          row.year,
          STATUS_META[row.status]?.label || row.status,
        ]),
      ]
        .map((cells) => cells.map(csvCell).join(","))
        .join("\n");
      const blob = new Blob([lines], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${batch}-${status}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't export students",
      );
    } finally {
      setExporting(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-overlay"
        aria-label="Close student onboarding"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="relative flex h-full w-full max-w-[560px] flex-col border-l border-border bg-surface shadow-lg"
      >
        <div className="border-b border-border px-4 py-4 min-[640px]:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-caption font-semibold uppercase tracking-[0.08em] text-text-3">
                Student onboarding
              </p>
              <h2
                id="onboarding-title"
                className="mt-1 font-serif text-[24px] font-normal leading-8 text-head"
              >
                {batch} batch
              </h2>
              <p className="mt-1 text-small text-text-2">
                {formatCount(counts.pending)} pending first login ·{" "}
                {formatCount(counts.registered)} registered ·{" "}
                {formatCount(counts.disabled)} disabled
              </p>
            </div>
            <button
              type="button"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-text-2 hover:bg-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label="Close"
              onClick={onClose}
            >
              <X size={18} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Badge>Total {formatCount(counts.total)}</Badge>
            <Badge tone="warning">Pending {formatCount(counts.pending)}</Badge>
            <Badge tone="success">
              Registered {formatCount(counts.registered)}
            </Badge>
            <Badge>Disabled {formatCount(counts.disabled)}</Badge>
          </div>
        </div>

        <div className="border-b border-border px-4 pt-1 min-[640px]:px-6">
          <Tabs
            label={`${batch} student status`}
            value={status}
            onChange={(id) => {
              setStatus(id as StudentStatus | "all");
              setPage(1);
            }}
            tabs={tabs}
          />
        </div>

        <div className="border-b border-border px-4 py-3 min-[640px]:px-6">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                size={16}
                strokeWidth={1.75}
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-3"
              />
              <Input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Search by name or student ID"
                aria-label="Search students"
                className="pl-9"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={exportCsv}
              isLoading={exporting}
              className="shrink-0"
            >
              <Download size={16} strokeWidth={1.75} aria-hidden />
              <span className="hidden min-[480px]:inline">Export</span>
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 min-[640px]:px-6">
          {loading && !data ? (
            <div className="space-y-3 py-4" aria-busy="true">
              {Array.from({ length: 7 }).map((_, index) => (
                <div key={index} className="space-y-2 py-2">
                  <div className="h-4 w-2/5 animate-pulse rounded bg-tint" />
                  <div className="h-3 w-1/4 animate-pulse rounded bg-tint" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <p className="text-body font-medium text-head">
                Students didn&apos;t load
              </p>
              <p className="text-small text-text-3">{error}</p>
              <Button
                type="button"
                variant="outline"
                size="compact"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                Try again
              </Button>
            </div>
          ) : students.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <p className="text-body font-medium text-head">
                No students in this view
              </p>
              <p className="mt-1 text-small text-text-3">
                Try another tab or clear the search.
              </p>
            </div>
          ) : (
            <ul
              className={cn(
                "divide-y divide-border transition-opacity",
                loading && "opacity-60",
              )}
            >
              {students.map((student) => {
                const meta = STATUS_META[student.status] || STATUS_META.missing;
                return (
                  <li
                    key={student.username}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 min-[640px]:grid-cols-[minmax(0,1fr)_110px_auto]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-body font-medium text-text">
                        {student.name || student.username}
                      </p>
                      <p className="mt-0.5 text-small tabular-nums text-text-3">
                        {student.username}
                      </p>
                    </div>
                    <div className="hidden min-w-0 text-small leading-5 text-text-2 min-[640px]:block">
                      <p className="truncate">{student.branch || "—"}</p>
                      <p className="truncate text-text-3">
                        Section {student.section || "—"}
                      </p>
                    </div>
                    <div className="flex justify-end">
                      <Badge tone={meta.tone} icon={meta.icon}>
                        {meta.label}
                      </Badge>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-border px-4 py-3 min-[480px]:flex-row min-[480px]:items-center min-[480px]:justify-between min-[640px]:px-6">
          <p className="text-small tabular-nums text-text-3">
            Showing {formatCount(start)}–{formatCount(end)} of{" "}
            {formatCount(filteredTotal)}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Previous page"
              disabled={currentPage <= 1 || loading}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              <ChevronLeft size={16} strokeWidth={1.75} aria-hidden />
            </Button>
            <span className="min-w-[64px] text-center text-small tabular-nums text-text-2">
              {currentPage} / {pages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Next page"
              disabled={currentPage >= pages || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
            </Button>
          </div>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
