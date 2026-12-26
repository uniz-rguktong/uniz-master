import { useMemo, useState } from "react";
import { ChevronDown, FileDown } from "lucide-react";
import { apiRequest, downloadFile } from "../../../api/apiClient";
import {
  COMPLETED_SEMESTER_TEMPLATE,
  IMPORT_COMPLETED_SEMESTER,
} from "../../../api/endpoints";
import { FileUploader } from "../../../components/ui/FileUploader";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { toast } from "@/utils/toast-ref";
import {
  adminPageWrapClass,
  adminLabelClass,
  adminSelectClass,
} from "../../../components/admin/admin-ui";
import { cn } from "../../../utils/cn";

type Issue = { sheet: string; row?: number; message: string };
type Summary = {
  semesterId: string;
  batch: string;
  year: string;
  semester: string;
  subjects: number;
  allocations: number;
  students: number;
  registrations: number;
  grades: number;
  attendance: number;
  remedials: number;
  blankResultRowsSkipped: number;
  blankAttendanceRowsSkipped: number;
};
type CheckResult = {
  ok?: boolean;
  summary?: Summary | null;
  errors?: Issue[];
  errorCount?: number;
  warnings?: Issue[];
  error?: string;
};

const BATCHES = ["O21", "O22", "O23", "O24"];
const YEARS = ["E1", "E2", "E3", "E4"];
const SEMESTERS = ["SEM-1", "SEM-2"];

function calendarFor(batch: string, year: string) {
  const start = 2000 + Number(batch.slice(1)) + 1 + Number(year.slice(1));
  return `AY ${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <label className={adminLabelClass}>{label}</label>
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={adminSelectClass}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-text-3"
          size={14}
        />
      </div>
    </div>
  );
}

const sectionTitleClass =
  "font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head";

export default function CompletedSemesterImport() {
  const [batch, setBatch] = useState("O21");
  const [year, setYear] = useState("E3");
  const [semester, setSemester] = useState("SEM-1");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checkedKey, setCheckedKey] = useState("");
  const [done, setDone] = useState<Summary | null>(null);

  const semesterId = `${batch}-${year}-${semester}`;
  const fileKey = file ? `${file.name}:${file.size}:${file.lastModified}` : "";
  const canImport = Boolean(
    file && check?.ok && checkedKey === fileKey && !busy && !done,
  );
  const summary = check?.summary || done;
  const issues = useMemo(() => check?.errors || [], [check]);

  const download = async () => {
    await downloadFile(
      COMPLETED_SEMESTER_TEMPLATE,
      `${semesterId}-completed-semester.xlsx`,
      { batch, year, semester },
    );
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("dryRun", String(dryRun));
      const res = await apiRequest<CheckResult>(IMPORT_COMPLETED_SEMESTER, {
        method: "POST",
        body,
      });
      const data: CheckResult = res.ok
        ? res.data
        : {
            ok: false,
            error: res.message,
            errors: res.errors as Issue[] | undefined,
            errorCount: res.errorCount,
          };
      if (dryRun) {
        setCheck(data);
        setCheckedKey(fileKey);
        setDone(null);
        if (data.ok) toast.success("File is valid. Review the summary, then import.");
        else toast.error("The file needs fixes. See the list below.");
        return;
      }
      if (res.ok && data.ok) {
        setDone(data.summary || null);
        setCheck(null);
        toast.success("Semester imported");
      } else {
        setCheck(data);
        setCheckedKey("");
        toast.error(data.error || "Import failed. Nothing was changed.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn(adminPageWrapClass, "pb-20")}>
      <PageHeader
        title="Completed semesters"
        meta="Load a finished semester from one Excel file. Students do not register again."
        action={
          <Button type="button" variant="outline" size="compact" onClick={download}>
            <FileDown size={14} />
            Download template
          </Button>
        }
      />

      <Panel title="1. Choose the semester">
        <div className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-3">
          <Select label="Batch" value={batch} options={BATCHES} onChange={setBatch} />
          <Select label="Academic year" value={year} options={YEARS} onChange={setYear} />
          <Select label="Semester" value={semester} options={SEMESTERS} onChange={setSemester} />
        </div>
        <p className="mt-4 text-dense text-text-2">
          Semester ID <strong>{semesterId}</strong> · {calendarFor(batch, year)}. The
          template is filled with this batch&apos;s students and the subject
          catalogue, and with anything already saved for this semester.
        </p>
      </Panel>

      <Panel title="2. Fill the template and upload it">
        <ul className="mb-6 space-y-2 text-dense text-text-2">
          <li>Only the UniZ template is accepted. Renamed sheets or headers are rejected.</li>
          <li>Results: one Grade per student and subject (EX, A, B, C, D, E, R or 0-10). Leave blank if not taken.</li>
          <li>Attendance and Remedials are optional. Remedials add a new attempt and keep the failed grade.</li>
        </ul>
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-4">
          <FileUploader
            onFileSelect={(f) => {
              setFile(f);
              setCheck(null);
              setCheckedKey("");
              setDone(null);
            }}
            label="Select the completed-semester .xlsx"
            description="Drag and drop the filled template."
            isUploading={busy}
            isSuccess={Boolean(done)}
            isError={Boolean(check && !check.ok)}
            progress={busy ? 50 : 0}
          />
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={!file || busy}
            isLoading={busy && !canImport}
            onClick={() => send(true)}
          >
            Check file
          </Button>
          <Button
            type="button"
            disabled={!canImport}
            isLoading={busy && canImport}
            onClick={() => send(false)}
          >
            Import semester
          </Button>
        </div>
      </Panel>

      {summary ? (
        <Panel title={done ? "Imported" : "What will be imported"}>
          <dl className="grid grid-cols-2 gap-4 min-[900px]:grid-cols-4">
            {[
              ["Semester", summary.semesterId],
              ["Subjects", summary.subjects],
              ["Students", summary.students],
              ["Registrations", summary.registrations],
              ["Results", summary.grades],
              ["Attendance rows", summary.attendance],
              ["Remedial attempts", summary.remedials],
              ["Blank rows skipped", summary.blankResultRowsSkipped + summary.blankAttendanceRowsSkipped],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <dt className={adminLabelClass}>{k}</dt>
                <dd className="text-body font-medium text-head">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      ) : null}

      {check && !check.ok ? (
        <Panel title="Fix these before importing">
          <Alert tone="error" title={check.error || "The file needs fixes."}>
            {check.errorCount
              ? `${check.errorCount} problem${check.errorCount === 1 ? "" : "s"} found${
                  issues.length < (check.errorCount || 0) ? ` (first ${issues.length} shown)` : ""
                }.`
              : "Nothing was changed."}
          </Alert>
          {issues.length > 0 ? (
            <ul className="mt-4 divide-y divide-border text-dense">
              {issues.slice(0, 100).map((issue, i) => (
                <li key={i} className="py-2">
                  <span className="font-medium text-head">
                    {issue.sheet}
                    {issue.row ? `, row ${issue.row}` : ""}
                  </span>
                  <span className="text-text-2"> — {issue.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}

      {check?.warnings && check.warnings.length > 0 ? (
        <Panel title="Notes">
          <h2 className={cn(sectionTitleClass, "sr-only")}>Notes</h2>
          <ul className="divide-y divide-border text-dense text-text-2">
            {check.warnings.slice(0, 50).map((w, i) => (
              <li key={i} className="py-2">
                {w.sheet}
                {w.row ? `, row ${w.row}` : ""} — {w.message}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
