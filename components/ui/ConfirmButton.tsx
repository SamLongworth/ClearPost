"use client";

import { Button } from "./Button";
import type { ComponentProps } from "react";

/** Submit button that asks for confirmation first (for hard-to-reverse actions). */
export function ConfirmSubmitButton({ message, ...rest }: ComponentProps<typeof Button> & { message: string }) {
  return (
    <Button
      type="submit"
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
      {...rest}
    />
  );
}
