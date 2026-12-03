"use client";

import { useActionState, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { FormError, FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { saveCompanyNameAction, type CompanyNameFormState } from "./actions";

const empty: CompanyNameFormState = {};

/** The company's name: the From name on emails, invoices, the sidebar. */
export function CompanyNameForm({ currentName }: { currentName: string }) {
  const [state, formAction] = useActionState(saveCompanyNameAction, empty);
  // Controlled, so the box keeps what was saved after React resets the form.
  const [name, setName] = useState(currentName);

  return (
    <form action={formAction} className="max-w-lg space-y-4">
      <FormError message={state.errors?._form} />
      {state.success && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Saved. New emails and invoices use this name.
        </div>
      )}
      <FormField
        label="Company name"
        htmlFor="company_name"
        error={state.errors?.name}
        hint="How clients and your team see you: the name your emails come from, on invoices, and in the app."
      >
        <Input
          id="company_name"
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          required
        />
      </FormField>
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Saving…">Save name</SubmitButton>
      </div>
    </form>
  );
}
