import { useState } from "react";
import { FileDown } from "lucide-react";
import { apiRequest, downloadFile } from "../../../api/apiClient";
import { FACULTY_CHECK, FACULTY_IMPORT, FACULTY_TEMPLATE } from "../../../api/endpoints";
import { FileUploader } from "../../../components/ui/FileUploader";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { toast } from "@/utils/toast-ref";
import { adminLabelClass } from "../../../components/admin/admin-ui";

type Issue = { sheet?: string; row?: number; message: string };
type Result = {
  ok?: boolean;
  success?: boolean;
  message?: string;
  summary?: { create: number; update: number; total: number };
  errors?: Issue[];
  errorCount?: number;
  warnings?: Issue[];
  created?: number;
  updated?: number;
  failed?: Array<{ username: string; message: string }>;
};

export default function FacultyExcelImport({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Result | null>(null);
  const [checkedKey, setCheckedKey] = useState("");
  const [applied, setApplied] = useState<Result | null>(null);

  const fileKey = file ? `${file.name}:${file.size}:${file.lastModified}` : "";
  const canImport = Boolean(
    file && check?.ok && checkedKey === fileKey && !busy && !applied,
  );

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await apiRequest<Result>(dryRun ? FACULTY_CHECK : FACULTY_IMPORT, {
        method: "POST",
        body,
      });
      const data: Result = res.ok
        ? res.data
        : {
            ok: false,
            message: res.message,
            errors: res.errors as Issue[] | undefined,
            errorCount: res.errorCount,
          };
      if (dryRun) {
        setCheck(data);
        setCheckedKey(fileKey);
        setApplied(null);
        if (data.ok) toast.success("File is valid. Review the summary, then import.");
        else toast.error("The file needs fixes. See the list below.");
        return;
      }
      setApplied(data);
      setCheck(null);
      if (data.ok) {
        toast.success(`${data.created ?? 0} created, ${data.updated ?? 0} updated`);
        onDone();
      } else {
        toast.error("Some accounts could not be created. See the list below.");
        onDone();
      }
    } finally {
      setBusy(false);
    }
  };

  const issues = check?.errors || [];
  const summary = check?.summary;

  return (
    <div className="w-full space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-[16px] font-semibold tracking-tight text-text">
            Import from Excel
          </h3>
          <p className="text-[13px] text-text-2">
            Only the UniZ faculty template is accepted. It is filled with the
            current staff, so you can edit and upload it again. New accounts
            start with the password username@rguktong and must change it at
            first login.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="compact"
          onClick={() => downloadFile(FACULTY_TEMPLATE, "uniz-faculty-template.xlsx")}
        >
          <FileDown size={14} />
          Download template
        </Button>
      </div>

      <div className="rounded-lg border border-dashed border-border-strong bg-surface p-4">
        <FileUploader
          onFileSelect={(f: File | null) => {
            setFile(f);
            setCheck(null);
            setCheckedKey("");
            setApplied(null);
          }}
          label="Select the faculty .xlsx"
          description="Drag and drop the filled template."
          isUploading={busy}
          isSuccess={Boolean(applied?.ok)}
          isError={Boolean(check && !check.ok)}
          progress={busy ? 50 : 0}
        />
      </div>

      <div className="flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" disabled={!file || busy} isLoading={busy && !canImport} onClick={() => send(true)}>
          Check file
        </Button>
        <Button type="button" disabled={!canImport} isLoading={busy && canImport} onClick={() => send(false)}>
          Import
        </Button>
      </div>

      {summary && check?.ok ? (
        <dl className="grid grid-cols-3 gap-4">
          {[
            ["New accounts", summary.create],
            ["Updated", summary.update],
            ["Total rows", summary.total],
          ].map(([k, v]) => (
            <div key={String(k)}>
              <dt className={adminLabelClass}>{k}</dt>
              <dd className="text-body font-medium text-head">{String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {check && !check.ok ? (
        <div className="space-y-3">
          <Alert tone="error" title={check.message || "The file needs fixes."}>
            {check.errorCount ? `${check.errorCount} problem${check.errorCount === 1 ? "" : "s"} found.` : "Nothing was changed."}
          </Alert>
          <ul className="divide-y divide-border text-dense">
            {issues.slice(0, 100).map((i, n) => (
              <li key={n} className="py-2">
                <span className="font-medium text-head">
                  {i.sheet}
                  {i.row ? `, row ${i.row}` : ""}
                </span>
                <span className="text-text-2"> — {i.message}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {check?.warnings && check.warnings.length > 0 ? (
        <ul className="divide-y divide-border text-dense text-text-2">
          {check.warnings.slice(0, 50).map((w, n) => (
            <li key={n} className="py-2">
              Row {w.row} — {w.message}
            </li>
          ))}
        </ul>
      ) : null}

      {applied?.failed && applied.failed.length > 0 ? (
        <Alert tone="error" title="Some accounts were not created">
          <ul className="mt-2 space-y-1 text-dense">
            {applied.failed.map((f) => (
              <li key={f.username}>
                {f.username}: {f.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
    </div>
  );
}
