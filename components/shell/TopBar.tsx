import { signOut } from "@/app/(auth)/actions";
import { initials } from "@/lib/format";
import { Brand } from "./Brand";
import { PrimaryNav } from "./PrimaryNav";

/**
 * The black top bar (56px on desktop): white logo, white navigation, sign out and the initials square.
 * Below 640px the navigation drops to its own row and scrolls sideways within it, so the page never does.
 */
export function TopBar({ userName, sample, modules }: { userName: string; sample: boolean; modules: readonly string[] }) {
  return (
    <header className="flex flex-wrap items-center gap-x-7 bg-frame px-4 text-on-frame sm:h-(--h-topbar) sm:flex-nowrap sm:px-8">
      <div className="flex h-12 items-center sm:h-auto">
        <Brand tone="dark" />
      </div>
      <div className="order-2 ml-auto flex items-center gap-3 sm:order-3">
        {sample ? (
          <span className="whitespace-nowrap rounded-control border border-frame-line px-2 py-[3px] text-[12px] text-on-frame-muted">Sample data</span>
        ) : null}
        <form action={signOut}>
          <button type="submit" className="cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-[12px] text-on-frame-muted hover:text-on-frame">
            Sign out
          </button>
        </form>
        <div
          role="img"
          aria-label={`Signed in as ${userName}`}
          className="flex size-7 shrink-0 items-center justify-center rounded-control bg-on-frame text-[11px] font-semibold text-frame"
        >
          {initials(userName)}
        </div>
      </div>
      <PrimaryNav modules={modules} />
    </header>
  );
}
