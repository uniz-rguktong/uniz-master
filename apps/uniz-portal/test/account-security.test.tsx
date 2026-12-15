import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSecurity } from "../src/components/security/AccountSecurity";

const mounts: Array<{ root: Root; host: HTMLElement }> = [];

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  for (const mount of mounts.splice(0)) {
    act(() => mount.root.unmount());
    mount.host.remove();
  }
});

describe("account security", () => {
  it("lists signed-in devices and registered passkeys", async () => {
    (window as { PublicKeyCredential?: unknown }).PublicKeyCredential =
      function PublicKeyCredential() {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/auth/sessions")) {
          return jsonResponse({
            success: true,
            data: {
              sessions: [
                {
                  id: "session-1",
                  device: "Chrome on macOS",
                  ip: "10.0.0.4",
                  createdAt: "2026-12-14T05:00:00.000Z",
                  lastSeenAt: "2026-12-14T05:30:00.000Z",
                  expiresAt: "2026-12-21T05:00:00.000Z",
                  current: true,
                },
              ],
            },
          });
        }
        if (url.endsWith("/auth/passkeys")) {
          return jsonResponse({
            success: true,
            data: {
              passkeys: [
                {
                  id: "passkey-1",
                  label: "Passkey 1 · Chrome",
                  deviceType: "multiDevice",
                  backedUp: true,
                  createdAt: "2026-12-13T05:00:00.000Z",
                  lastUsedAt: null,
                },
              ],
            },
          });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounts.push({ root, host });

    await act(async () => {
      root.render(<AccountSecurity />);
    });

    await vi.waitFor(() => {
      expect(host.textContent).toContain("Chrome on macOS");
      expect(host.textContent).toContain("This device");
      expect(host.textContent).toContain("Passkey 1 · Chrome");
      expect(host.textContent).toContain("Synced");
    });
  });
});
