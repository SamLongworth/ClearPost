// The optional alert to the owner when a walkthrough request is saved (docs/leads.md, "Alert"). OFF by default and
// INACTIVE today: the app's only outbound email path (lib/email/send.ts) records messages for signed-in users and
// delivers nothing until Postmark sending is built (Week 4, stage D), so there is no transport to send this with.
// What exists is the hook: the settings, the message (which never carries the visitor's email address or
// comment) and the call after the save, tested with a fixture sender. Nothing here calls Postmark.
type Env = Record<string, string | undefined>;

/** Becomes true when a real transport exists and is wired in lib/marketing/leadAlertSend.ts (not yet written). */
export const LEAD_ALERT_TRANSPORT_BUILT = false;

const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

export type LeadAlertConfig = { enabled: boolean; to: string | null; link: string | null; problems: string[] };

/** LEAD_ALERT_ENABLED (default false), LEAD_ALERT_TO (the recipient) and LEAD_ALERT_LINK (an https address for the leads). */
export function leadAlertConfig(env: Env = process.env): LeadAlertConfig {
  const enabled = env.LEAD_ALERT_ENABLED === "true";
  const to = env.LEAD_ALERT_TO?.trim() || null;
  const link = env.LEAD_ALERT_LINK?.trim() || null;
  const problems: string[] = [];
  if (env.LEAD_ALERT_ENABLED !== undefined && !["true", "false", ""].includes(env.LEAD_ALERT_ENABLED.trim())) problems.push('LEAD_ALERT_ENABLED must be "true" or "false" if it is set.');
  if (enabled) {
    if (!to || !ADDRESS.test(to) || to.length > 320) problems.push("LEAD_ALERT_TO must be the email address that receives the alert.");
    let ok = false;
    try {
      const u = new URL(link ?? "");
      ok = u.protocol === "https:" && !u.username && !u.password;
    } catch {
      ok = false;
    }
    if (!ok) problems.push("LEAD_ALERT_LINK must be an https address that opens the leads (no sign-in details in it).");
    if (!LEAD_ALERT_TRANSPORT_BUILT) problems.push("LEAD_ALERT_ENABLED is true but no email transport is built yet (Week 4, stage D), so the alert could not be sent.");
  }
  return { enabled, to: enabled ? to : null, link: enabled ? link : null, problems };
}

export type LeadAlert = { to: string; subject: string; text: string };

/** The alert: the accounting system (never the "Other" text), when, and a link. Never the email address or the comment. */
export function buildLeadAlert(input: { erp: string; link: string; receivedAt: Date; to: string }): LeadAlert {
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(input.receivedAt);
  return {
    to: input.to,
    subject: "New Clearpost walkthrough request",
    text: ["A new walkthrough request has arrived.", "", `Accounting system: ${input.erp}`, `Received: ${when} (London)`, "", `Open the leads: ${input.link}`, ""].join("\n"),
  };
}

export type AlertSender = (alert: LeadAlert) => Promise<void>;
export type AlertOutcome = "disabled" | "misconfigured" | "no_transport" | "sent" | "failed";

/**
 * Called after a request is saved. Never throws and never changes what the visitor sees. With no sender (today)
 * it does nothing but say so: "no_transport".
 */
export async function sendLeadAlert(input: { erp: string; receivedAt?: Date }, env: Env = process.env, send: AlertSender | null = null): Promise<AlertOutcome> {
  const config = leadAlertConfig(env);
  if (!config.enabled) return "disabled";
  if (!config.to || !config.link) return "misconfigured";
  if (!send) return "no_transport";
  try {
    await send(buildLeadAlert({ erp: input.erp, link: config.link, receivedAt: input.receivedAt ?? new Date(), to: config.to }));
    return "sent";
  } catch {
    return "failed";
  }
}
