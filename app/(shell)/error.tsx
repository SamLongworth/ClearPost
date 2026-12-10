"use client";

import { Button, ButtonLink } from "@/components/ui/Button";
import { StatusScreen } from "@/components/ui/StatusScreen";

// Something failed while loading a page (a database or network problem). The top bar stays; nothing was changed.
// The reference lets us find the error in the logs without the page showing any detail of it.
export default function ShellError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <StatusScreen
      title="Something went wrong"
      actions={
        <>
          <Button variant="primary" onClick={() => reset()}>
            Try again
          </Button>
          <ButtonLink href="/review-queue">Go to the review queue</ButtonLink>
        </>
      }
    >
      <p className="m-0">This page could not be loaded. Nothing you saved has been lost. Try again in a moment; if it keeps happening, tell us the reference below.</p>
      {error.digest ? <p className="m-0 mt-2 text-[12px] text-muted">Reference: <span className="font-mono">{error.digest}</span></p> : null}
    </StatusScreen>
  );
}
