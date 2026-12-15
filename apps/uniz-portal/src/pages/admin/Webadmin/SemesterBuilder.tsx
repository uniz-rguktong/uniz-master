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

export default function SemesterBuilder() {
  const [semesters, setSemesters] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [trackingSem, setTrackingSem] = useState<any | null>(null);
  const [manageSem, setManageSem] = useState<any | null>(null);
  const [importSem, setImportSem] = useState<any | null>(null);
  const [publishSem, setPublishSem] = useState<any | null>(null);

  const fetchSemesters = async () => {
    setLoading(true);
    try {
      const data = await apiClient<any[]>(SEMESTERS, {}, false);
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
        <div className="grid grid-cols-1 gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]">
          {semesters.map((sem, i) => (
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
  sem: any;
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
  const fmt = (d?: string) =>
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
      <div className="relative flex flex-col gap-3 mb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3
            className="text-lg font-semibold text-text tracking-tight truncate"
            title={sem.name}
          >
            {sem.name}
          </h3>
          <p className="text-xs font-semibold text-text-3 mt-0.5">
            {sem.batch ? `Batch ${sem.batch} · ` : ""}
            {sem.program || "B.Tech"}
          </p>
        </div>
        <Badge tone={meta.tone}>{meta.label}</Badge>
      </div>

      <div className="relative grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3 mb-6">
        <div className="rounded-lg bg-surface-2 px-4 py-3">
          <p className="text-caption font-semibold text-text-3">
            Students registered
          </p>
          <p className="text-xl font-semibold text-text">
            {sem._count?.registrations ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-surface-2 px-4 py-3">
          <p className="text-caption font-semibold text-text-3">Reg. Window</p>
          <p className="text-sm font-semibold text-text">
            {fmt(sem.registrationStart)} – {fmt(sem.registrationEnd)}
          </p>
        </div>
      </div>

      <div className="relative flex min-w-0 flex-wrap items-center gap-2">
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
