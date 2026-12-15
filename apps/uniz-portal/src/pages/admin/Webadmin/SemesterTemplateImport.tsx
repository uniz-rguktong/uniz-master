import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import { apiRequest, downloadFile } from "../../../api/apiClient";
import { GET_SEMESTER_TEMPLATE, IMPORT_SEMESTER } from "../../../api/endpoints";
import { AdminDialog } from "../../../components/admin/AdminDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/utils/toast-ref";

type TemplateSubject = {
  row: number;
  branch: string;
  academicYear: string;
  batch: string;
  officialCode: string;
  subjectName: string;
  subjectType: string;
  mode: string;
  credits: number;
  delivery: string;
  electiveGroupCode?: string;
  electiveGroupName?: string;
  electiveLimit?: number;
  isMandatory: boolean;
};

type TemplateGroup = {
  branch: string;
  academicYear: string;
  groupCode: string;
  groupName: string;
  selectionLimit: number;
};

type TemplatePreview = {
  valid: boolean;
  semester: {
    id: string;
    name: string;
    academicYear: string;
    batch: string;
    program: string;
    registrationStart: string;
    registrationEnd: string;
    semesterStart: string;
    semesterEnd: string;
  };
  counts: {
    subjects: number;
    mandatorySubjects: number;
    electiveSubjects: number;
    electiveGroups: number;
    branches: number;
  };
  subjects: TemplateSubject[];
  subjectsTruncated: boolean;
  electiveGroups: TemplateGroup[];
  errors: Array<{ sheet?: string; row?: number; message: string }>;
};

const ACCEPTED_FILES =
  ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function displayDate(value?: string) {
  if (!value) return "Not set";
  return value;
}

export function SemesterTemplateImportDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [errors, setErrors] = useState<
    Array<{ sheet?: string; row?: number; message: string }>
  >([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setPreview(null);
    setErrors([]);
    setBusy(false);
  }, [open]);

  const upload = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    setErrors([]);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("dryRun", String(dryRun));
      const result = await apiRequest<TemplatePreview>(IMPORT_SEMESTER, {
        method: "POST",
        body,
      });
      if (!result.ok) {
        const nextErrors = result.errors || [{ message: result.message }];
        setErrors(nextErrors);
        setPreview((current) =>
          current ? { ...current, valid: false, errors: nextErrors } : current,
        );
        return;
      }
      if (dryRun) {
        setPreview(result.data);
        if (result.data.valid) {
          toast.success("Template is ready to create");
        }
      } else {
        toast.success("Semester created as draft");
        onCreated();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Create semester from template"
      description="Download the workbook, fill semester details, subjects, and elective groups, then upload it. The semester is created as a draft; students are never enrolled by this upload."
      maxWidth="max-w-5xl"
      className="max-h-[90vh] overflow-y-auto"
    >
      <div className="space-y-5">
        <section className="rounded-lg border border-border bg-surface-2/50 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-caption font-semibold text-text-3">Step 1</p>
              <h3 className="mt-1 text-base font-semibold text-text">
                Download the workbook
              </h3>
              <p className="mt-1 text-sm text-text-2">
                One Excel file with Semester, Subjects, and Elective Groups
                sheets. The Example sheet shows how to fill every column.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                downloadFile(
                  GET_SEMESTER_TEMPLATE,
                  "semester-creation-template.xlsx",
                )
              }
            >
              <Download size={15} /> Download Excel template
            </Button>
          </div>
        </section>

        <section className="rounded-lg border border-border bg-surface p-5">
          <p className="text-caption font-semibold text-text-3">Step 2</p>
          <h3 className="mt-1 text-base font-semibold text-text">
            Upload the filled workbook
          </h3>
          <p className="mt-1 text-sm text-text-2">
            Use .xlsx only. The template has three sheets, so CSV cannot carry
            the full semester plan.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface-2 px-4 py-2 text-sm font-medium text-text hover:bg-tint focus-within:ring-2 focus-within:ring-ring">
              <FileSpreadsheet size={16} />
              Choose Excel file
              <input
                type="file"
                accept={ACCEPTED_FILES}
                className="sr-only"
                onChange={(event) => {
                  setFile(event.target.files?.[0] || null);
                  setPreview(null);
                  setErrors([]);
                }}
              />
            </label>
            <span className="min-w-0 break-words text-sm text-text-3">
              {file ? `Selected: ${file.name}` : "No file selected"}
            </span>
          </div>

          <Button
            type="button"
            className="mt-4"
            disabled={!file || busy}
            onClick={() => upload(true)}
          >
            {busy ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Upload size={15} />
            )}
            Review template
          </Button>
        </section>

        {preview && (
          <section className="space-y-4 rounded-lg border border-border bg-surface-2/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-caption font-semibold text-text-3">Step 3</p>
                <h3 className="mt-1 text-base font-semibold text-text">
                  Review before creating
                </h3>
              </div>
              <Badge tone={preview.valid ? "success" : "error"}>
                {preview.valid ? "Ready" : "Needs attention"}
              </Badge>
            </div>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Semester", preview.semester.name || "Not set"],
                ["Semester ID", preview.semester.id || "Not set"],
                ["Batch", preview.semester.batch || "Not set"],
                ["Academic year", preview.semester.academicYear || "Not set"],
                ["Program", preview.semester.program || "B.Tech"],
                [
                  "Registration",
                  `${displayDate(preview.semester.registrationStart)} to ${displayDate(preview.semester.registrationEnd)}`,
                ],
                [
                  "Semester dates",
                  `${displayDate(preview.semester.semesterStart)} to ${displayDate(preview.semester.semesterEnd)}`,
                ],
                ["Branches", String(preview.counts.branches)],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-md border border-border bg-surface px-3 py-2"
                >
                  <dt className="text-caption font-semibold text-text-3">
                    {label}
                  </dt>
                  <dd className="mt-0.5 break-words text-sm font-medium text-text">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="flex flex-wrap gap-3 text-sm">
              <Badge tone="neutral">{preview.counts.subjects} subjects</Badge>
              <Badge tone="neutral">
                {preview.counts.mandatorySubjects} mandatory
              </Badge>
              <Badge tone="neutral">
                {preview.counts.electiveSubjects} elective or optional
              </Badge>
              <Badge tone="neutral">
                {preview.counts.electiveGroups} elective groups
              </Badge>
            </div>

            {preview.errors.length > 0 && (
              <div
                role="alert"
                className="rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm"
              >
                <p className="font-semibold text-danger">
                  Fix these before creating ({preview.errors.length} issue
                  {preview.errors.length === 1 ? "" : "s"})
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-text-2">
                  {preview.errors.slice(0, 20).map((error, index) => (
                    <li
                      key={`${error.sheet || "sheet"}-${error.row || "row"}-${index}`}
                    >
                      {error.sheet ? `${error.sheet}: ` : ""}
                      {error.message}
                    </li>
                  ))}
                </ul>
                {preview.errors.length > 20 && (
                  <p className="mt-2 text-caption text-text-3">
                    Showing the first 20 issues. Fix those and review again.
                  </p>
                )}
              </div>
            )}

            {preview.subjects.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="max-h-72 overflow-auto">
                  <table className="w-full min-w-[820px] text-left text-xs">
                    <thead className="sticky top-0 bg-surface-1 text-text-3">
                      <tr>
                        {[
                          "Row",
                          "Branch",
                          "Year",
                          "Batch",
                          "Code",
                          "Subject",
                          "Type",
                          "Credits",
                          "Mandatory",
                        ].map((heading) => (
                          <th key={heading} className="px-3 py-2 font-semibold">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.subjects.map((subject) => (
                        <tr
                          key={`${subject.row}-${subject.branch}-${subject.officialCode}`}
                          className="border-t border-border"
                        >
                          <td className="px-3 py-2 text-text-3">
                            {subject.row}
                          </td>
                          <td className="px-3 py-2">{subject.branch}</td>
                          <td className="px-3 py-2">{subject.academicYear}</td>
                          <td className="px-3 py-2">{subject.batch}</td>
                          <td className="px-3 py-2 font-mono">
                            {subject.officialCode}
                          </td>
                          <td className="px-3 py-2">{subject.subjectName}</td>
                          <td className="px-3 py-2">{subject.subjectType}</td>
                          <td className="px-3 py-2">{subject.credits}</td>
                          <td className="px-3 py-2">
                            {subject.isMandatory ? "Yes" : "No"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {preview.subjectsTruncated && (
                  <p className="border-t border-border px-3 py-2 text-caption text-text-3">
                    Showing the first 100 subjects. All rows in the workbook
                    will be created.
                  </p>
                )}
              </div>
            )}

            {preview.electiveGroups.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="max-h-56 overflow-auto">
                  <table className="w-full min-w-[620px] text-left text-xs">
                    <thead className="sticky top-0 bg-surface-1 text-text-3">
                      <tr>
                        {[
                          "Branch",
                          "Year",
                          "Group code",
                          "Group name",
                          "Limit",
                        ].map((heading) => (
                          <th key={heading} className="px-3 py-2 font-semibold">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.electiveGroups.map((group) => (
                        <tr
                          key={`${group.branch}-${group.groupCode}`}
                          className="border-t border-border"
                        >
                          <td className="px-3 py-2">{group.branch}</td>
                          <td className="px-3 py-2">{group.academicYear}</td>
                          <td className="px-3 py-2 font-mono">
                            {group.groupCode}
                          </td>
                          <td className="px-3 py-2">{group.groupName}</td>
                          <td className="px-3 py-2">{group.selectionLimit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-caption text-text-3">
                Creating a semester never enrolls students. They register
                themselves after approval.
              </p>
              <Button
                type="button"
                disabled={busy || !preview.valid}
                onClick={() => upload(false)}
              >
                {busy ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={15} />
                )}
                Create semester as draft
              </Button>
            </div>
          </section>
        )}

        {!preview && errors.length > 0 && (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm"
          >
            <p className="font-semibold text-danger">
              Upload needs attention ({errors.length} issue
              {errors.length === 1 ? "" : "s"})
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-text-2">
              {errors.slice(0, 10).map((error, index) => (
                <li
                  key={`${error.sheet || "sheet"}-${error.row || "row"}-${index}`}
                >
                  {error.sheet ? `${error.sheet}: ` : ""}
                  {error.message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </AdminDialog>
  );
}

export default SemesterTemplateImportDialog;
