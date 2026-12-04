// Sets the staging environment variables on your Vercel project, from your own terminal:
//
//   npm run vercel:env:staging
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
import { checkDeployConfig } from "../lib/env/deployConfig.ts";
import { fixedValues, generatedSecrets, normaliseBaseUrl, PROMPTED, sendAll, specsFor } from "../lib/env/vercelEnvSetup.ts";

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

  // 2. The staging address.
  const base = normaliseBaseUrl(await ask("Staging address (https://..., no path, e.g. https://clearpost-abc.vercel.app)", false));
  if (!base) throw new Error("The address must start with https:// and have nothing after the host name.");

  // 3. The values only you have.
  const values: Record<string, string> = { ...fixedValues(base) };
  for (const p of PROMPTED) {
    const v = await ask(`${p.label}${p.hidden ? " (hidden)" : ""}`, p.hidden);
    if (!v) throw new Error(`${p.name} is needed. Run the script again when you have it.`);
    values[p.name] = v;
  }
  Object.assign(values, generatedSecrets());

  // 4. Check against the deployment guard's rules, as a Vercel Preview build would see them.
  const { errors } = checkDeployConfig({ ...values, NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" }, "build");
  if (errors.length) {
    console.error(`\nThe deployment guard would refuse these settings (${errors.length}). Nothing was sent:\n`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log("\nThe deployment guard accepts these settings. Names to be set, for Production and Preview:\n");
  for (const s of specsFor(values)) console.log(`  ${s.name}${s.sensitive ? "  (secret)" : ""}`);

  // 5. Confirm, then send.
  const answer = await ask('\nType "yes" to set these on the linked project (nothing is deployed)', false);
  if (answer.toLowerCase() !== "yes") throw new Error("Stopped. Nothing was sent.");
  const result = sendAll(values, (args, stdin) => cli(args, stdin));
  if (result.failed) {
    console.error(`\nStopped at ${result.failed.name}: ${result.failed.why}`);
    console.error(`Already set: ${result.set.join(", ") || "none"}. Run the script again to set them all (it overwrites).`);
    process.exit(1);
  }
  console.log(`\nSet ${result.set.length} variables. Check the names in Vercel > Settings > Environment Variables, then Redeploy.`);
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : "Failed."}`);
  process.exitCode = 1;
});
