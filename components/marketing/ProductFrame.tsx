import Image from "next/image";
import { SHOTS, type ShotName } from "@/lib/marketing/product";

/**
 * A flat frame for a product screenshot: a 1px border and 4px corners, on a light grey panel, with no shadow. The
 * panel clips its contents, so a screenshot wider than the panel bleeds off its edge instead of shrinking: the text
 * in it is always shown at the size the app draws it, or larger. `width` is the displayed width in CSS pixels
 * (the file's own width if omitted); the image is 2x, so it stays sharp on high-density screens.
 */
export function ProductFrame({ shot, alt, width, priority = false, className = "" }: { shot: ShotName; alt: string; width?: number; priority?: boolean; className?: string }) {
  const s = SHOTS[shot];
  const w = width ?? s.width;
  const h = Math.round((s.height * w) / s.width);
  return (
    <div className={`mk-product ${className}`.trim()}>
      <div className="mk-product-frame" style={{ width: w }}>
        <Image src={s.src} alt={alt} width={w} height={h} quality={90} priority={priority} sizes={`${w}px`} />
      </div>
    </div>
  );
}
