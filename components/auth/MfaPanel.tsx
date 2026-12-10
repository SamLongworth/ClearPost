"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { createClient } from "@/lib/supabase/client";

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "start" } // no verified factor yet
  | { kind: "enrol"; factorId: string; qr: string; secret: string }
  | { kind: "verify"; factorId: string };

export function MfaPanel() {
  const router = useRouter();
  const supabase = createClient();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) return setPhase({ kind: "error", message: "Could not load your verification settings." });
      const verified = data.totp[0];
      setPhase(verified ? { kind: "verify", factorId: verified.id } : { kind: "start" });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startEnrol() {
    setBusy(true);
    setMessage(null);
    // Clear any abandoned, unverified attempt first so enrolment can be repeated.
    const { data: all } = await supabase.auth.mfa.listFactors();
    for (const f of all?.all ?? []) {
      if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
    setBusy(false);
    if (error || !data) return setMessage("Could not start set-up. Try again.");
    setPhase({ kind: "enrol", factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function submit(factorId: string) {
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (error) {
      setBusy(false);
      setCode("");
      return setMessage("That code was not accepted. Check the code in your app and try again.");
    }
    router.replace("/");
    router.refresh();
  }

  if (phase.kind === "loading") return <p className="m-0 text-muted">Loading.</p>;
  if (phase.kind === "error") return <p role="alert" className="m-0 text-flagged-fg">{phase.message}</p>;

  if (phase.kind === "start") {
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-muted">
          Your account needs an authenticator app (for example Microsoft Authenticator or Google Authenticator) to
          sign in.
        </p>
        {message ? <p role="alert" className="m-0 text-flagged-fg">{message}</p> : null}
        <Button variant="primary" onClick={startEnrol} disabled={busy}>
          Set up authenticator app
        </Button>
      </div>
    );
  }

  const factorId = phase.factorId;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(factorId);
      }}
    >
      {phase.kind === "enrol" ? (
        <>
          <p className="m-0 text-muted">Scan this code with your authenticator app, then enter the 6-digit code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={phase.qr} alt="QR code for your authenticator app" width={160} height={160} className="border border-line" />
          <p className="m-0 text-[12px] text-muted">
            Cannot scan? Enter this key instead: <span className="font-mono text-ink">{phase.secret}</span>
          </p>
        </>
      ) : (
        <p className="m-0 text-muted">Enter the 6-digit code from your authenticator app.</p>
      )}
      <Field label="Verification code">
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          className="font-mono"
        />
      </Field>
      {message ? <p role="alert" className="m-0 text-flagged-fg">{message}</p> : null}
      <Button type="submit" variant="primary" disabled={busy || code.trim().length !== 6}>
        Verify
      </Button>
    </form>
  );
}
