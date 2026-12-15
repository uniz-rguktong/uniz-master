import { useState } from "react";
import { Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { apiRequest, downloadFile } from "../../../api/apiClient";
import {
  GET_REGISTRATION_SUBJECTS_TEMPLATE,
  UPLOAD_REGISTRATION_SUBJECTS,
} from "../../../api/endpoints";
import { AdminDialog } from "../../../components/admin/AdminDialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/utils/toast-ref";

export type ImportSemester = {
  id: string;
  name: string;
  batch?: string | null;
  status?: string;
};

const ACCEPTED_FILES =
  ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function SemesterSubjectImportPanel({
  semester,
  onSubmitted,
}: {
  semester: ImportSemester;
  onSubmitted?: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [errors, setErrors] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  const upload = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    setErrors([]);
    const body = new FormData();
    body.append("file", file);
    body.append("semesterId", semester.id);
    body.append("dryRun", String(dryRun));
    try {
      const result = await apiRequest<any>(UPLOAD_REGISTRATION_SUBJECTS, {
        method: "POST",
        body,
      });
      if (!result.ok) {
        setErrors(result.errors || [{ message: result.message }]);
        setPreview(null);
        return;
      }
      if (dryRun) {
        setPreview(result.data);
      } else {
        setPreview(null);
        setFile(null);
        toast.success("Subject plan submitted for review");
        onSubmitted?.();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-2">
        {semester.batch
          ? `Upload one row per subject for batch ${semester.batch}.`
          : "Upload one row per subject, including its batch."}{" "}
        Review validation first; submitting sends the plan into the Dean/HOD
        review flow. Students still choose and register their own subjects in
        the Register tab — this upload never enrolls them.
      </p>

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
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            downloadFile(
              GET_REGISTRATION_SUBJECTS_TEMPLATE(semester.id),
              `registration-subjects-${semester.id}.xlsx`,
            )
          }
        >
          <Download size={15} /> Download Excel template
        </Button>
      </div>

      <div className="space-y-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-sm font-medium text-text hover:bg-tint focus-within:ring-2 focus-within:ring-ring">
          <FileSpreadsheet size={15} />
          Choose CSV or Excel file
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
        <p className="text-caption text-text-3">
          {file
            ? `Selected: ${file.name}`
            : "CSV or Excel (.xlsx). One row per subject allocation."}
        </p>
      </div>

      <Button
        type="button"
        variant="secondary"
        disabled={!file || busy}
        onClick={() => upload(true)}
      >
        {busy ? (
          <Loader2 size={15} className="animate-spin" />
        ) : (
          <Upload size={15} />
        )}
        Review upload
      </Button>

      {preview && (
        <div className="rounded-lg border border-border bg-surface-2 p-4 text-sm">
          <p className="font-semibold text-text">Preview passed</p>
          <p className="mt-1 text-text-2">
            {preview.validRows} subject rows are valid
            {semester.batch ? ` for batch ${semester.batch}` : ""}. No student
            registrations are created by this upload.
          </p>
          {preview.preview?.length > 0 && (
            <div className="mt-3 max-h-64 overflow-auto rounded border border-border">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="sticky top-0 bg-surface-1 text-text-3">
                  <tr>
                    {[
                      "Branch",
                      "Year",
                      "Batch",
                      "Code",
                      "Subject",
                      "Type",
                      "Credits",
                    ].map((heading) => (
                      <th key={heading} className="px-3 py-2 font-semibold">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.preview.map((row: any, index: number) => (
                    <tr
                      key={`${row.branch}-${row.officialCode}-${index}`}
                      className="border-t border-border"
                    >
                      <td className="px-3 py-2">{row.branch}</td>
                      <td className="px-3 py-2">{row.academicYear}</td>
                      <td className="px-3 py-2">{row.batch}</td>
                      <td className="px-3 py-2 font-mono">
                        {row.officialCode}
                      </td>
                      <td className="px-3 py-2">{row.subjectName}</td>
                      <td className="px-3 py-2">{row.subjectType}</td>
                      <td className="px-3 py-2">{row.credits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.previewTruncated && (
                <p className="px-3 py-2 text-caption text-text-3">
                  Showing first 100 rows. Review the full file before
                  submission.
                </p>
              )}
            </div>
          )}
          <Button
            type="button"
            className="mt-3"
            disabled={busy || preview.errors?.length > 0}
            onClick={() => upload(false)}
          >
            {busy && <Loader2 size={15} className="animate-spin" />}
            Submit subject plan for review
          </Button>
        </div>
      )}

      {errors.length > 0 && (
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
              <li key={`${error.row || "row"}-${index}`}>
                {error.row &&
                !String(error.message).includes(`Row ${error.row}`)
                  ? `Row ${error.row}: `
                  : ""}
                {error.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function SemesterSubjectImportDialog({
  semester,
  onClose,
  onSubmitted,
}: {
  semester: ImportSemester | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  return (
    <AdminDialog
      open={!!semester}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Import subjects"
      description={
        semester ? `CSV or Excel subject plan for ${semester.name}.` : undefined
      }
      maxWidth="max-w-4xl"
    >
      {semester && (
        <SemesterSubjectImportPanel
          key={semester.id}
          semester={semester}
          onSubmitted={onSubmitted}
        />
      )}
    </AdminDialog>
  );
}

export default SemesterSubjectImportDialog;
