import { Wordmark } from "@/components/brand/Wordmark";

/**
 * The Clearpost wordmark (public/brand): white on the black frame ("dark": the app's top bar and the portal's),
 * ink blue on light pages (sign-in, no access). Its alt text is the product name.
 */
export function Brand({ tone = "light", height = 22 }: { tone?: "light" | "dark"; height?: number }) {
  return (
    <div className="flex shrink-0 items-center">
      <Wordmark variant={tone === "dark" ? "white" : "ink"} height={height} />
    </div>
  );
}
