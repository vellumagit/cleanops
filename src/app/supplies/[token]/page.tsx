import { checkIpRateLimit } from "@/lib/rate-limit-helpers";
import { brandButtonColors } from "@/lib/readable-on";
import { stockPageByToken } from "@/lib/stock-alerts";
import { SuppliesForm } from "./supplies-form";

export const metadata = { title: "Supply alerts", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * A person outside the company, deciding whether to hear when supplies at
 * their place run low (lib/stock-alerts.ts). Opened from the invitation or
 * from the link at the bottom of any alert. No sign-in: the signed link is
 * the permission, and it opens this one person's choices and nothing else.
 *
 * Built to the client screens' rules: the cleaning company's name and
 * colour, large type, one question at a time. They see the names of the
 * items they were added to and whether each is low, never the rest of the
 * company's inventory.
 */
export default async function SuppliesPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const limit = await checkIpRateLimit("supplies-link", 60, 60_000);
  if (!limit.allowed) {
    return (
      <Frame>
        <h1 className="text-2xl font-bold">One moment</h1>
        <p className="mt-2 text-base text-muted-foreground">That&rsquo;s a lot of visits to this page. Wait a minute and open the link again.</p>
      </Frame>
    );
  }

  const page = await stockPageByToken(token);
  if (!page) {
    return (
      <Frame>
        <h1 className="text-2xl font-bold">This link has stopped working</h1>
        <p className="mt-2 text-base text-muted-foreground">
          If you were getting messages about supplies and want to change them, ask your cleaning company to send you a new
          link.
        </p>
      </Frame>
    );
  }

  const { contact, org, items } = page;
  const heading =
    contact.status === "active"
      ? "You'll hear when supplies run low"
      : contact.status === "stopped"
        ? "You've stopped these messages"
        : "Want to know when supplies run low?";
  const where = contact.channel === "sms" ? `by text to ${contact.phone}` : `by email to ${contact.email}`;

  return (
    <Frame>
      <div className="flex items-center gap-3">
        {org.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- the company's own logo, from its own storage
          <img src={org.logo_url} alt="" className="h-10 w-auto max-w-[9rem] object-contain" />
        ) : null}
        <p className="text-base font-semibold">{org.name}</p>
      </div>

      <h1 className="mt-6 text-balance text-2xl font-bold tracking-tight">{heading}</h1>

      <p className="mt-2 text-base text-muted-foreground" data-supplies-summary>
        {contact.status === "active"
          ? `${org.name} sends you a short message, ${where}, when one of these runs low.`
          : contact.status === "stopped"
            ? `${org.name} won't send you anything about supplies. You can turn the messages back on here whenever you like.`
            : `${org.name} looks after supplies at your place and can send you a short message when one runs low, so you can send more. Nothing is sent unless you say yes.`}
      </p>

      {items.length > 0 ? (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border text-base" data-supplies-items>
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
              {item.low ? (
                <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-sm font-medium text-amber-800 dark:text-amber-200">
                  Low now: {item.quantity} left
                </span>
              ) : (
                <span className="shrink-0 text-sm text-muted-foreground">Fine for now</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-xl border border-border px-4 py-3 text-base text-muted-foreground">
          {org.name} hasn&rsquo;t picked any supplies for you yet.
        </p>
      )}

      <SuppliesForm
        token={token}
        status={contact.status}
        channel={contact.channel}
        email={contact.email ?? ""}
        phone={contact.phone ?? ""}
        canText={org.sms_enabled}
        companyName={org.name}
        button={brandButtonColors(org.brand_color)}
      />

      {org.contact_phone ? (
        <p className="mt-6 text-center text-sm text-muted-foreground">
          Questions? Call {org.name} at{" "}
          <a href={`tel:${org.contact_phone}`} className="font-medium text-foreground underline underline-offset-2">
            {org.contact_phone}
          </a>
          .
        </p>
      ) : null}
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] justify-center bg-muted/30 px-4 py-8">
      <main className="h-fit w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">{children}</main>
    </div>
  );
}
