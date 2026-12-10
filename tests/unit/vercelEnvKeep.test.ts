// Security review, finding 10: the Vercel settings script never replaces a generated secret that already exists.
import { describe, expect, it } from "vitest";
import { envNamesFromList, GENERATED_NAMES, secretsToGenerate } from "@/lib/env/vercelEnvSetup";

const LISTED = `Vercel CLI 68.6.0
> Environment Variables found for sam-s-projects1111/clearpost [512ms]

 name                          value               environments                 created
 ENCRYPTION_KEYS               Encrypted           Production, Preview          2d ago
 BANK_HASH_KEY                 Encrypted           Production, Preview          2d ago
 NEXT_PUBLIC_SUPABASE_URL      Encrypted           Production, Preview          2d ago
`;

describe("keeping existing secrets", () => {
  it("reads the names from `vercel env ls`", () => {
    expect([...envNamesFromList(LISTED)].sort()).toEqual(["BANK_HASH_KEY", "ENCRYPTION_KEYS", "NEXT_PUBLIC_SUPABASE_URL"]);
  });
  it("a first setup generates all four", () => {
    const r = secretsToGenerate(new Set());
    expect(Object.keys(r.values).sort()).toEqual([...GENERATED_NAMES].sort());
    expect(r.kept).toEqual([]);
    expect(r.values.ENCRYPTION_KEYS).toMatch(/^1:[A-Za-z0-9+/]{43}=$/);
  });
  it("an existing ENCRYPTION_KEYS or BANK_HASH_KEY is never generated again", () => {
    const r = secretsToGenerate(envNamesFromList(LISTED));
    expect(r.kept.sort()).toEqual(["BANK_HASH_KEY", "ENCRYPTION_KEYS"]);
    expect(Object.keys(r.values).sort()).toEqual(["CRON_SECRET", "MARKETING_LEAD_SECRET"]);
  });
  it("a project with everything set generates nothing", () => {
    expect(secretsToGenerate(new Set(GENERATED_NAMES)).values).toEqual({});
  });
});
