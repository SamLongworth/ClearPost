import Image from "next/image";

// The wordmark is an outlined SVG (public/brand). viewBox 1000 x 254.52.
export function Wordmark({ variant = "ink", height = 28 }: { variant?: "ink" | "white"; height?: number }) {
  const width = Math.round((1000 / 254.52) * height);
  return (
    <Image
      src={variant === "ink" ? "/brand/clearpost-wordmark-ink-blue.svg" : "/brand/clearpost-wordmark-white.svg"}
      alt="Clearpost"
      width={width}
      height={height}
      style={{ height, width: "auto" }} // exact whole-pixel height, so the vector edges land on the pixel grid
      unoptimized
      priority
    />
  );
}
