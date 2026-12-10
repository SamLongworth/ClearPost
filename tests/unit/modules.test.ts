// The home screen's routing, the navigation per module, and the contact address.
import { describe, expect, it } from "vitest";
import { navLinks } from "@/components/shell/PrimaryNav";
import { contactEmail, homeDestination, MODULES, withQuery, type ModuleDef } from "@/lib/tenancy/modules";

const SECOND: ModuleDef = { key: "ap" as never, name: "Second", description: "A later module.", href: "/second" };
const TWO: ModuleDef[] = [MODULES[0], { ...SECOND, key: "second" as never }];

describe("the home screen", () => {
  it("no module: a message", () => expect(homeDestination([])).toEqual({ kind: "none" }));
  it("an unknown key counts as no module", () => expect(homeDestination(["payroll"])).toEqual({ kind: "none" }));
  it("exactly one: straight into it", () => expect(homeDestination(["ap"])).toEqual({ kind: "single", href: "/payables" }));
  it("more than one: a card for each, and only those", () => {
    const d = homeDestination(["ap", "second"], TWO);
    expect(d.kind).toBe("choose");
    expect(d.kind === "choose" && d.modules.map((m) => m.href)).toEqual(["/payables", "/second"]);
    expect(homeDestination(["second"], TWO)).toEqual({ kind: "single", href: "/second" });
  });
  it("forwarding keeps the query string (/?xero=connected)", () => {
    expect(withQuery("/payables", { xero: "connected" })).toBe("/payables?xero=connected");
    expect(withQuery("/payables", {})).toBe("/payables");
    expect(withQuery("/payables", { a: ["1", "2"], b: undefined })).toBe("/payables?a=1&a=2");
  });
});

describe("navigation", () => {
  const labels = (m: string[]) => navLinks(m).map((l) => l.label);
  it("accounts payable only: its links, no Home", () => expect(labels(["ap"])).toEqual(["Overview", "Review queue", "Suppliers", "Activity log", "Settings"]));
  it("no module: only the organisation's links", () => expect(labels([])).toEqual(["Activity log", "Settings"]));
  it("more than one module: Home appears", () => expect(labels(["ap", "second"])[0]).toBe("Home"));
});

describe("the contact address", () => {
  it("shown only when set and valid", () => {
    expect(contactEmail("hello@getclearpost.co.uk")).toBe("hello@getclearpost.co.uk");
    expect(contactEmail("")).toBeNull();
    expect(contactEmail(undefined)).toBeNull();
    expect(contactEmail("not an address")).toBeNull();
    expect(contactEmail('a@b.co"><script>')).toBeNull();
  });
});
