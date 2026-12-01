import { signOut } from "@/app/(auth)/actions";
import { initials } from "@/lib/format";
import { Brand } from "./Brand";
import { PrimaryNav } from "./PrimaryNav";

export function TopBar({ userName, sample }: { userName: string; sample: boolean }) {
  return (
    <header className="flex h-(--h-topbar) flex-wrap items-center gap-7 border-b border-line bg-surface px-8">
      <Brand />
      <PrimaryNav />
      <div className="ml-auto flex items-center gap-3">
        {sample ? (
          <span className="rounded-control border border-line px-2 py-[3px] text-[12px] text-muted">Sample data</span>
        ) : null}
        <form action={signOut}>
          <button type="submit" className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-muted hover:text-ink">
            Sign out
          </button>
        </form>
        <div
          role="img"
          aria-label={`Signed in as ${userName}`}
          className="flex size-7 items-center justify-center rounded-control bg-ink text-[11px] font-semibold text-white"
        >
          {initials(userName)}
        </div>
      </div>
    </header>
  );
}
