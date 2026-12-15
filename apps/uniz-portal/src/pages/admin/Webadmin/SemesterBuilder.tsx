import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Plus,
  Trash2,
  BookOpen,
  Send,
  StopCircle,
  Hourglass,
  BarChart3,
  Rocket,
  FileSpreadsheet,
} from "lucide-react";
import { apiClient } from "../../../api/apiClient";
import {
  SEMESTERS,
  ADVANCE_SEMESTER,
  UPDATE_SEMESTER_STATUS,
  DELETE_SEMESTER,
} from "../../../api/endpoints";
import { toast } from "@/utils/toast-ref";
import { cn } from "@/lib/utils";
import { portalChipClass } from "@/lib/portal-ui";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { EmptyState as UiEmptyState } from "@/components/ui/empty-state";
import {
  adminPageWrapClass,
  adminCardClass,
} from "../../../components/admin/admin-ui";
import RegistrationTracking from "./RegistrationTracking";
import SemesterSubjectsManager from "./SemesterSubjectsManager";
import SemesterSubjectImportDialog from "./SemesterSubjectImport";
import SemesterTemplateImportDialog from "./SemesterTemplateImport";
import DirectPublishModal from "./DirectPublishModal";

const STATUS_META: Record<string, { label: string; tone: BadgeTone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  DEAN_REVIEW: { label: "Dean review", tone: "warning" },
  HOD_REVIEW: { label: "HOD review", tone: "warning" },
  APPROVED: { label: "Approved", tone: "success" },
  REGISTRATION_OPEN: { label: "Registration open", tone: "success" },
  REGISTRATION_CLOSED: { label: "Closed", tone: "error" },
};

const BATCH_ORDER = ["O21", "O22", "O23", "O24"];

type SemesterCoverage = {
  batch: string;
  academicYear: string;
};

type Semester = {
  id: string;
  name: string;
  status: string;
  batch?: string | null;
  program?: string | null;
  academicYear?: string | null;
  registrationStart?: string | null;
  registrationEnd?: string | null;
  _count?: {
    registrations?: number;
    allocations?: number;
    electiveGroups?: number;
    grades?: number;
  };
  registrationBreakdown?: Array<{ branch: string; students: number }>;
  coverage?: SemesterCoverage[];
};

type SemesterGroup = {
  key: string;
  label: string;
  description: string;
  semesters: Semester[];
};

function semesterTermKey(semester: Semester): number {
  const label = `${semester.name || ""} ${semester.academicYear || ""} ${semester.id || ""}`;
  const academicYear = label.match(/(?:AY[-\s]*)?(\d{4})-\d{2}/i);
  const semesterNumber = label.match(/SEM[-\s]?([12])/i);
  if (academicYear) {
    return (
      Number(academicYear[1]) * 2 +
      (semesterNumber ? Number(semesterNumber[1]) - 1 : 0)
    );
  }
  const engineering = label.match(/E(\d+)[-\s]*SEM[-\s]?([12])/i);
  if (engineering) {
    return (Number(engineering[1]) - 1) * 2 + Number(engineering[2]) - 1;
  }
  return 0;
}

function sortByTerm(semesters: Semester[], direction: "asc" | "desc") {
  return [...semesters].sort((a, b) => {
    const difference = semesterTermKey(a) - semesterTermKey(b);
    return direction === "asc" ? difference : -difference;
  });
}

function semesterAcademicYear(semester: Semester): string {
  const label = `${semester.name || ""} ${semester.academicYear || ""} ${semester.id || ""}`;
  return label.match(/(?:AY[-\s]*)?(\d{4}-\d{2})/i)?.[1]
    ? `AY ${label.match(/(?:AY[-\s]*)?(\d{4}-\d{2})/i)![1]}`
    : semester.academicYear || "Academic year not set";
}

function groupSemesters(semesters: Semester[]): SemesterGroup[] {
  const groups: SemesterGroup[] = [];
  const crossBatch = sortByTerm(
    semesters.filter((semester) => !semester.batch),
    "desc",
  );
  if (crossBatch.length > 0) {
    groups.push({
      key: "cross-batch",
      label: "Cross-batch terms",
      description: "Shared registration cycles that cover more than one batch.",
      semesters: crossBatch,
    });
  }

  const batches = Array.from(
    new Set([
      ...BATCH_ORDER,
      ...semesters
        .map((semester) => (semester.batch || "").toUpperCase())
        .filter(Boolean),
    ]),
  ).sort();

  for (const batch of batches) {
    const batchSemesters = sortByTerm(
      semesters.filter(
        (semester) => (semester.batch || "").toUpperCase() === batch,
      ),
      "asc",
    );
    groups.push({
      key: batch,
      label: `Batch ${batch}`,
      description:
        batchSemesters.length === 0
          ? "No semesters yet."
          : "Historical and current semester records.",
      semesters: batchSemesters,
    });
  }

  return groups;
}

export default function SemesterBuilder() {
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [loading, setLoading] = useState(true);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [trackingSem, setTrackingSem] = useState<any | null>(null);
  const [manageSem, setManageSem] = useState<any | null>(null);
  const [importSem, setImportSem] = useState<any | null>(null);
  const [publishSem, setPublishSem] = useState<any | null>(null);

  const fetchSemesters = async () => {
    setLoading(true);
    try {
      const data = await apiClient<Semester[]>(SEMESTERS, {}, false);
      setSemesters(data || []);
    } catch {
      toast.error("Failed to load semesters");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSemesters();
  }, []);

  const advance = async (id: string, action: string, label: string) => {
    try {
      await apiClient(ADVANCE_SEMESTER(id), {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      toast.success(label);
      fetchSemesters();
    } catch (e: any) {
      toast.error(e.message || "Action failed");
    }
  };

  const setStatus = async (id: string, status: string, label: string) => {
    try {
      await apiClient(UPDATE_SEMESTER_STATUS(id), {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      toast.success(label);
      fetchSemesters();
    } catch (e: any) {
      toast.error(e.message || "Update failed");
    }
  };

  const remove = async (id: string, name: string) => {
    if (!window.confirm(`Delete "${name}"? This is irreversible.`)) return;
    try {
      await apiClient(DELETE_SEMESTER(id), { method: "DELETE" });
      toast.success("Semester deleted");
      fetchSemesters();
    } catch (e: any) {
      toast.error(e.message || "Delete failed");
    }
  };

  if (trackingSem) {
    return (
      <RegistrationTracking
        semester={trackingSem}
        onBack={() => setTrackingSem(null)}
      />
    );
  }

  if (manageSem) {
    return (
      <SemesterSubjectsManager
        semester={manageSem}
        onBack={() => {
          setManageSem(null);
          fetchSemesters();
        }}
      />
    );
  }

  return (
    <div className={cn(adminPageWrapClass, "animate-in fade-in duration-500")}>
      <PageHeader
        title="Semester registration"
        meta="Create a semester from the Excel template, review its subjects and electives, then route it through Dean and HOD approval."
        action={
          <Button type="button" onClick={() => setTemplateOpen(true)}>
            <Plus size={16} />
            Create semester
          </Button>
        }
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-44 rounded-lg bg-surface-2/80 animate-pulse"
            />
          ))}
        </div>
      ) : semesters.length === 0 ? (
        <EmptyState onCreate={() => setTemplateOpen(true)} />
      ) : (
        <div className="space-y-10">
          {groupSemesters(semesters).map((group) => (
            <section
              key={group.key}
              aria-labelledby={`semester-group-${group.key}`}
              className="space-y-4"
            >
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
                <div className="min-w-0">
                  <h2
                    id={`semester-group-${group.key}`}
                    className="text-lg font-semibold tracking-tight text-text"
                  >
                    {group.label}
                  </h2>
                  <p className="mt-1 text-sm text-text-2">
                    {group.description}
                  </p>
                </div>
                {group.semesters.length > 0 && (
                  <Badge tone="neutral">
                    {group.semesters.length} semester
                    {group.semesters.length === 1 ? "" : "s"}
                  </Badge>
                )}
              </div>

              {group.semesters.length > 0 ? (
                <div className="grid grid-cols-1 gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]">
                  {group.semesters.map((sem, i) => (
                    <SemesterCard
                      key={sem.id}
                      sem={sem}
                      index={i}
                      onAdvance={advance}
                      onSetStatus={setStatus}
                      onRemove={remove}
                      onPublish={() => setPublishSem(sem)}
                      onManage={() => setManageSem(sem)}
                      onImport={() => setImportSem(sem)}
                      onTrack={
                        sem.status === "REGISTRATION_OPEN" ||
                        sem.status === "REGISTRATION_CLOSED"
                          ? () => setTrackingSem(sem)
                          : undefined
                      }
                    />
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-surface-2/40 px-5 py-4">
                  <p className="text-sm text-text-2">
                    Use the template to create the first semester for this
                    batch.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="compact"
                    onClick={() => setTemplateOpen(true)}
                  >
                    <Plus size={14} />
                    Create semester
                  </Button>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      <SemesterTemplateImportDialog
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        onCreated={() => {
          setTemplateOpen(false);
          fetchSemesters();
        }}
      />

      {publishSem && (
        <DirectPublishModal
          semester={publishSem}
          onClose={() => setPublishSem(null)}
          onPublished={() => {
            setPublishSem(null);
            fetchSemesters();
          }}
        />
      )}

      <SemesterSubjectImportDialog
        semester={importSem}
        onClose={() => setImportSem(null)}
        onSubmitted={() => {
          setImportSem(null);
          fetchSemesters();
        }}
      />
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <UiEmptyState
      title="No semesters yet"
      body="Create your first registration cycle from the Excel template. Include the semester details, subjects, and elective groups in one workbook."
      action={
        <Button type="button" onClick={onCreate}>
          <Plus size={16} /> Create semester
        </Button>
      }
    />
  );
}

function SemesterCard({
  sem,
  index,
  onAdvance,
  onSetStatus,
  onRemove,
  onPublish,
  onManage,
  onImport,
  onTrack,
}: {
  sem: Semester;
  index: number;
  onAdvance: (id: string, action: string, label: string) => void;
  onSetStatus: (id: string, status: string, label: string) => void;
  onRemove: (id: string, name: string) => void;
  onPublish: () => void;
  onManage: () => void;
  onImport: () => void;
  onTrack?: () => void;
}) {
  const canPublishDirect =
    sem.status !== "REGISTRATION_OPEN" && sem.status !== "REGISTRATION_CLOSED";
  const meta = STATUS_META[sem.status] || STATUS_META.DRAFT;
  const isCrossBatch = !sem.batch;
  const gradeCount = sem._count?.grades ?? 0;
  const studentCount = sem._count?.registrations ?? 0;
  const isGradeOnly = (sem._count?.allocations ?? 0) === 0 && gradeCount > 0;
  const fmt = (d?: string | null) =>
    d
      ? new Date(d).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
        })
      : "—";

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.35 }}
      className={cn(adminCardClass, "group relative min-w-0 p-6")}
    >
      <div className="relative mb-5 flex flex-col gap-3">
        <div className="min-w-0">
          <h3
            className="break-words text-lg font-semibold leading-snug tracking-tight text-text"
            title={sem.name}
          >
            {sem.name}
          </h3>
          <p className="text-xs font-semibold text-text-3 mt-0.5">
            {sem.batch ? `Batch ${sem.batch}` : "Cross-batch"}
            {` · ${sem.program || "B.Tech"}`}
          </p>
          <p className="mt-1 text-sm font-medium text-text-2">
            {semesterAcademicYear(sem)}
            {gradeCount > 0 ? " · Historical record" : " · Registration cycle"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={meta.tone}>{meta.label}</Badge>
          {isCrossBatch && <Badge tone="neutral">Shared term</Badge>}
          {isGradeOnly && <Badge tone="neutral">Grade record</Badge>}
        </div>
      </div>

      {sem.coverage && sem.coverage.length > 0 && (
        <div className="relative mb-5 flex flex-wrap gap-1.5">
          {sem.coverage.map((item) => (
            <span
              key={`${item.batch}-${item.academicYear}`}
              className={portalChipClass}
            >
              {item.batch} · {item.academicYear}
            </span>
          ))}
        </div>
      )}

      <div className="relative mb-6 grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-surface-2 px-4 py-3">
          <p className="text-caption font-semibold text-text-3">Students</p>
          <p className="text-xl font-semibold tabular-nums text-text">
             {studentCount.toLocaleString("en-IN")}
           </p>
           {sem.registrationBreakdown && sem.registrationBreakdown.length > 0 && (
             <p className="mt-1 text-xs leading-5 text-text-3">
               {sem.registrationBreakdown
                 .map((item) => `${item.branch} ${item.students}`)
                 .join(" · ")}
             </p>
           )}
        </div>
        {gradeCount > 0 ? (
          <div className="rounded-lg bg-surface-2 px-4 py-3">
            <p className="text-caption font-semibold text-text-3">Grades</p>
            <p className="text-xl font-semibold tabular-nums text-text">
              {gradeCount.toLocaleString("en-IN")}
            </p>
          </div>
        ) : (
          <div className="rounded-lg bg-surface-2 px-4 py-3">
            <p className="text-caption font-semibold text-text-3">
              Reg. window
            </p>
            <p className="text-sm font-semibold text-text">
              {fmt(sem.registrationStart)} – {fmt(sem.registrationEnd)}
            </p>
          </div>
        )}
      </div>

      {gradeCount > 0 && (sem.registrationStart || sem.registrationEnd) && (
        <p className="relative -mt-3 mb-6 text-xs text-text-3">
          Registration window {fmt(sem.registrationStart)} –{" "}
          {fmt(sem.registrationEnd)}
        </p>
      )}

      <div className="relative flex min-w-0 flex-wrap items-center gap-2">
        {!isGradeOnly && (
          <>
            <ActionBtn
              tone="ghost"
              icon={<BookOpen size={14} />}
              label="Manage subjects"
              onClick={onManage}
            />
            <ActionBtn
              tone="primary"
              icon={<FileSpreadsheet size={14} />}
              label="Import CSV/Excel"
              onClick={onImport}
            />
          </>
        )}
        {sem.status === "DRAFT" && (
          <ActionBtn
            tone="primary"
            icon={<Send size={14} />}
            label="Submit to Dean"
            onClick={() =>
              onAdvance(sem.id, "submit", "Submitted for Dean review")
            }
          />
        )}
        {(sem.status === "DEAN_REVIEW" || sem.status === "HOD_REVIEW") && (
          <Badge tone="warning" icon={Hourglass}>
            Awaiting {sem.status === "DEAN_REVIEW" ? "Dean" : "HOD"} approval
          </Badge>
        )}
        {canPublishDirect && (
          <ActionBtn
            tone={sem.status === "DRAFT" ? "ghost" : "primary"}
            icon={<Rocket size={14} />}
            label="Publish to Students"
            onClick={onPublish}
          />
        )}
        {sem.status === "REGISTRATION_OPEN" && (
          <>
            <ActionBtn
              tone="dark"
              icon={<StopCircle size={14} />}
              label="Close"
              onClick={() =>
                onSetStatus(
                  sem.id,
                  "REGISTRATION_CLOSED",
                  "Registration closed",
                )
              }
            />
            {onTrack && (
              <ActionBtn
                tone="primary"
                icon={<BarChart3 size={14} />}
                label="Track progress"
                onClick={onTrack}
              />
            )}
          </>
        )}
        {sem.status === "REGISTRATION_CLOSED" && onTrack && (
          <ActionBtn
            tone="primary"
            icon={<BarChart3 size={14} />}
            label="Track progress"
            onClick={onTrack}
          />
        )}
        {gradeCount > 0 ? (
          <span className="text-xs text-text-3">
            Grades on record · deletion blocked
          </span>
        ) : (
          <Button
            type="button"
            variant="destructive"
            size="compact"
            onClick={() => onRemove(sem.id, sem.name)}
            title="Delete semester"
            className="shrink-0 whitespace-nowrap"
          >
            <Trash2 size={15} />
            Delete
          </Button>
        )}
      </div>
    </motion.div>
  );
}

function ActionBtn({
  icon,
  label,
  onClick,
  tone = "primary",
}: {
  icon: JSX.Element;
  label: string;
  onClick: () => void;
  tone?: "primary" | "dark" | "ghost";
}) {
  const variant = tone === "primary" ? "primary" : "outline";
  return (
    <Button
      type="button"
      size="compact"
      variant={variant}
      onClick={onClick}
      className="shrink-0 whitespace-nowrap"
    >
      {icon}
      {label}
    </Button>
  );
}
