"use client";

import { useActionState, useState } from "react";
import { suppliesAnswerAction, suppliesStopAction, type SuppliesState } from "./actions";

const empty: SuppliesState = {};

/**
 * The person's own controls: yes (by email or by text), switch, stop, and
 * turn back on. One question at a time, big targets, and what happened said
 * in a sentence afterwards.
 */
export function SuppliesForm({
  token,
  status,
  channel,
  email,
  phone,
  canText,
  companyName,
  button,
}: {
  token: string;
  status: "invited" | "active" | "stopped";
  channel: "email" | "sms" | null;
  email: string;
  phone: string;
  /** The company has texting switched on. */
  canText: boolean;
  companyName: string;
  /** The company's colour for the main button, readable in both themes. */
  button: { backgroundColor: string; color: string; borderColor: string };
}) {
  // Start on what they have now; someone invited by text starts on text.
  const [choice, setChoice] = useState<"email" | "sms">(channel ?? (canText && !email && phone ? "sms" : "email"));
  // Someone already getting messages sees their state first, not the form.
  const [changing, setChanging] = useState(status !== "active");
  const [answer, sendAnswer, answering] = useActionState<SuppliesState, FormData>(async (prev, formData) => {
    const res = await suppliesAnswerAction(prev, formData);
    if (res.ok) setChanging(false);
    return res;
  }, empty);
  const [stop, sendStop, stopping] = useActionState<SuppliesState, FormData>(suppliesStopAction, empty);

  const said = stop.ok ?? answer.ok;
  const error = stop.error ?? answer.error;

  return (
    <div className="mt-6 space-y-4">
      {said && (
        <p role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-base text-emerald-800 dark:text-emerald-200">
          {said}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-base text-red-700 dark:text-red-200">
          {error}
        </p>
      )}

      {changing ? (
        <form action={sendAnswer} className="space-y-4">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="channel" value={choice} />

          {canText && (
            <div role="radiogroup" aria-label="How to reach you" className="grid grid-cols-2 gap-2">
              {(
                [
                  ["email", "Email me"],
                  ["sms", "Text me"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={choice === value}
                  onClick={() => setChoice(value)}
                  className={`min-h-14 rounded-xl border px-4 text-lg font-semibold transition-colors ${
                    choice === value ? "border-foreground bg-muted text-foreground" : "border-border text-muted-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {choice === "email" ? (
            <label className="block">
              <span className="text-base font-medium">Your email</span>
              <input
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                defaultValue={email}
                placeholder="you@example.com"
                className="mt-1.5 block min-h-14 w-full rounded-xl border border-border bg-background px-4 text-lg"
              />
            </label>
          ) : (
            <label className="block">
              <span className="text-base font-medium">Your mobile number</span>
              <input
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                defaultValue={phone}
                placeholder="403 555 0123"
                className="mt-1.5 block min-h-14 w-full rounded-xl border border-border bg-background px-4 text-lg"
              />
              <span className="mt-1.5 block text-sm text-muted-foreground">
                By pressing the button you agree to get texts from {companyName} about supplies. A few a month at most.
                Message and data rates may apply. Reply STOP to any of them to stop.
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={answering}
            style={button}
            className="flex min-h-14 w-full items-center justify-center rounded-xl border px-5 text-lg font-semibold disabled:opacity-60"
          >
            {answering ? "Saving…" : status === "active" ? "Save" : status === "stopped" ? "Turn them back on" : "Yes, tell me"}
          </button>
          {status === "active" && (
            <button type="button" onClick={() => setChanging(false)} className="block w-full py-2 text-base text-muted-foreground underline underline-offset-2">
              Never mind
            </button>
          )}
        </form>
      ) : (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setChanging(true)}
            className="flex min-h-14 w-full items-center justify-center rounded-xl border border-border px-5 text-lg font-semibold"
          >
            {channel === "sms" ? "Switch to email, or change my number" : canText ? "Switch to text, or change my email" : "Change my email"}
          </button>
        </div>
      )}

      {status !== "stopped" && (
        <form action={sendStop}>
          <input type="hidden" name="token" value={token} />
          <button
            type="submit"
            disabled={stopping}
            className="flex min-h-12 w-full items-center justify-center rounded-xl px-5 text-base text-muted-foreground underline underline-offset-2 disabled:opacity-60"
          >
            {stopping ? "Stopping…" : status === "invited" ? "No thanks, don't ask me again" : "Stop these messages"}
          </button>
        </form>
      )}
    </div>
  );
}
