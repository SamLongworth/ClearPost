import "server-only";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getShellContext, type ShellContext } from "./context";
import type { ModuleKey } from "./modules";

/*
  Module entitlements in the app (plan approved 2026-12-10). The database is the real barrier (row rules and
  function checks, migration 0048); these guards make pages, server actions and API routes refuse early and clearly.
  Every accounts payable page, action and route uses one of them (tests/unit/moduleGuards.test.ts checks).
*/

/** Pages and server actions: the shell context, or back to the home screen (which explains) without the module. */
export async function requireModule(key: ModuleKey): Promise<ShellContext> {
  const ctx = await getShellContext();
  if (!ctx.modules.includes(key)) redirect("/");
  return ctx;
}

/** API routes: the shell context, or a 403 without the module. */
export async function requireModuleApi(key: ModuleKey): Promise<{ ctx: ShellContext } | { response: NextResponse }> {
  const ctx = await getShellContext();
  if (!ctx.modules.includes(key)) {
    return { response: NextResponse.json({ error: "This module is not switched on for your organisation." }, { status: 403 }) };
  }
  return { ctx };
}
