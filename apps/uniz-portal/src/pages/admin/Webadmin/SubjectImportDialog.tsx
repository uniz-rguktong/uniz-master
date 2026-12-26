import { useState } from "react";
import { FileDown } from "lucide-react";
import { apiRequest, downloadFile } from "../../../api/apiClient";
import { SUBJECT_IMPORT, SUBJECT_TEMPLATE } from "../../../api/endpoints";
import { FileUploader } from "../../../components/ui/FileUploader";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
} from "@/components/ui/alert-dialog";
import { toast } from "@/utils/toast-ref";
import { cn } from "@/lib/utils";
import {
  adminModalShellClass,
  adminModalTitleClass,
  adminModalDescClass,
} from "../../../components/admin/admin-ui";

type Result = {
  ok?: boolean;
  message?: string;
  summary?: { create: number; update: number; total: number };
  errors?: Array<{ row?: number; message: string }>;
  errorCount?: number;
  created?: number;
  updated?: number;
};

export default function SubjectImportDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<Result | null>(null);

  const reset = () => {
    setFile(null);
    setCheck(null);
  };
  const close = () => {
    reset();
    onOpenChange(false);
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await apiRequest<Result>(SUBJECT_IMPORT(dryRun), {
        method: "POST",
        body,
      });
      const data: Result = res.ok
        ? res.data
        : {
            ok: false,
            message: res.message,
            errors: res.errors as Result["errors"],
            errorCount: res.errorCount,
          };
      if (!dryRun && data.ok) {
        toast.success(`${data.created ?? 0} added, ${data.updated ?? 0} updated`);
        close();
        onDone();
        return;
      }
      setCheck(data);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <AlertDialogContent
        className={cn("max-h-[90vh] max-w-xl overflow-y-auto", adminModalShellClass)}
      >
        <AlertDialogHeader className="flex flex-col items-start gap-1.5 p-6 pb-3 text-left sm:p-8 sm:pb-3">
          <AlertDialogTitle className={adminModalTitleClass}>Import subjects</AlertDialogTitle>
          <AlertDialogDescription className={adminModalDescClass}>
            Fill the template and check it before importing. A code that already
            exists is updated.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-5 px-6 pb-6 sm:px-8 sm:pb-8">
          <Button
            type="button"
            variant="outline"
            onClick={() => downloadFile(SUBJECT_TEMPLATE, "uniz-subjects-template.xlsx")}
          >
            <FileDown size={16} />
            Download template
          </Button>

          <FileUploader
            onFileSelect={(f: File | null) => {
              setFile(f);
              setCheck(null);
            }}
            label="Select the subjects .xlsx"
            description="Drag and drop the filled template."
            isUploading={busy}
            isError={Boolean(check && !check.ok)}
            progress={busy ? 50 : 0}
          />

          {check?.ok && check.summary ? (
            <Alert tone="success" title="File is ready to import">
              {check.summary.create} new, {check.summary.update} updated.
            </Alert>
          ) : null}

          {check && !check.ok ? (
            <div className="space-y-3">
              <Alert tone="error" title={check.message || "The file needs fixes."}>
                {check.errorCount
                  ? `${check.errorCount} problem${check.errorCount === 1 ? "" : "s"} found. Nothing was changed.`
                  : "Nothing was changed."}
              </Alert>
              <ul className="max-h-48 divide-y divide-border overflow-y-auto text-dense">
                {(check.errors || []).slice(0, 100).map((issue, n) => (
                  <li key={n} className="break-words py-2 text-text-2">
                    {issue.row ? (
                      <span className="font-medium text-head">Row {issue.row}: </span>
                    ) : null}
                    {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            {check?.ok ? (
              <Button type="button" disabled={busy} isLoading={busy} onClick={() => send(false)}>
                Import
              </Button>
            ) : (
              <Button
                type="button"
                disabled={!file || busy}
                isLoading={busy}
                onClick={() => send(true)}
              >
                Check file
              </Button>
            )}
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
