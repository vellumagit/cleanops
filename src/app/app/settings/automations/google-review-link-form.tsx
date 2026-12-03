"use client";

import { useActionState, useState } from "react";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/submit-button";
import { saveGoogleReviewUrlAction, type GoogleReviewUrlState } from "./actions";

/**
 * The Google review link, under the Google review request that sends it. It
 * also puts a "Share on Google" button in front of a client who leaves you
 * 4 or 5 stars. Moved here from Settings → Branding on 2026-12-02.
 */
export function GoogleReviewLinkForm({ current }: { current: string | null }) {
  const [state, formAction] = useActionState<GoogleReviewUrlState, FormData>(saveGoogleReviewUrlAction, {});
  const initial = current ?? "";
  const [draft, setDraft] = useState(initial);
  const dirty = draft.trim() !== initial;

  return (
    <form action={formAction} className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor="google_review_url" className="font-medium">
          Google review link
        </label>
        <Input
          id="google_review_url"
          name="google_review_url"
          type="url"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="https://g.page/r/xxxxxxxxxxxxxxxx/review"
          className="h-8 min-w-0 flex-1 font-mono text-xs sm:max-w-sm"
        />
        {dirty && (
          <SubmitButton size="sm" variant="outline" pendingLabel="Saving…">
            Save
          </SubmitButton>
        )}
        {!dirty && state.ok && <span className="text-emerald-700 dark:text-emerald-400">Saved</span>}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        From Google Business Profile → Ask for reviews → Share review link.
        {initial ? "" : " Nothing is sent until this is filled in."} It also gives a client who leaves you 4 or 5
        stars a &ldquo;Share on Google&rdquo; button.
      </p>
      {state.error && <p className="mt-1 text-[11px] text-red-700 dark:text-red-400">{state.error}</p>}
    </form>
  );
}
