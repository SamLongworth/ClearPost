import { tickerItems } from "@/lib/marketing/ticker";
import { Ticker } from "./Ticker";

/** The ticker with the facts this deployment may state (flags are read on the server). */
export function TickerSection() {
  return <Ticker items={tickerItems()} />;
}
