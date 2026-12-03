"use client";

import { useState, useTransition } from "react";
import { ArrowUpRight, Gift, Loader2, Check, AlertCircle } from "lucide-react";
import { redeemPromoCodeAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const REASONS: Record<string, string> = {
  invalid:
    "That isn't a Velluma code. If it's a discount for a paid plan, pick your plan above and enter it on the payment page.",
  expired: "That code has expired.",
  exhausted: "That code has already been fully redeemed.",
  already_redeemed: "Your organization has already used this code.",
  already_overridden:
    "Your account already has a billing override — no code needed.",
  empty: "Enter a code first.",
};

export function RedeemForm() {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<
    | null
    | { ok: true; kind: "free_forever" | "comp" }
    | { ok: false; message: string }
  >(null);

  function onSubmit(formData: FormData) {
    setResult(null);
    startTransition(async () => {
      const r = await redeemPromoCodeAction(formData);
      if (r.ok) {
        setResult({ ok: true, kind: r.kind });
      } else {
        setResult({
          ok: false,
          message: REASONS[r.reason] ?? "Could not redeem that code.",
        });
      }
    });
  }

  return (
    <div className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-5">
      <div className="flex items-start gap-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Gift className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Working with Velluma?</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Add your discount code here to unlock your free year of Sollos.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Velluma is the team behind Sollos. Velluma clients get their first
            year included, so ask your Velluma contact for your code.{" "}
            <a
              href="https://velluma.co"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2 hover:no-underline"
            >
              See what Velluma does
              <ArrowUpRight className="h-3 w-3" />
            </a>
          </p>

          <form action={onSubmit} className="mt-4 flex flex-wrap gap-2">
            <Input
              name="code"
              aria-label="Velluma discount code"
              placeholder="Velluma code"
              className="max-w-xs font-mono uppercase"
              autoCapitalize="characters"
              disabled={isPending}
            />
            <Button type="submit" size="sm" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Redeeming…
                </>
              ) : (
                "Unlock my free year"
              )}
            </Button>
          </form>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Have a discount code for a paid plan instead? Pick your plan above
            and enter it on the payment page.
          </p>

          {result?.ok && (
            <div className="mt-3 flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {result.kind === "free_forever"
                  ? "Code redeemed — your account is now free, forever. No billing will ever be charged."
                  : "Code accepted. Your Sollos account is now free of charge."}
              </span>
            </div>
          )}
          {result && !result.ok && (
            <div className="mt-3 flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{result.message}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
