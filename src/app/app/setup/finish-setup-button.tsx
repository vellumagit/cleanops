"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { completeOnboardingAction } from "./actions";

/** Marks setup finished for the company and goes to the dashboard. */
export function FinishSetupButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() => startTransition(() => completeOnboardingAction())}
    >
      {pending && <Loader2 className="h-4 w-4 animate-spin" />}
      Finish setup
    </Button>
  );
}
