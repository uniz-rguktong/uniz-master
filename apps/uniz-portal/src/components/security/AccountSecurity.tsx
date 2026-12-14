import { useCallback, useEffect, useState } from "react";
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import {
  Fingerprint,
  KeyRound,
  MonitorSmartphone,
  Plus,
  Smartphone,
  Trash2,
} from "lucide-react";
import { apiRequest } from "@/api/apiClient";
import {
  AUTH_SESSION,
  AUTH_SESSIONS,
  AUTH_SESSIONS_REVOKE_OTHERS,
  PASSKEY_DELETE,
  PASSKEY_REGISTER_OPTIONS,
  PASSKEY_REGISTER_VERIFY,
  PASSKEYS,
} from "@/api/endpoints";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Table, type TableColumn } from "@/components/ui/table";
import { toast } from "@/utils/toast-ref";
import { formatDateTime } from "@/utils/timeUtils";

type SessionRow = {
  id: string;
  device: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
};

type PasskeyRow = {
  id: string;
  label: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

type ConfirmState = {
  title: string;
  body: string;
  confirmLabel: string;
  action: () => Promise<void>;
};

function deviceIcon(device: string) {
  return /iphone|android|pixel|galaxy|phone/i.test(device)
    ? Smartphone
    : MonitorSmartphone;
}

export function AccountSecurity() {
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [passkeysLoading, setPasskeysLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const passkeysSupported =
    typeof window !== "undefined" && "PublicKeyCredential" in window;

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    const result = await apiRequest<{ sessions: SessionRow[] }>(AUTH_SESSIONS, {
      method: "GET",
    });
    if (result.ok) {
      setSessions(result.data.sessions || []);
    } else if (result.status !== 401) {
      toast.error(result.message);
    }
    setSessionsLoading(false);
  }, []);

  const loadPasskeys = useCallback(async () => {
    setPasskeysLoading(true);
    const result = await apiRequest<{ passkeys: PasskeyRow[] }>(PASSKEYS, {
      method: "GET",
    });
    if (result.ok) {
      setPasskeys(result.data.passkeys || []);
    } else if (result.status !== 401) {
      toast.error(result.message);
    }
    setPasskeysLoading(false);
  }, []);

  useEffect(() => {
    void loadSessions();
    void loadPasskeys();
  }, [loadSessions, loadPasskeys]);

  const signOutSession = async (session: SessionRow) => {
    const result = await apiRequest(AUTH_SESSION(session.id), {
      method: "DELETE",
    });
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("That device has been signed out.");
    await loadSessions();
  };

  const signOutOtherSessions = async () => {
    const result = await apiRequest<{ revoked: number }>(
      AUTH_SESSIONS_REVOKE_OTHERS,
      { method: "POST" },
    );
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(
      result.data.revoked > 0
        ? "Other devices have been signed out."
        : "No other devices were signed in.",
    );
    await loadSessions();
  };

  const addPasskey = async () => {
    setBusy(true);
    try {
      const options = await apiRequest<{
        options: PublicKeyCredentialCreationOptionsJSON;
      }>(PASSKEY_REGISTER_OPTIONS, { method: "POST" });
      if (!options.ok) {
        toast.error(options.message);
        return;
      }

      const response = await startRegistration({
        optionsJSON: options.data.options,
      });

      const verified = await apiRequest(PASSKEY_REGISTER_VERIFY, {
        method: "POST",
        body: JSON.stringify({ response }),
      });
      if (!verified.ok) {
        toast.error(verified.message);
        return;
      }
      toast.success("Passkey added. You can use it the next time you sign in.");
      await loadPasskeys();
    } catch (error: any) {
      if (error?.name === "NotAllowedError" || error?.name === "AbortError") {
        toast.error("Passkey setup was cancelled.");
      } else if (error?.name === "InvalidStateError") {
        toast.error("This device already has a passkey for uniZ.");
      } else {
        toast.error("Could not add a passkey on this device.");
      }
    } finally {
      setBusy(false);
    }
  };

  const removePasskey = async (passkey: PasskeyRow) => {
    const result = await apiRequest(PASSKEY_DELETE(passkey.id), {
      method: "DELETE",
    });
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Passkey removed.");
    await loadPasskeys();
  };

  const runConfirm = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    try {
      await confirm.action();
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  const otherSessions = sessions.filter((session) => !session.current);

  const columns: TableColumn<SessionRow>[] = [
    {
      id: "device",
      header: "Device",
      primary: true,
      clip: false,
      grow: true,
      cell: (row) => {
        const Icon = deviceIcon(row.device);
        return (
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint text-text-2">
              <Icon size={18} strokeWidth={1.75} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate font-medium text-head">
                  {row.device}
                </span>
                {row.current ? <Badge tone="success">This device</Badge> : null}
              </div>
              <p className="mt-0.5 truncate text-small text-text-2">
                {row.ip || "Unknown IP"} · Signed in{" "}
                {formatDateTime(row.createdAt)}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: "createdAt",
      header: "Signed in",
      label: "Signed in",
      meta: true,
      width: 190,
      cell: (row) => (
        <span className="text-text-2">{formatDateTime(row.createdAt)}</span>
      ),
    },
    {
      id: "actions",
      header: "",
      actions: true,
      width: 110,
      cell: (row) =>
        row.current ? null : (
          <Button
            variant="ghost"
            size="compact"
            type="button"
            onClick={() =>
              setConfirm({
                title: "Sign out this device?",
                body: `${row.device} will need to sign in again. Your current session stays active.`,
                confirmLabel: "Sign out device",
                action: () => signOutSession(row),
              })
            }
          >
            Sign out
          </Button>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <Panel
        title="Active sessions"
        lede="Every device signed in to your account. Sign out anything you do not recognise."
      >
        <Table
          columns={columns}
          rows={sessions}
          getRowId={(row) => row.id}
          loading={sessionsLoading}
          skeletonRows={3}
          toolbar={
            <>
              <p className="text-small text-text-2">
                {otherSessions.length > 0
                  ? `${otherSessions.length} other ${otherSessions.length === 1 ? "device" : "devices"} signed in`
                  : "Only this device is signed in"}
              </p>
              <Button
                variant="outline"
                size="compact"
                type="button"
                disabled={otherSessions.length === 0}
                onClick={() =>
                  setConfirm({
                    title: "Sign out other devices?",
                    body: "All other devices will need to sign in again. This device stays signed in.",
                    confirmLabel: "Sign out others",
                    action: signOutOtherSessions,
                  })
                }
              >
                Sign out other devices
              </Button>
            </>
          }
          empty={
            <EmptyState
              icon={MonitorSmartphone}
              title="No sessions found"
              body="Sessions appear here after you sign in. If you just changed your password, sign in again."
            />
          }
        />
      </Panel>

      <Panel
        title="Passkeys"
        lede="Optional. Use your fingerprint, face, or screen lock to sign in instead of typing a password."
      >
        <div className="space-y-5">
          {!passkeysSupported && (
            <Alert
              tone="neutral"
              title="Adding a passkey is not supported in this browser"
            >
              Use a browser and device with Touch ID, Face ID, Windows Hello, or
              a security key. Your password works everywhere.
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-small text-text-2">
              Passkeys are stored on your device. Your password still works.
            </p>
            {passkeysSupported ? (
              <Button
                type="button"
                size="compact"
                loading={busy}
                disabled={busy || passkeys.length >= 10}
                onclickFunction={addPasskey}
              >
                <Plus size={16} aria-hidden />
                Add passkey
              </Button>
            ) : null}
          </div>

          {passkeysLoading ? (
            <div className="space-y-2" aria-busy="true">
              {[0, 1].map((row) => (
                <div
                  key={row}
                  className="h-16 animate-pulse rounded-lg bg-surface-2/70"
                />
              ))}
            </div>
          ) : passkeys.length === 0 ? (
            <EmptyState
              icon={Fingerprint}
              title="No passkeys yet"
              body="Add one on this device, then use it from the sign-in page. It is optional and can be removed at any time."
            />
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {passkeys.map((passkey) => (
                <li
                  key={passkey.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tint text-text-2">
                      <KeyRound size={18} strokeWidth={1.75} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-head">
                          {passkey.label}
                        </span>
                        {passkey.backedUp ? (
                          <Badge tone="neutral">Synced</Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-small text-text-2">
                        Added {formatDateTime(passkey.createdAt)}
                        {passkey.lastUsedAt
                          ? ` · Last used ${formatDateTime(passkey.lastUsedAt)}`
                          : " · Not used yet"}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="compact"
                    type="button"
                    onClick={() =>
                      setConfirm({
                        title: "Remove this passkey?",
                        body: `${passkey.label} will stop working for sign-in. You can add it again later.`,
                        confirmLabel: "Remove passkey",
                        action: () => removePasskey(passkey),
                      })
                    }
                  >
                    <Trash2 size={15} aria-hidden />
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>

      <AlertDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-serif text-[24px] font-normal leading-8 tracking-[-0.01em] text-head">
              {confirm?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-body text-text-2">
              {confirm?.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              loading={busy}
              onclickFunction={runConfirm}
            >
              {confirm?.confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
