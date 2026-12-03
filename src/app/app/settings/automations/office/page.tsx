import Link from "next/link";
import { AudiencePage } from "../audience-page";

export const metadata = { title: "Alerts to the office" };

/** Settings → Automations → Alerts to the office (automation-pages.ts). */
export default function OfficeAutomationsPage() {
  return (
    <AudiencePage id="office">
      {() => (
        <p className="mt-8 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
          These switches decide whether Sollos sends an alert at all. Which ones reach <em>you</em> personally is your
          own choice, under{" "}
          <Link href="/app/notifications/choices" className="underline underline-offset-2">
            What alerts you
          </Link>
          .
        </p>
      )}
    </AudiencePage>
  );
}
