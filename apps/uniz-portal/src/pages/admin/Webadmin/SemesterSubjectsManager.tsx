/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  Download,
  Loader2,
  Pencil,
  Save,
  Upload,
} from "lucide-react";
import { apiClient, apiRequest, downloadFile } from "../../../api/apiClient";
import {
  BASE_URL,
  DEAN_REVIEW,
  GET_REGISTRATION_SUBJECTS_TEMPLATE,
  UPLOAD_REGISTRATION_SUBJECTS,
} from "../../../api/endpoints";
import { SectionHeader } from "../../../components/admin/SectionHeader";
import { AdminDialog } from "../../../components/admin/AdminDialog";
import { cn } from "../../../utils/cn";
import { toast } from "@/utils/toast-ref";
import { ENGINEERING_BRANCH_OPTIONS } from "@/constants/branches";
import {
  adminCardClass,
  adminInputClass,
  adminLabelClass,
  adminPageWrapClass,
  adminSelectClass,
} from "../../../components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, type TableColumn } from "@/components/ui/table";

const BRANCH_OPTIONS = ["ALL", ...ENGINEERING_BRANCH_OPTIONS];
const YEAR_OPTIONS = ["ALL", "E1", "E2", "E3", "E4"];

type AllocationRow = {
  id: string;
  branch: string;
  academicYear?: string;
  customName?: string | null;
  customCode?: string | null;
  customCredits?: number | null;
  subject: {
    id: string;
    code: string;
    name: string;
    credits: number;
  };
};

export default function SemesterSubjectsManager({
  semester,
  onBack,
}: {
  semester: { id: string; name: string; batch?: string };
  onBack: () => void;
}) {
  const [branch, setBranch] = useState("ALL");
  const [year, setYear] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<AllocationRow[]>([]);
  const [editing, setEditing] = useState<AllocationRow | null>(null);
  const [form, setForm] = useState({
    customName: "",
    customCode: "",
    customCredits: 0,
  });
  const [saving, setSaving] = useState(false);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<any | null>(null);
  const [csvErrors, setCsvErrors] = useState<any[]>([]);
  const [csvBusy, setCsvBusy] = useState(false);

  const fetchAllocations = useCallback(async () => {
    setLoading(true);
    try {
      const branchParam = branch === "ALL" ? "all" : branch;
      const params = new URLSearchParams({ semesterId: semester.id });
      if (year !== "ALL") params.set("year", year);
      const data = await apiClient<AllocationRow[]>(
        `${DEAN_REVIEW(branchParam)}?${params.toString()}`,
        {},
        false,
      );
      setRows(data || []);
    } catch {
      setRows([]);
      toast.error("Failed to load semester subjects");
    } finally {
      setLoading(false);
    }
  }, [semester.id, branch, year]);

  useEffect(() => {
    fetchAllocations();
  }, [fetchAllocations]);

  const openEdit = (row: AllocationRow) => {
    setEditing(row);
    setForm({
      customName: row.customName || row.subject.name,
      customCode: row.customCode || "",
      customCredits: row.customCredits ?? row.subject.credits,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await apiClient(`${BASE_URL}/academics/dean/allocation/${editing.id}`, {
        method: "PUT",
        body: JSON.stringify({
          customName: form.customName.trim(),
          customCode: form.customCode.trim().toUpperCase() || null,
          customCredits: Number(form.customCredits) || editing.subject.credits,
        }),
      });
      toast.success("Subject updated");
      setEditing(null);
      fetchAllocations();
    } catch (e: any) {
      toast.error(e.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const uploadCsv = async (dryRun: boolean) => {
    if (!csvFile) return;
    setCsvBusy(true);
    setCsvErrors([]);
    const body = new FormData();
    body.append("file", csvFile);
    body.append("semesterId", semester.id);
    body.append("dryRun", String(dryRun));
    try {
      const result = await apiRequest<any>(UPLOAD_REGISTRATION_SUBJECTS, {
        method: "POST",
        body,
      });
      if (!result.ok) {
        setCsvErrors(result.errors || [{ message: result.message }]);
        setCsvPreview(null);
        return;
      }
      if (dryRun) {
        setCsvPreview(result.data);
      } else {
        setCsvPreview(null);
        setCsvFile(null);
        toast.success("Subject plan submitted for review");
        onBack();
      }
    } finally {
      setCsvBusy(false);
    }
  };

  const columns: TableColumn<AllocationRow>[] = [
    {
      id: "subject",
      header: "Subject",
      primary: true,
      grow: true,
      width: 220,
      title: (row) => row.customName || row.subject.name,
      cell: (row) => row.customName || row.subject.name,
    },
    {
      id: "internal",
      header: "Internal code",
      meta: true,
      cell: (row) => <span className="font-mono text-caption">{row.subject.code}</span>,
    },
    {
      id: "academic",
      header: "Academic code",
      cell: (row) =>
        row.customCode?.trim() ? (
          <span className="font-mono text-caption">{row.customCode}</span>
        ) : (
          <Badge tone="warning">Not set</Badge>
        ),
    },
    {
      id: "branch",
      header: "Branch",
      meta: true,
      cell: (row) => row.branch,
    },
    {
      id: "year",
      header: "Year",
      cell: (row) => row.academicYear || "—",
    },
    {
      id: "credits",
      header: "Credits",
      numeric: true,
      cell: (row) => row.customCredits ?? row.subject.credits,
    },
    {
      id: "edit",
      header: "Edit",
      actions: true,
      width: 112,
      cell: (row) => (
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="whitespace-nowrap"
          onClick={(e) => {
            e.stopPropagation();
            openEdit(row);
          }}
        >
          <Pencil size={14} />
          Edit
        </Button>
      ),
    },
  ];

  return (
    <div className={cn(adminPageWrapClass, "animate-in fade-in duration-500 pb-20")}>
      <Button type="button" variant="ghost" size="compact" onClick={onBack} className="mb-4">
        <ArrowLeft size={16} /> Back
      </Button>

      <SectionHeader
        icon={<BookOpen size={18} />}
        eyebrow="Semester subjects"
        title="Edit subject codes & names"
        subtitle={`Set official academic codes for ${semester.name}. Internal codes stay fixed for system use.`}
      />

      <div className={cn(adminCardClass, "space-y-4 p-5")}>
        <div>
          <h2 className="font-semibold text-text">Prepare subjects from CSV</h2>
          <p className="mt-1 text-sm text-text-2">
            Upload one row per subject for batch{" "}
            {semester.batch || "shown in the CSV"}. Preview validation first; submitting
            sends the plan into the existing Dean/HOD review flow. Students still choose
            and register their own subjects in the Register tab.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              downloadFile(
                `${GET_REGISTRATION_SUBJECTS_TEMPLATE(semester.id)}&format=csv`,
                `registration-subjects-${semester.id}.csv`,
              )
            }
          >
            <Download size={15} /> Download CSV template
          </Button>
          <input
            type="file"
            accept=".csv,text/csv"
            className="max-w-full text-sm text-text-2 file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:font-medium file:text-text"
            onChange={(event) => {
              setCsvFile(event.target.files?.[0] || null);
              setCsvPreview(null);
              setCsvErrors([]);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!csvFile || csvBusy}
            onClick={() => uploadCsv(true)}
          >
            {csvBusy ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Upload size={15} />
            )}
            Review upload
          </Button>
        </div>
        {csvPreview && (
          <div className="rounded-lg border border-border bg-surface-2 p-4 text-sm">
            <p className="font-semibold text-text">Preview passed</p>
            <p className="mt-1 text-text-2">
              {csvPreview.validRows} subject rows are valid for batch{" "}
              {semester.batch}. No student registrations are created by this upload.
            </p>
            {csvPreview.preview?.length > 0 && (
              <div className="mt-3 max-h-64 overflow-auto rounded border border-border">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="sticky top-0 bg-surface-1 text-text-3">
                    <tr>
                      {["Branch", "Year", "Code", "Subject", "Type", "Credits"].map(
                        (heading) => (
                          <th key={heading} className="px-3 py-2 font-semibold">
                            {heading}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {csvPreview.preview.map((row: any, index: number) => (
                      <tr
                        key={`${row.branch}-${row.officialCode}-${index}`}
                        className="border-t border-border"
                      >
                        <td className="px-3 py-2">{row.branch}</td>
                        <td className="px-3 py-2">{row.academicYear}</td>
                        <td className="px-3 py-2 font-mono">{row.officialCode}</td>
                        <td className="px-3 py-2">{row.subjectName}</td>
                        <td className="px-3 py-2">{row.subjectType}</td>
                        <td className="px-3 py-2">{row.credits}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {csvPreview.previewTruncated && (
                  <p className="px-3 py-2 text-caption text-text-3">
                    Showing first 100 rows. Review the full CSV before submission.
                  </p>
                )}
              </div>
            )}
            <Button
              type="button"
              className="mt-3"
              disabled={csvBusy || csvPreview.errors?.length > 0}
              onClick={() => uploadCsv(false)}
            >
              {csvBusy && <Loader2 size={15} className="animate-spin" />}
              Submit subject plan for review
            </Button>
          </div>
        )}
        {csvErrors.length > 0 && (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm"
          >
            <p className="font-semibold text-danger">
              Upload needs attention ({csvErrors.length} issue{csvErrors.length === 1 ? "" : "s"})
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-text-2">
              {csvErrors.slice(0, 10).map((error, index) => (
                <li key={`${error.row || "row"}-${index}`}>
                  {error.row ? `Row ${error.row}: ` : ""}
                  {error.message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className={cn(adminCardClass, "p-5 space-y-4")}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {[
            { label: "Branch", value: branch, onChange: setBranch, options: BRANCH_OPTIONS },
            { label: "Year", value: year, onChange: setYear, options: YEAR_OPTIONS },
          ].map((f) => (
            <div key={f.label} className="space-y-1">
              <span className={adminLabelClass}>{f.label}</span>
              <div className="relative">
                <select
                  value={f.value}
                  onChange={(e) => f.onChange(e.target.value)}
                  className={adminSelectClass}
                >
                  {f.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-text-3 pointer-events-none"
                />
              </div>
            </div>
          ))}
        </div>
        <p className="text-caption text-text-2">
          <span className="font-semibold">Internal code</span> — stable system ID (do not change).{" "}
          <span className="font-semibold">Academic code</span> — official code on registration slips, grade sheets, and exports.
        </p>
      </div>

      <Table
          loading={loading}
          sticky
          stack="wide"
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          onRowClick={openEdit}
          empty={<EmptyState title="No subjects for these filters" body="Try another branch or year." />}
        />

      <AdminDialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title="Edit subject"
        description={
          editing ? (
            <>
              Internal: <span className="font-mono">{editing.subject.code}</span>
            </>
          ) : undefined
        }
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void saveEdit()} disabled={saving}>
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <label className={adminLabelClass}>Display name</label>
            <input
              className={adminInputClass}
              value={form.customName}
              onChange={(e) => setForm({ ...form, customName: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <label className={adminLabelClass}>Academic code</label>
            <input
              className={cn(adminInputClass, "font-mono")}
              placeholder="e.g. 23PEG1201"
              value={form.customCode}
              onChange={(e) =>
                setForm({ ...form, customCode: e.target.value.toUpperCase() })
              }
            />
          </div>
          <div className="space-y-2">
            <label className={adminLabelClass}>Credits</label>
            <input
              type="number"
              className={adminInputClass}
              value={form.customCredits}
              onChange={(e) =>
                setForm({ ...form, customCredits: parseInt(e.target.value, 10) || 0 })
              }
            />
          </div>
        </div>
      </AdminDialog>
    </div>
  );
}
