/*
  The getting-started checklist on Overview (stage E), for admins, until every step is done. Pure: the page
  gathers the facts, this decides what each step says. Steps are about the organisation, not the person, so
  every admin sees the same list.
*/

export type OnboardingFacts = {
  xeroConnected: boolean;
  /** Staff members, and how many of them have no verified two-step factor yet. */
  staffCount: number;
  staffWithoutTwoStep: number;
  /** Admins and approvers: two are needed, because nobody may approve an invoice they uploaded or coded. */
  approverCount: number;
  emailsReceived: number;
  invoicesApproved: number;
};

export type OnboardingStep = { key: string; title: string; detail: string; done: boolean; href: string; action: string };

export function onboardingSteps(f: OnboardingFacts): OnboardingStep[] {
  return [
    {
      key: "xero",
      title: "Connect Xero",
      detail: f.xeroConnected ? "Connected. Suppliers, accounts and tax rates sync automatically." : "Clearpost reads your suppliers, nominal codes and tax rates from Xero, and posts approved bills to it as drafts.",
      done: f.xeroConnected,
      href: "/connections/xero",
      action: "Connect Xero",
    },
    {
      key: "two_step",
      title: "Everyone sets up two-step verification",
      detail:
        f.staffWithoutTwoStep === 0
          ? "Everyone has set it up."
          : `${f.staffWithoutTwoStep} of ${f.staffCount} ${f.staffCount === 1 ? "person has" : "people have"} not set it up yet. They are asked to when they next sign in, and cannot change anything until they do.`,
      done: f.staffWithoutTwoStep === 0,
      href: "/settings",
      action: "See settings",
    },
    {
      key: "approvers",
      title: "Add a second approver",
      detail:
        f.approverCount >= 2
          ? `${f.approverCount} people can approve.`
          : "Nobody may approve an invoice they uploaded or coded themselves, so at least two people need to be able to approve. Ask your Clearpost contact to add them.",
      done: f.approverCount >= 2,
      href: "/settings",
      action: "See settings",
    },
    {
      key: "email",
      title: "Forward supplier invoices to Clearpost",
      detail: f.emailsReceived > 0 ? "Emails are arriving." : "Set your invoices mailbox to forward to your Clearpost address. Your address and the steps for Gmail and Microsoft 365 are in Settings, Email intake.",
      done: f.emailsReceived > 0,
      href: "/settings/email-intake",
      action: "Set up forwarding",
    },
    {
      key: "first_approval",
      title: "Approve your first invoice",
      detail: f.invoicesApproved > 0 ? "Done." : "Review an invoice in the queue and approve it. It is posted to Xero as a draft bill, with the document attached.",
      done: f.invoicesApproved > 0,
      href: "/review-queue",
      action: "Open the queue",
    },
  ];
}
