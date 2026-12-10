"use client";

import { Button } from "@/components/ui/Button";
import { StatusScreen } from "@/components/ui/StatusScreen";

// The approver portal's error screen: the same message, without links into the main app.
export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <StatusScreen title="Something went wrong" actions={<Button variant="primary" onClick={() => reset()}>Try again</Button>}>
      <p className="m-0">This page could not be loaded. Nothing has been approved or changed. Try again in a moment.</p>
      {error.digest ? <p className="m-0 mt-2 text-[12px] text-muted">Reference: <span className="font-mono">{error.digest}</span></p> : null}
    </StatusScreen>
  );
}
