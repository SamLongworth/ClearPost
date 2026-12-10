export function PagePlaceholder({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex flex-col gap-1 px-8 py-6">
      <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
      <p className="m-0 text-muted">{note}</p>
    </div>
  );
}
