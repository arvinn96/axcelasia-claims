"use client";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui";

/** A submit button that asks "Are you sure?" (saying what will happen) before the form is sent. */
export function ConfirmButton({ message, onClick, ...p }: ComponentProps<typeof Button> & { message: string }) {
  return (
    <Button
      {...p}
      type="submit"
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
        onClick?.(e);
      }}
    />
  );
}
