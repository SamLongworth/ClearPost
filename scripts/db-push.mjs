// Pushes local migrations to the LINKED hosted Supabase project, one confirmed step at a time:
//   1. migration list   (what the hosted database has, and what is still pending)
//   2. dry run          (what would be applied)
//   3. push             (applies it)
// It pauses for your typed confirmation before each step after the first, and refuses to run
// without an interactive terminal, so it cannot be run by an automated session.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("db:push needs an interactive terminal. Run it yourself: npm run db:push");
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });

function run(label, args) {
  console.log(`\n=== ${label} ===\n> npx supabase ${args.join(" ")}\n`);
  const r = spawnSync("npx", ["supabase", ...args], { stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`\n"${label}" failed (exit ${r.status}). Nothing further was run.`);
    rl.close();
    process.exit(r.status ?? 1);
  }
}

async function confirm(question, word) {
  const answer = (await rl.question(`\n${question}\nType "${word}" to continue, anything else to stop: `)).trim().toLowerCase();
  if (answer !== word) {
    console.log("Stopped. Nothing further was run.");
    rl.close();
    process.exit(0);
  }
}

run("Step 1 of 3: migration list (hosted vs local)", ["migration", "list", "--remote"]);
console.log("\nCheck the list above: every migration you expect to be already applied should show in both columns.");
await confirm("Continue to the dry run?", "dry-run");

run("Step 2 of 3: dry run (nothing is applied)", ["db", "push", "--remote", "--dry-run"]);
console.log("\nCheck that the list above is exactly the migrations you intend to apply to the HOSTED database.");
await confirm("Apply these migrations to the hosted database now? This changes live data structures.", "push");

run("Step 3 of 3: push to the hosted database", ["db", "push", "--remote"]);
console.log("\nDone. Run `npx supabase migration list --remote` to confirm local and remote match.");
rl.close();
