import { PRODUCT_NAME } from "@/lib/config";

/**
 * 20px square with a simple glyph, and the wordmark. On the dark frame ("dark") the square is white with a
 * dark glyph and the wordmark is white; on light pages the square is the accent with a white glyph.
 */
export function Brand({ tone = "light" }: { tone?: "light" | "dark" }) {
  const dark = tone === "dark";
  return (
    <div className="flex shrink-0 items-center gap-2">
      <div className={`flex size-5 items-center justify-center rounded-control ${dark ? "bg-on-frame" : "bg-accent"}`}>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" strokeWidth="1.6" aria-hidden="true" className={dark ? "stroke-frame" : "stroke-white"}>
          <path d="M9 3H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h4" />
        </svg>
      </div>
      <span className={`text-[15px] font-semibold tracking-[-0.01em] ${dark ? "text-on-frame" : ""}`}>{PRODUCT_NAME}</span>
    </div>
  );
}
