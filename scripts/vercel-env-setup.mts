// Sets the staging environment variables on your Vercel project, from your own terminal:
//
//   npm run vercel:env:staging     everything; generates the encryption keys and other secrets only if they do not
//                                  exist yet, and never replaces ones that do (security review, finding 10)
//   npm run vercel:env:inbound     only the three email intake settings (stage C), nothing else changes
//   npm run vercel:env:email       only the email sending settings (stage D), nothing else changes
//
// You must already be signed in and the folder linked to the staging project:
//   npx vercel@68.6.0 login
//   npx vercel@68.6.0 link
//
// What it does: asks for the staging address; fills in the fixed settings; generates the three random secrets
// and sends them straight to Vercel without showing them; asks you to type or paste the values it can't have
// (hidden as you type); checks everything against the deployment guard's rules; and, after you type "yes",
// sets each variable for Production and Preview. It does NOT deploy, and it never prints a value.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { checkDeployConfig, emailEnvProblems, inboundEnvProblems } from "../lib/env/deployConfig.ts";
import { supabaseKeyProblem } from "../lib/env/supabaseKeys.ts";
import { EMAIL_PROMPTED, envNamesFromList, fixedValues, generatedSecrets, INBOUND_PROMPTED, inboundWebhookUrl, normaliseBaseUrl, PROMPTED, secretsToGenerate, sendAll, specsFor } from "../lib/env/vercelEnvSetup.ts";

const CLI = process.env.VERCEL_CLI?.trim() || "npx vercel@68.6.0";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("This needs an interactive terminal (it asks for values). Run it yourself: npm run vercel:env:staging");
  process.exit(1);
}

/** One line of input. Hidden: nothing is echoed, so a pasted secret never appears on screen. */
function ask(question: string, hidden: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(`${question}: `);
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const done = (result: string | Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdin.removeListener("end", onEnd);
      // A hidden answer shows only its length, so you can tell a paste arrived without it being displayed.
      process.stdout.write(hidden && typeof result === "string" ? `[${result.length} characters received]\n` : "\n");
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") return done(new Error("Stopped. Nothing was sent."));
        if (ch === "\r" || ch === "\n") return done(value.trim());
        if (ch === "\u007f" || ch === "\b") {
          if (value.length) {
            value = value.slice(0, -1);
            if (!hidden) process.stdout.write("\b \b");
          }
        } else if (ch >= " ") {
          value += ch;
          if (!hidden) process.stdout.write(ch);
        }
      }
    };
    // Input closed before an answer (Ctrl+D, a closed window): stop with an error, never exit quietly as if done.
    const onEnd = () => done(new Error("Input closed before the script finished. Nothing was sent."));
    stdin.on("data", onData);
    stdin.on("end", onEnd);
  });
}

function cli(args: string[], stdin = ""): { status: number | null; error?: string; stdout: string } {
  // shell: true so "npx" resolves on Windows. The arguments are fixed names and flags, never a value.
  const r = spawnSync(`${CLI} ${args.join(" ")}`, { input: stdin, encoding: "utf8", shell: true, stdio: ["pipe", "pipe", "pipe"] });
  return { status: r.status, stdout: r.stdout ?? "", error: r.status === 0 ? undefined : (r.stderr ?? "").trim().split("\n").slice(-3).join(" | ") };
}

/** The linked project's name or id: from .vercel/project.json (a plain link) or .vercel/repo.json (a link by git). */
function linkedProject(): string | null {
  try {
    if (existsSync(".vercel/project.json")) {
      const p = JSON.parse(readFileSync(".vercel/project.json", "utf8")) as { projectId?: string };
      return p.projectId ?? "(unknown id)";
    }
    if (existsSync(".vercel/repo.json")) {
      const r = JSON.parse(readFileSync(".vercel/repo.json", "utf8")) as { projects?: { name?: string; id?: string }[] };
      const names = (r.projects ?? []).map((p) => p.name ?? p.id ?? "(unknown)");
      return names.length ? names.join(", ") : null;
    }
  } catch {
    return null;
  }
  return null;
}

/** `--inbound`: only the three email intake settings, for a staging project that is already set up. */
async function inboundOnly(base: string) {
  const values: Record<string, string> = {};
  for (const p of INBOUND_PROMPTED) {
    const v = await ask(`${p.label}${p.hidden ? " (hidden)" : ""}`, p.hidden);
    if (!v) throw new Error(`${p.name} is needed. Run the script again when you have it.`);
    values[p.name] = v;
  }
  const again = await ask("Type or paste the webhook password again, to check it (hidden)", true);
  if (again !== values.POSTMARK_INBOUND_PASSWORD) throw new Error("The two passwords are different. Nothing was sent.");
  values.INBOUND_EMAIL_DOMAIN = values.INBOUND_EMAIL_DOMAIN.toLowerCase();
  const problems = inboundEnvProblems(values, "staging");
  if (problems.length) {
    console.error("\nThe deployment guard would refuse these settings. Nothing was sent:\n");
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
    return;
  }
  console.log("\nThe deployment guard accepts these settings. Names to be set, for Production and Preview:\n");
  for (const s of specsFor(values)) console.log(`  ${s.name}${s.sensitive ? "  (secret)" : ""}`);
  const answer = await ask('\nType "yes" to set these on the linked project (nothing is deployed)', false);
  if (answer.toLowerCase() !== "yes") throw new Error("Stopped. Nothing was sent.");
  const result = sendAll(values, (args, stdin) => cli(args, stdin));
  if (result.failed) {
    console.error(`\nStopped at ${result.failed.name}: ${result.failed.why}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nSet ${result.set.length} variables. Redeploy, then in Postmark set the inbound webhook URL to:\n`);
  console.log(`  ${inboundWebhookUrl(base, values.POSTMARK_INBOUND_USER)}`);
  console.log("\n(replace <your webhook password> with the password you just entered; it is not shown here).");
}

/** `--email`: only the email sending settings (stage D), for a staging project that is already set up. */
async function emailOnly() {
  const values: Record<string, string> = { EMAIL_TRANSPORT: "postmark" };
  for (const p of EMAIL_PROMPTED) {
    const v = await ask(`${p.label}${p.hidden ? " (hidden)" : ""}`, p.hidden);
    if (!v) throw new Error(`${p.name} is needed. Run the script again when you have it.`);
    values[p.name] = v;
  }
  const problems = emailEnvProblems(values, "staging");
  if (problems.length) {
    console.error("\nThe deployment guard would refuse these settings. Nothing was sent:\n");
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
    return;
  }
  console.log("\nThe deployment guard accepts these settings. Names to be set, for Production and Preview:\n");
  for (const s of specsFor(values)) console.log(`  ${s.name}${s.sensitive ? "  (secret)" : ""}`);
  const answer = await ask('\nType "yes" to set these on the linked project (nothing is deployed)', false);
  if (answer.toLowerCase() !== "yes") throw new Error("Stopped. Nothing was sent.");
  const result = sendAll(values, (args, stdin) => cli(args, stdin));
  if (result.failed) {
    console.error(`\nStopped at ${result.failed.name}: ${result.failed.why}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nSet ${result.set.length} variables. Redeploy for them to take effect.`);
}

async function main() {
  // 1. Signed in, and linked to a project.
  console.log("Checking your Vercel sign-in (the first run downloads the Vercel tool and can take up to a minute)...");
  const who = cli(["whoami"]);
  if (who.status !== 0) throw new Error(`You are not signed in to Vercel. Run: ${CLI} login`);
  const project = linkedProject();
  if (!project) throw new Error(`This folder is not linked to a Vercel project. Run: ${CLI} link`);
  console.log(`\nVercel account: ${who.stdout.trim().split("\n").pop()}`);
  console.log(`Linked project: ${project}`);
  console.log("Make sure this is your STAGING project. Nothing is sent until you type yes at the end.\n");

  // 1b. What is already set. Generated secrets that exist are never replaced (security review, finding 10).
  const listed = cli(["env", "ls"]);
  if (listed.status !== 0) throw new Error("Could not list the project's existing variables, so nothing was sent (this script never replaces existing encryption keys without knowing).");
  const existing = envNamesFromList(listed.stdout);

  // 2. The staging address.
  const base = normaliseBaseUrl(await ask("Staging address (https://..., no path, e.g. https://clearpost-abc.vercel.app)", false));
  if (!base) throw new Error("The address must start with https:// and have nothing after the host name.");

  if (process.argv.includes("--inbound")) return inboundOnly(base);
  if (process.argv.includes("--email")) return emailOnly();

  // 3. The values only you have.
  const values: Record<string, string> = { ...fixedValues(base) };
  for (const p of PROMPTED) {
    const v = await ask(`${p.label}${p.hidden ? " (hidden)" : ""}`, p.hidden);
    if (!v) throw new Error(`${p.name} is needed. Run the script again when you have it.`);
    values[p.name] = v;
  }
  const generated = secretsToGenerate(existing);
  Object.assign(values, generated.values);
  if (generated.kept.length) {
    console.log(`\nAlready set, and kept exactly as they are: ${generated.kept.join(", ")}. Replacing ENCRYPTION_KEYS or BANK_HASH_KEY would make every stored Xero connection and bank detail unreadable.`);
  }

  // 3b. Ask Supabase itself whether it accepts each key (the usual setup mistake is a wrong or cut-off paste).
  const keyProblems = [
    supabaseKeyProblem("anon", values.NEXT_PUBLIC_SUPABASE_ANON_KEY) && `NEXT_PUBLIC_SUPABASE_ANON_KEY: ${supabaseKeyProblem("anon", values.NEXT_PUBLIC_SUPABASE_ANON_KEY)}`,
    supabaseKeyProblem("service", values.SUPABASE_SERVICE_ROLE_KEY) && `SUPABASE_SERVICE_ROLE_KEY: ${supabaseKeyProblem("service", values.SUPABASE_SERVICE_ROLE_KEY)}`,
  ].filter(Boolean) as string[];
  if (!keyProblems.length) {
    const base = values.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
    // The publishable key is tried the way the app uses it: a sign-in with a made-up email. A valid key gets
    // "invalid credentials" (HTTP 400); a rejected key gets HTTP 401, which is exactly what made every real
    // sign-in fail on the first staging deploy. The secret key reads one row of the tenants table (a missing
    // table, before the migrations, still means the key was accepted).
    const checks: { name: string; run: () => Promise<Response> }[] = [
      {
        name: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
        run: () =>
          fetch(`${base}/auth/v1/token?grant_type=password`, {
            method: "POST",
            headers: { apikey: values.NEXT_PUBLIC_SUPABASE_ANON_KEY, "content-type": "application/json" },
            body: JSON.stringify({ email: "key-check@example.invalid", password: "not-a-real-password" }),
            signal: AbortSignal.timeout(15_000),
          }),
      },
      {
        name: "SUPABASE_SERVICE_ROLE_KEY",
        // A legacy (eyJ...) key is sent as both apikey and bearer token, as Supabase's own library does; a new
        // sb_secret_ key goes in apikey only.
        run: () =>
          fetch(`${base}/rest/v1/tenants?select=id&limit=1`, {
            headers: { apikey: values.SUPABASE_SERVICE_ROLE_KEY, ...(values.SUPABASE_SERVICE_ROLE_KEY.startsWith("eyJ") ? { Authorization: `Bearer ${values.SUPABASE_SERVICE_ROLE_KEY}` } : {}) },
            signal: AbortSignal.timeout(15_000),
          }),
      },
    ];
    for (const c of checks) {
      try {
        const res = await c.run();
        if (res.status === 401 || res.status === 403) keyProblems.push(`${c.name}: Supabase REJECTED this key for ${new URL(base).host} (HTTP ${res.status}). Copy it again from that project's Project Settings > API Keys.`);
      } catch {
        keyProblems.push(`${c.name}: could not reach ${new URL(base).host} to check it. Check the Project URL and your internet connection.`);
      }
    }
  }
  if (keyProblems.length) {
    console.error("\nA Supabase value is wrong. Nothing was sent:\n");
    for (const p of keyProblems) console.error(`  - ${p}`);
    process.exitCode = 1;
    return;
  }
  console.log("\nSupabase accepted both keys.");

  // 4. Check against the deployment guard's rules, as a Vercel Preview build would see them.
  // The kept secrets are checked as stand-ins of the right shape (they are not read or sent).
  const standIns = Object.fromEntries(Object.entries(generatedSecrets()).filter(([k]) => generated.kept.includes(k)));
  const { errors } = checkDeployConfig({ ...standIns, ...values, NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" }, "build");
  if (errors.length) {
    console.error(`\nThe deployment guard would refuse these settings (${errors.length}). Nothing was sent:\n`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exitCode = 1;
    return;
  }
  console.log("\nThe deployment guard accepts these settings. Names to be set, for Production and Preview:\n");
  for (const s of specsFor(values)) console.log(`  ${s.name}${s.sensitive ? "  (secret)" : ""}`);

  // 5. Confirm, then send.
  const answer = await ask('\nType "yes" to set these on the linked project (nothing is deployed)', false);
  if (answer.toLowerCase() !== "yes") throw new Error("Stopped. Nothing was sent.");
  const result = sendAll(values, (args, stdin) => cli(args, stdin));
  if (result.failed) {
    console.error(`\nStopped at ${result.failed.name}: ${result.failed.why}`);
    console.error(`Already set: ${result.set.join(", ") || "none"}. Run the script again to set the rest: it keeps the generated secrets already set and asks again for the others.`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nSet ${result.set.length} variables. Check the names in Vercel > Settings > Environment Variables, then Redeploy.`);
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : "Failed."}`);
  process.exitCode = 1;
});
