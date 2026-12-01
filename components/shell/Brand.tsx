import { PRODUCT_NAME } from "@/lib/config";

/** 20px accent square with a simple glyph, and the wordmark. */
export function Brand() {
  return (
    <div className="flex items-center gap-2">
      <div className="flex size-5 items-center justify-center rounded-control bg-accent">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#FFFFFF" strokeWidth="1.6" aria-hidden="true">
          <path d="M9 3H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h4" />
        </svg>
      </div>
      <span className="text-[15px] font-semibold tracking-[-0.01em]">{PRODUCT_NAME}</span>
    </div>
  );
}
