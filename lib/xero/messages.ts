// Plain-English results of the connect/disconnect/sync actions, shown after a redirect.
export const XERO_MESSAGES: Record<string, { tone: "ok" | "error"; text: string }> = {
  connected: { tone: "ok", text: "Xero is connected. The first sync has started and usually takes under a minute." },
  disconnected: { tone: "ok", text: "Xero is disconnected. Clearpost no longer has access to the organisation." },
  sync_queued: { tone: "ok", text: "Sync started. Refresh in a moment to see the results." },
  denied: { tone: "error", text: "Xero access was not granted, so nothing was connected." },
  expired: { tone: "error", text: "The connection attempt expired. Start again from Connect." },
  state: { tone: "error", text: "The response from Xero could not be verified, so nothing was connected. Start again from Connect." },
  forbidden: { tone: "error", text: "Only an admin can connect or disconnect Xero." },
  not_configured: { tone: "error", text: "Xero is not configured on this server yet." },
  limit: { tone: "error", text: "The Xero app has reached its connection limit. Contact Clearpost support." },
  choose_one: { tone: "error", text: "Select exactly one Xero organisation when connecting, then try again." },
  different_org: {
    tone: "error",
    text: "This account was previously connected to a different Xero organisation. Contact Clearpost support to switch organisations.",
  },
  org_in_use: { tone: "error", text: "That Xero organisation is already connected to another Clearpost account." },
  failed: { tone: "error", text: "Connecting to Xero failed. Try again, and contact Clearpost support if it keeps happening." },
};
