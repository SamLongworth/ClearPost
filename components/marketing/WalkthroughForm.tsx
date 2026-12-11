"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ERP_OPTIONS, LIMITS, validateLead, type LeadErrors, type LeadField } from "@/lib/marketing/lead";

type Status = "idle" | "sending" | "done";

const ORDER: LeadField[] = ["email", "erp", "erpOther", "phone", "comment"]; // the order on screen
const NOTICE = "Something went wrong and your request wasn't sent. Please try again.";

/**
 * The walkthrough request form (spec section 9). A plain HTML form that posts to /api/marketing/lead, so it works with
 * no JavaScript at all; with JavaScript it validates as you go (on blur and on submit), sends in place and shows a
 * confirmation without leaving the page. No cookies, no analytics.
 */
export function WalkthroughForm({ token }: { token: string }) {
  // True once the page has hydrated: from then on the script validates and sends. Before that, and without
  // JavaScript, the browser posts the form itself.
  const js = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const [values, setValues] = useState({ email: "", phone: "", erp: "", erpOther: "", comment: "" });
  const [errors, setErrors] = useState<LeadErrors>({});
  const [touched, setTouched] = useState<Partial<Record<LeadField, boolean>>>({});
  const [status, setStatus] = useState<Status>("idle");
  const [failure, setFailure] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState("");
  // The optional phone and note fields sit behind "Add a phone number or note"; an error in either opens it.
  const [more, setMore] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (status === "done") confirmation.current?.focus();
  }, [status]);

  const set = (field: LeadField, value: string) => {
    const next = { ...values, [field]: value };
    setValues(next);
    if (touched[field] || errors[field]) {
      const r = validateLead(next);
      setErrors((prev) => ({ ...prev, [field]: r.ok ? undefined : r.errors[field] }));
    }
  };
  const blur = (field: LeadField) => {
    setTouched((t) => ({ ...t, [field]: true }));
    const r = validateLead(values);
    setErrors((prev) => ({ ...prev, [field]: r.ok ? undefined : r.errors[field] }));
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    if (!js) return; // no script: let the browser post the form
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const r = validateLead(values);
    if (!r.ok) {
      setErrors(r.errors);
      setTouched({ email: true, phone: true, erp: true, erpOther: true, comment: true });
      setTimeout(() => summary.current?.focus(), 0);
      return;
    }
    setErrors({});
    setFailure(null);
    setStatus("sending");
    try {
      const res = await fetch("/api/marketing/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...values, website: form.get("website") ?? "", token }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; errors?: LeadErrors } | null;
      if (res.ok && body?.ok) {
        setSentTo(r.value.email);
        setStatus("done");
        return;
      }
      if (body?.errors) {
        setErrors(body.errors);
        setStatus("idle");
        return;
      }
      setFailure(body?.error ?? NOTICE);
    } catch {
      setFailure(NOTICE);
    }
    setStatus("idle");
  }

  if (status === "done") {
    return (
      <div className="mk-confirm">
        <h3 ref={confirmation} tabIndex={-1}>
          Thanks, we have your request.
        </h3>
        <p>We&apos;ll reply to {sentTo} within 24 hours.</p>
      </div>
    );
  }

  const shown = ORDER.filter((f) => errors[f]);
  const other = values.erp === "Other";
  const moreOpen = more || !!errors.phone || !!errors.comment;

  return (
    <form className="mk-form" aria-label="Book a walkthrough" method="post" action="/api/marketing/lead" noValidate={js} onSubmit={onSubmit}>
      {shown.length > 0 && (
        <div ref={summary} role="alert" tabIndex={-1} className="mk-form-summary">
          <p>Check these before you send:</p>
          <ul>
            {shown.map((f) => (
              <li key={f}>
                <a href={`#lead-${f}`}>{errors[f]}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <input type="hidden" name="token" value={token} />
      <div className="mk-hp" aria-hidden="true">
        <label htmlFor="lead-website">Website</label>
        <input id="lead-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      {/* One row from 640 px: work email, accounting system and the button. Stacked below that. */}
      <div className="mk-form-row">
        <div className="mk-field">
          <label htmlFor="lead-email">Work email</label>
          <input
            id="lead-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={LIMITS.email}
            value={values.email}
            onChange={(e) => set("email", e.target.value)}
            onBlur={() => blur("email")}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "lead-email-error" : undefined}
          />
          {errors.email && (
            <p id="lead-email-error" className="mk-error">
              {errors.email}
            </p>
          )}
        </div>

        <div className="mk-field">
          <label htmlFor="lead-erp">Accounting system</label>
          <select
            id="lead-erp"
            name="erp"
            required
            value={values.erp}
            onChange={(e) => set("erp", e.target.value)}
            onBlur={() => blur("erp")}
            aria-invalid={errors.erp ? true : undefined}
            aria-describedby={errors.erp ? "lead-erp-error" : undefined}
          >
            <option value="">Choose one</option>
            {ERP_OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          {errors.erp && (
            <p id="lead-erp-error" className="mk-error">
              {errors.erp}
            </p>
          )}
        </div>

        <div className="mk-form-submit">
          <button type="submit" className="mk-btn" disabled={status === "sending"}>
            {status === "sending" ? "Sending" : "Book my 20-minute walkthrough"}
          </button>
        </div>
      </div>

      {other && (
        <div className="mk-field">
          <label htmlFor="lead-erpOther">Which system?</label>
          <input
            id="lead-erpOther"
            name="erpOther"
            type="text"
            required
            maxLength={LIMITS.erpOther}
            value={values.erpOther}
            onChange={(e) => set("erpOther", e.target.value)}
            onBlur={() => blur("erpOther")}
            aria-invalid={errors.erpOther ? true : undefined}
            aria-describedby={errors.erpOther ? "lead-erpOther-error" : undefined}
          />
          {errors.erpOther && (
            <p id="lead-erpOther-error" className="mk-error">
              {errors.erpOther}
            </p>
          )}
        </div>
      )}
      <noscript>
        <div className="mk-field">
          <label htmlFor="lead-erpOther-plain">Which system? Only if you chose Other</label>
          <input id="lead-erpOther-plain" name="erpOther" type="text" maxLength={LIMITS.erpOther} />
        </div>
      </noscript>

      {failure && (
        <p role="alert" className="mk-error mk-form-failure">
          {failure}
        </p>
      )}
      <p className="mk-reply">We&apos;ll reply within 24 hours.</p>
      <details className="mk-more" open={moreOpen} onToggle={(e) => setMore(e.currentTarget.open)}>
        <summary>Add a phone number or note</summary>
        <div className="mk-more-fields">
          <div className="mk-field">
            <label htmlFor="lead-phone">
              Phone number <span className="mk-optional">Optional</span>
            </label>
            <input
              id="lead-phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              maxLength={LIMITS.phone}
              value={values.phone}
              onChange={(e) => set("phone", e.target.value)}
              onBlur={() => blur("phone")}
              aria-invalid={errors.phone ? true : undefined}
              aria-describedby={errors.phone ? "lead-phone-error" : "lead-phone-hint"}
            />
            {errors.phone ? (
              <p id="lead-phone-error" className="mk-error">
                {errors.phone}
              </p>
            ) : (
              <p id="lead-phone-hint" className="mk-hint">
                If you give a phone number, we&apos;ll call you to book in.
              </p>
            )}
          </div>

          <div className="mk-field">
            <label htmlFor="lead-comment">Anything else we should know? <span className="mk-optional">Optional</span></label>
            <textarea
              id="lead-comment"
              name="comment"
              rows={2}
              maxLength={LIMITS.comment}
              value={values.comment}
              onChange={(e) => set("comment", e.target.value)}
              onBlur={() => blur("comment")}
              aria-invalid={errors.comment ? true : undefined}
              aria-describedby={errors.comment ? "lead-comment-error" : "lead-comment-count"}
            />
            {errors.comment ? (
              <p id="lead-comment-error" className="mk-error">
                {errors.comment}
              </p>
            ) : (
              <p id="lead-comment-count" className="mk-counter">
                {values.comment.length} of {LIMITS.comment} characters
              </p>
            )}
          </div>
        </div>
      </details>
      <p className="mk-small mk-tertiary mk-form-note">
        We use your email and anything you tell us only to respond to this request, and we don&apos;t use cookies or analytics on this page. See our{" "}
        <Link href="/privacy">privacy policy</Link>.
      </p>
    </form>
  );
}
