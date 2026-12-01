import type { Sniff, SniffReason } from "@/lib/intake/sniff";

/*
  What happens to a newly received file, decided by code from facts about the file.
  Order matters: a file we already hold is a duplicate whatever it contains (and is never
  sent to a model); then files we cannot read or will not accept go to review with a reason.
*/

export type IntakeDecision =
  | { outcome: "duplicate"; duplicateOf: string }
  | { outcome: "rejected"; reason: SniffReason; message: string }
  | { outcome: "accepted"; pages: number };

export function decideIntake(earlierDuplicateId: string | null, sniff: Sniff): IntakeDecision {
  if (earlierDuplicateId) return { outcome: "duplicate", duplicateOf: earlierDuplicateId };
  if (!sniff.ok) return { outcome: "rejected", reason: sniff.reason, message: sniff.message };
  return { outcome: "accepted", pages: sniff.pages };
}

/** The checks value stored for a file-hash duplicate. Other checks do not run on a duplicate. */
export const DUPLICATE_CHECKS = {
  results: [{ check: "duplicate", result: "fail" }],
  label: "Same file as an earlier invoice",
};
