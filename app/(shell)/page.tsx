import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ButtonLink } from "@/components/ui/Button";
import { getShellContext } from "@/lib/tenancy/context";
import { homeDestination, withQuery } from "@/lib/tenancy/modules";

export const metadata: Metadata = { title: "Home" };

/**
 * The home screen after sign-in: a card for each module the organisation has. With exactly one module, straight
 * into it (keeping the query string, so /?xero=connected still shows its message there). With none, a message.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getShellContext();
  const destination = homeDestination(ctx.modules);
  if (destination.kind === "none") redirect("/no-modules");
  if (destination.kind === "single") redirect(withQuery(destination.href, await searchParams));

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-7 px-8 py-6">
      <div>
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{ctx.tenant.name}</h1>
        <p className="mb-0 mt-1 text-muted">Your Clearpost modules.</p>
      </div>
      <section aria-label="Modules" className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        {destination.modules.map((m) => (
          <div key={m.key} className="flex min-h-[168px] flex-col gap-3 rounded-panel border border-line bg-surface p-4">
            <h2 className="m-0 text-[15px] font-semibold tracking-[-0.01em]">{m.name}</h2>
            <p className="m-0 leading-normal text-ink-secondary">{m.description}</p>
            <div className="mt-auto">
              <ButtonLink href={m.href} variant="primary" size="sm">
                Open
              </ButtonLink>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
