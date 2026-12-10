// The department-approval label on the queue and invoice screen, and its filter (departments are labels only).
import { describe, expect, it } from "vitest";
import { DEPARTMENT_FILTERS, departmentLabel } from "@/modules/approvals/labels";

describe("department labels", () => {
  it("awaiting, approved and rejected, with the department's name", () => {
    expect(departmentLabel("pending", "Marketing")).toEqual({ text: "Awaiting Marketing", tone: "review", filter: "awaiting" });
    expect(departmentLabel("approved", "Marketing")).toEqual({ text: "Approved by Marketing", tone: "ready", filter: "approved" });
    expect(departmentLabel("rejected", "Marketing")).toEqual({ text: "Rejected by Marketing", tone: "flagged", filter: "rejected" });
  });
  it("a cancelled request, or none, shows nothing; a missing name falls back", () => {
    expect(departmentLabel("cancelled", "Marketing")).toBeNull();
    expect(departmentLabel(null, "Marketing")).toBeNull();
    expect(departmentLabel("pending", "  ")).toMatchObject({ text: "Awaiting the budget holder" });
  });
  it("the queue filter offers each state", () => {
    expect(DEPARTMENT_FILTERS.map((f) => f.value)).toEqual(["all", "awaiting", "approved", "rejected"]);
  });
});
