// Loading placeholders, shown the moment a page is opened while its data loads (the route's loading.tsx).
// Flat blocks in the divider grey, square-ish corners (design tokens: no shadows, gradients or pills), a gentle
// pulse only for people who have not asked for reduced motion, and one "Loading" announcement for screen readers.

const Bar = ({ className }: { className: string }) => <div aria-hidden="true" className={`rounded-control bg-divider ${className}`} />;

function Loading({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" data-testid="page-loading" className={`flex flex-col gap-5 px-8 py-6 motion-safe:animate-pulse ${className}`}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

const Title = () => (
  <div className="flex flex-col gap-2">
    <Bar className="h-6 w-56" />
    <Bar className="h-3.5 w-96 max-w-full" />
  </div>
);

/** Any page: a title and two panels. */
export function PageSkeleton() {
  return (
    <Loading label="Loading the page">
      <Title />
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4">
          <Bar className="h-3.5 w-40" />
          <Bar className="h-3.5 w-full" />
          <Bar className="h-3.5 w-5/6" />
          <Bar className="h-3.5 w-2/3" />
        </div>
      ))}
    </Loading>
  );
}

/** The review queue: the number strip, then a table. */
export function QueueSkeleton() {
  return (
    <Loading label="Loading the review queue">
      <Title />
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-line bg-line md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2 bg-surface p-4">
            <Bar className="h-3 w-24" />
            <Bar className="h-8 w-16" />
          </div>
        ))}
      </div>
      <div className="rounded-panel border border-line bg-surface">
        <div className="border-b border-line px-4 py-3">
          <Bar className="h-3.5 w-1/2" />
        </div>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 border-t border-divider px-4 py-4 first:border-t-0">
            <Bar className="h-3.5 w-1/4" />
            <Bar className="h-3.5 w-1/6" />
            <Bar className="h-3.5 w-1/6" />
            <Bar className="ml-auto h-3.5 w-20" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

/** One invoice: the header band, then the document beside the details. */
export function DetailSkeleton() {
  return (
    <Loading label="Loading the invoice">
      <div className="flex flex-col gap-2">
        <Bar className="h-3 w-32" />
        <Bar className="h-7 w-72 max-w-full" />
        <Bar className="h-3.5 w-48" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="h-[520px] rounded-panel border border-line bg-surface" />
        <div className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4">
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="flex gap-4">
              <Bar className="h-3.5 w-28" />
              <Bar className="h-3.5 flex-1" />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}
