"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { CHECKS, checkFromHash, hashForCheck } from "@/lib/marketing/checks";
import { CheckExample } from "./CheckExample";

const MOBILE = "(max-width: 639px)";
const REDUCED = "(prefers-reduced-motion: reduce)";
const matches = (query: string) => typeof window !== "undefined" && window.matchMedia(query).matches;

/** Where one rectangle sits relative to another, as the transform that moves the second onto the first. */
function flip(from: DOMRect, to: DOMRect): string {
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  return `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`;
}

/**
 * The checks grid and its detail dialog (spec section 6). Five tiles; selecting one opens a modal dialog that grows
 * from the tile (FLIP) on wide screens and fades in as a full-screen sheet on phones. The URL hash follows the open
 * check (#check-duplicates ...), Back closes the dialog, and a page loaded with a hash opens it.
 */
export function ChecksSection() {
  const [active, setActive] = useState<number | null>(null);
  const [fading, setFading] = useState(false);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);

  const activeRef = useRef<number | null>(null);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const panel = useRef<HTMLDivElement | null>(null);
  const headClose = useRef<HTMLButtonElement | null>(null);
  const footClose = useRef<HTMLButtonElement | null>(null);
  const origin = useRef<DOMRect | null>(null); // the tile the panel grows from, when there is one
  const lastIndex = useRef(0);
  const pushed = useRef(false); // true when opening added a history entry
  const closing = useRef(false);

  const finishClose = useCallback(() => {
    closing.current = false;
    setActive(null);
  }, []);

  /** Animates the panel back toward its tile (or fades it on a phone), then unmounts it. */
  const animateClose = useCallback(() => {
    if (closing.current || activeRef.current === null) return;
    closing.current = true;
    const el = panel.current;
    if (!el || matches(REDUCED)) return finishClose();
    const tile = tiles.current[lastIndex.current];
    const options: KeyframeAnimationOptions = { fill: "forwards" };
    const animation =
      matches(MOBILE) || !tile
        ? el.animate([{ opacity: 1 }, { opacity: 0 }], { ...options, duration: 200, easing: "ease-in" })
        : el.animate(
            [
              { transformOrigin: "top left", transform: "none" },
              { transformOrigin: "top left", transform: flip(tile.getBoundingClientRect(), el.getBoundingClientRect()) },
            ],
            { ...options, duration: 200, easing: "ease-in" },
          );
    animation.finished.then(finishClose, finishClose);
  }, [finishClose]);

  /** Close from the interface: step back in history if opening added an entry, otherwise tidy the URL. */
  const requestClose = useCallback(() => {
    if (pushed.current) {
      window.history.back(); // the popstate handler below closes the panel
    } else {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      animateClose();
    }
  }, [animateClose]);

  const openFromTile = (i: number) => {
    const tile = tiles.current[i];
    origin.current = tile ? tile.getBoundingClientRect() : null;
    lastIndex.current = i;
    window.history.pushState({ mkCheck: true }, "", hashForCheck(i));
    pushed.current = true;
    setActive(i);
  };

  const switchTo = (i: number) => {
    window.history.replaceState(window.history.state, "", hashForCheck(i));
    lastIndex.current = i;
    if (matches(REDUCED)) return setActive(i);
    setFading(true);
    window.setTimeout(() => {
      setActive(i);
      setFading(false);
    }, 60);
  };

  // A page loaded with a hash opens that check; Back and Forward follow the hash.
  useEffect(() => {
    const initial = checkFromHash(window.location.hash);
    if (initial !== null) {
      lastIndex.current = initial;
      queueMicrotask(() => setActive(initial));
    }
    const onPop = () => {
      const i = checkFromHash(window.location.hash);
      if (i === null) {
        pushed.current = false;
        animateClose();
      } else if (activeRef.current === null) {
        origin.current = tiles.current[i]?.getBoundingClientRect() ?? null;
        lastIndex.current = i;
        pushed.current = true;
        setActive(i);
      } else {
        lastIndex.current = i;
        setActive(i);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [animateClose]);

  /** Runs once when the panel element appears: grow from the tile, or fade. */
  const attachPanel = (el: HTMLDivElement | null) => {
    panel.current = el;
    if (!el || el.dataset.opened) return;
    el.dataset.opened = "1";
    if (matches(REDUCED)) return;
    const from = origin.current;
    origin.current = null;
    if (matches(MOBILE) || !from) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: matches(MOBILE) ? 200 : 120, easing: "ease-out" });
      return;
    }
    el.animate(
      [
        { transformOrigin: "top left", transform: flip(from, el.getBoundingClientRect()) },
        { transformOrigin: "top left", transform: "none" },
      ],
      { duration: 240, easing: "ease-out" },
    );
    // The content stays hidden for the first half, then fades in over the last 120 ms.
    el.querySelector(".mk-dlg-fade")?.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 1 }], { duration: 240 });
  };

  const check = active === null ? null : CHECKS[active];

  return (
    <section id="checks" className="mk-section" aria-labelledby="checks-title">
      <div className="mk-container">
        <h2 id="checks-title">Five checks on every invoice.</h2>
        <p className="mk-lead mk-checks-sub">Select a check to see how it works.</p>
        <div className="mk-tiles">
          {CHECKS.map((c, i) => (
            <button
              key={c.slug}
              type="button"
              ref={(el) => {
                tiles.current[i] = el;
              }}
              className="mk-tile"
              aria-haspopup="dialog"
              onClick={() => openFromTile(i)}
            >
              <span className="mk-tile-square" aria-hidden="true" />
              <span className="mk-tile-title">{c.title}</span>
              <span className="mk-tile-summary">{c.summary}</span>
            </button>
          ))}
        </div>
        <noscript>
          <div className="mk-noscript">
            {CHECKS.map((c) => (
              <div key={c.slug}>
                <h3>{c.title}</h3>
                <p>{c.explanation}</p>
                <p>Example: {c.example.join(". ")}. {c.exampleStatus.label}.</p>
                <p>What you see: {c.whatYouSee}</p>
              </div>
            ))}
          </div>
        </noscript>
      </div>

      <div ref={setPortalRoot} />
      <Dialog.Root open={active !== null} onOpenChange={() => undefined}>
        <Dialog.Portal container={portalRoot}>
          <Dialog.Overlay className="mk-overlay" />
          <Dialog.Content
            ref={attachPanel}
            className="mk-dlg"
            onEscapeKeyDown={(e) => {
              e.preventDefault();
              requestClose();
            }}
            onPointerDownOutside={(e) => {
              e.preventDefault();
              requestClose();
            }}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              (matches(MOBILE) ? headClose : footClose).current?.focus();
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              tiles.current[lastIndex.current]?.focus();
            }}
          >
            {check && active !== null && (
              <>
                <div className="mk-dlg-head">
                  <Dialog.Title className="mk-dlg-title">{check.title}</Dialog.Title>
                  <button type="button" ref={headClose} className="mk-dlg-close mk-dlg-close-head" onClick={requestClose}>
                    Close <Cross />
                  </button>
                </div>
                <div className="mk-dlg-fade" data-fading={fading}>
                  <div className="mk-dlg-body">
                    <p className="mk-dlg-label">
                      Check {active + 1} of {CHECKS.length}
                    </p>
                    <Dialog.Description className="mk-dlg-text">{check.explanation}</Dialog.Description>
                    <CheckExample check={check} />
                    <p className="mk-dlg-see">
                      <span className="mk-dlg-see-label">What you see: </span>
                      {check.whatYouSee}
                    </p>
                  </div>
                </div>
                <div className="mk-dlg-controls">
                  <button type="button" className="mk-dlg-button" onClick={() => switchTo((active + CHECKS.length - 1) % CHECKS.length)}>
                    Previous
                  </button>
                  <button type="button" className="mk-dlg-button" onClick={() => switchTo((active + 1) % CHECKS.length)}>
                    Next
                  </button>
                  <button type="button" ref={footClose} className="mk-dlg-close mk-dlg-close-foot" onClick={requestClose}>
                    Close <Cross />
                  </button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

function Cross() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3l8 8M11 3l-8 8" />
    </svg>
  );
}
