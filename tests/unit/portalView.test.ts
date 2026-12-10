// What the portal shows from the portal functions' output (modules/portal/view.ts).
import { describe, expect, it } from "vitest";
import { CHECK_NAMES, CHECK_RESULTS, money, requestState } from "@/modules/portal/view";

describe("portal view", () => {
  it("money: pounds with £, other currencies by code, nothing invented", () => {
    expect(money(1500, "GBP")).toBe("£1,500.00");
    expect(money("250.5", null)).toBe("£250.50");
    expect(money(99.9, "eur")).toBe("EUR 99.90");
    expect(money(null, "GBP")).toBe("Not shown");
  });

  it("each request state, as the budget holder sees it; only a pending request with nothing blocking can be decided", () => {
    expect(requestState("pending")).toEqual({ label: "Waiting for you", tone: "review", canDecide: true });
    expect(requestState("pending", "The accounts team has put this invoice on hold. Try again later.")).toEqual({ label: "Waiting", tone: "review", canDecide: false });
    expect(requestState("approved")).toMatchObject({ label: "You approved it", canDecide: false });
    expect(requestState("rejected")).toMatchObject({ label: "You rejected it", canDecide: false });
    expect(requestState("cancelled")).toMatchObject({ label: "Cancelled", canDecide: false });
    expect(requestState("something else")).toMatchObject({ label: "Not available", canDecide: false });
  });

  it("every check has a plain name, and every result a label (never a reason)", () => {
    for (const c of ["duplicate", "supplier", "totals", "bank", "sanity"]) expect(CHECK_NAMES[c], c).toBeTruthy();
    expect(Object.fromEntries(Object.entries(CHECK_RESULTS).map(([k, v]) => [k, v.label]))).toEqual({ pass: "Passed", fail: "Failed", warn: "Needs a look", na: "Not applicable" });
  });
});
