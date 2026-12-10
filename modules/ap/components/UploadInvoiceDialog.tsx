"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/Button";
import { validateDeclared } from "@/lib/intake/declared";
import { LIMITS_TEXT, MAX_FILES_PER_BATCH } from "@/lib/intake/limits";
import { createClient } from "@/lib/supabase/client";

type Row = { key: string; name: string; state: "checking" | "uploading" | "queued" | "rejected"; message?: string };
type StartOk = { ok: true; invoiceId: string; path: string; token: string; contentType: string };
type StartResult = StartOk | { ok: false; message: string };

const BUCKET = "invoices";

async function postJson<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, message: "Could not reach Clearpost. Check your connection and try again." };
  }
  const isJson = res.headers.get("content-type")?.includes("application/json");
  if (!isJson) return { ok: false, message: "Your session needs attention. Reload the page and sign in again." };
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) return { ok: false, message: data.error ?? "The request failed." };
  return { ok: true, data };
}

export function UploadInvoiceDialog({ disabled, disabledReason }: { disabled: boolean; disabledReason?: string }) {
  const router = useRouter();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const anyQueued = rows.some((r) => r.state === "queued");

  const patch = (key: string, next: Partial<Row>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...next } : r)));

  async function handleFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0 || busy) return;
    if (files.length > MAX_FILES_PER_BATCH) {
      setRows([{ key: "batch", name: "Too many files", state: "rejected", message: `Choose at most ${MAX_FILES_PER_BATCH} files at a time.` }]);
      return;
    }
    setBusy(true);
    const keyed = files.map((f, i) => ({ f, key: `${Date.now()}-${i}` }));
    setRows(keyed.map(({ f, key }) => ({ key, name: f.name, state: "checking" })));

    // Quick local check, so obvious problems are reported immediately; the server checks again.
    const sendable = keyed.filter(({ f, key }) => {
      const v = validateDeclared({ name: f.name, size: f.size, type: f.type });
      if (!v.ok) patch(key, { state: "rejected", message: v.message });
      return v.ok;
    });

    if (sendable.length > 0) {
      const started = await postJson<{ results: StartResult[] }>("/api/invoices/upload/start", {
        files: sendable.map(({ f }) => ({ name: f.name, size: f.size, type: f.type })),
      });
      if (!started.ok) {
        sendable.forEach(({ key }) => patch(key, { state: "rejected", message: started.message }));
      } else {
        const supabase = createClient();
        await Promise.all(
          sendable.map(async ({ f, key }, i) => {
            const r = started.data.results[i];
            if (!r || !r.ok) return patch(key, { state: "rejected", message: r && !r.ok ? r.message : "Not accepted." });
            patch(key, { state: "uploading" });
            const up = await supabase.storage.from(BUCKET).uploadToSignedUrl(r.path, r.token, f, { contentType: r.contentType });
            if (up.error) return patch(key, { state: "rejected", message: "The upload failed. Try again." });
            const done = await postJson<{ ok: true }>("/api/invoices/upload/complete", { invoiceId: r.invoiceId, name: f.name });
            if (!done.ok) return patch(key, { state: "rejected", message: done.message });
            patch(key, { state: "queued" });
          }),
        );
      }
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) setRows([]);
      }}
    >
      <Dialog.Trigger asChild>
        <Button disabled={disabled} title={disabled ? disabledReason : undefined}>
          Upload invoice
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-ink/40" />
        <Dialog.Content className="fixed left-1/2 top-24 w-[min(520px,calc(100vw-32px))] -translate-x-1/2 rounded-panel border border-line bg-surface">
          <div className="border-b border-line px-4 py-3">
            <Dialog.Title className="m-0 text-[13px] font-semibold">Upload invoices</Dialog.Title>
            <Dialog.Description className="m-0 mt-1 text-[12px] text-muted">{LIMITS_TEXT} Each file is read and checked; nothing is posted to Xero.</Dialog.Description>
          </div>
          <div className="flex flex-col gap-3 p-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleFiles(e.dataTransfer.files);
              }}
              className={`flex flex-col items-center gap-2 rounded-panel border border-dashed px-4 py-8 text-center ${dragging ? "border-accent bg-accent-tint" : "border-line-strong bg-surface-subtle"}`}
            >
              <span className="text-ink-secondary">Drop files here, or</span>
              <input
                id={inputId}
                ref={inputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                disabled={busy}
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) void handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <label htmlFor={inputId} className={`${buttonClasses("secondary", "md")} cursor-pointer has-[:focus-visible]:outline`}>
                Choose files
              </label>
            </div>

            {rows.length > 0 ? (
              <ul className="m-0 flex list-none flex-col p-0" aria-live="polite">
                {rows.map((r) => (
                  <li key={r.key} className="flex items-start justify-between gap-3 border-t border-divider py-2 first:border-t-0">
                    <span className="min-w-0 break-words">{r.name}</span>
                    <span className={`shrink-0 text-right text-[12px] ${r.state === "rejected" ? "font-medium text-flagged-fg" : r.state === "queued" ? "text-ready-fg" : "text-muted"}`}>
                      {r.state === "checking" ? "Checking" : r.state === "uploading" ? "Uploading" : r.state === "queued" ? "Received, being read" : r.message}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="flex justify-end gap-2 border-t border-line bg-surface-subtle px-4 py-3">
            <Dialog.Close asChild>
              <Button variant={anyQueued ? "primary" : "secondary"} disabled={busy}>
                {anyQueued ? "Done" : "Close"}
              </Button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
