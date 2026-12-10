"use client";

import { Button } from "@/components/ui/Button";

/** Opens the browser's print dialog. Hidden on the printed page itself. */
export function PrintButton() {
  return (
    <Button variant="primary" onClick={() => window.print()} className="print:hidden">
      Print
    </Button>
  );
}
