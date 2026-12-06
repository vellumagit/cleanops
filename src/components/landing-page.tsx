import type { Metadata } from "next";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen, CheckCircle2, Globe2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ComparisonTable } from "@/components/comparison-table";
import { JsonLd } from "@/components/json-ld";
import { MarketingFooter, MarketingHeader } from "@/components/marketing-chrome";
import { getHelpArticle } from "@/content/help";
import { LANDING_PAGES, type LandingPageContent, type LandingShot } from "@/content/landing";
import { COMPARE_PAGES } from "@/content/compare";
import {
  breadcrumbJsonLd,
  faqPageJsonLd,
  softwareApplicationJsonLd,
} from "@/lib/seo";
// The homepage's screens: a seeded demo company, never production.
import fieldJobShot from "@/assets/landing/field-job.webp";
import fieldTodayShot from "@/assets/landing/field-today.webp";
import invoiceShot from "@/assets/landing/invoice.webp";
import payrollShot from "@/assets/landing/payroll.webp";
import schedulingShot from "@/assets/landing/scheduling.webp";

const SHOTS: Record<LandingShot, { src: StaticImageData; alt: string }> = {
  scheduling: {
    src: schedulingShot,
    alt: "The scheduling board for one week: a row per cleaner, a card per booking with time, length and status, and a revenue strip showing scheduled, earned and remaining.",
  },
  "field-today": {
    src: fieldTodayShot,
    alt: "The cleaner's Today screen: one job in progress, on the clock, with an I'm done button.",
  },
  "field-job": {
    src: fieldJobShot,
    alt: "A job on the cleaner's phone: time on the clock, I'm done, the address with Open in Maps, and the client's phone number.",
  },
  invoice: {
    src: invoiceShot,
    alt: "An invoice: total, paid, balance and due date, send-again and public-link buttons, line items with GST, and an hours check comparing booked and clocked time.",
  },
  payroll: {
    src: payrollShot,
    alt: "The payroll page: the next pay period with unpaid hours, wages waiting and people, a flagged shift to review, and totals for employees and contractors.",
  },
};

/**
 * The template behind every landing page (src/content/landing.ts). Each page
 * file is three lines; the words live in the content module and the layout
 * lives here, so four pages can't drift into four designs.
 */

export function landingMetadata(
  page: Pick<LandingPageContent, "slug" | "metaTitle" | "metaDescription">,
): Metadata {
  return {
    title: page.metaTitle,
    description: page.metaDescription,
    alternates: { canonical: `/${page.slug}` },
    openGraph: {
      // Replaces the layout's openGraph object wholesale, so siteName is
      // restated rather than inherited.
      type: "website",
      siteName: "Sollos 3",
      title: `${page.metaTitle} · Sollos 3`,
      description: page.metaDescription,
      url: `/${page.slug}`,
    },
  };
}

export function LandingPage({ page }: { page: LandingPageContent }) {
  const others = LANDING_PAGES.filter((p) => p.slug !== page.slug);

  return (
    <main className="sollos-wash relative flex flex-1 flex-col">
      <JsonLd
        data={[
          softwareApplicationJsonLd(),
          faqPageJsonLd(page.faqs),
          breadcrumbJsonLd([[page.navLabel, `/${page.slug}`]]),
        ]}
      />
      <div className="sollos-dots absolute inset-0" aria-hidden />
      <MarketingHeader />

      {/* Hero */}
      <section className="relative z-10 mx-auto w-full max-w-3xl px-6 pt-16 pb-14 text-center">
        <div className="sollos-kicker inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm">
          {page.kicker}
        </div>
        <h1 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-5xl">
          {page.h1}
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
          {page.intro}
        </p>
        <CtaButtons className="mt-8" />
        <p className="mt-3 text-xs text-muted-foreground">
          14-day free trial · No credit card · Month to month
        </p>
      </section>

      {page.heroShot && (
        <section className="relative z-10 mx-auto w-full max-w-5xl px-6 pb-16">
          <Image
            src={SHOTS[page.heroShot].src}
            alt={SHOTS[page.heroShot].alt}
            sizes="(min-width: 1024px) 976px, 92vw"
            placeholder="blur"
            className="h-auto w-full rounded-xl border border-border shadow-lg"
          />
        </section>
      )}

      {/* What it does */}
      <section className="relative z-10 mx-auto w-full max-w-5xl space-y-5 px-6 pb-16">
        {page.sections.map((s) => {
          const guide = s.guide ? getHelpArticle(s.guide) : undefined;
          return (
            <div
              key={s.heading}
              className="grid gap-6 rounded-xl border border-border bg-white/80 p-6 shadow-sm backdrop-blur-sm sm:p-8 lg:grid-cols-[2fr_3fr]"
            >
              <div>
                <h2 className="text-xl font-bold tracking-tight sm:text-2xl">
                  {s.heading}
                </h2>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  {s.body}
                </p>
                {guide && (
                  <Link
                    href={`/help/${guide.slug}`}
                    className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    How it works: {guide.title}
                  </Link>
                )}
              </div>
              <ul className="space-y-3">
                {s.points.map((point) => (
                  <li
                    key={typeof point === "string" ? point : point.lead}
                    className="flex items-start gap-2.5 text-sm leading-6"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    {typeof point === "string" ? (
                      <span>{point}</span>
                    ) : (
                      <span>
                        <strong className="font-semibold">{point.lead}</strong> {point.text}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>

      {page.flow && <Flow flow={page.flow} />}

      {page.table && (
        <section className="relative z-10 mx-auto w-full max-w-5xl px-6 pb-16">
          <div className="rounded-xl border border-border bg-white/80 p-6 shadow-sm backdrop-blur-sm sm:p-8">
            <h2 className="text-xl font-bold tracking-tight sm:text-2xl">{page.table.heading}</h2>
            <ComparisonTable
              className="mt-6"
              highlight={1}
              columns={page.table.columns}
              rows={page.table.rows.map(([label, ...cells]) => ({ label, cells }))}
            />
          </div>
        </section>
      )}

      {/* Canada & US, and price */}
      <section className="relative z-10 mx-auto grid w-full max-w-5xl gap-5 px-6 pb-16 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-white/80 p-6 shadow-sm backdrop-blur-sm">
          <Globe2 className="h-5 w-5 text-sky-500" />
          <h2 className="mt-3 text-lg font-bold tracking-tight">
            Built for Canada and the US
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Bill your clients in CAD or USD, put your own tax label and rate
            on invoices (GST, HST or sales tax), and see your province&apos;s
            or state&apos;s statutory holidays right on the schedule.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-white/80 p-6 shadow-sm backdrop-blur-sm">
          <p className="text-sm font-semibold">Simple pricing</p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight">
            From $59<span className="text-sm font-medium text-muted-foreground">/month USD</span>
          </p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Starter covers up to 3 cleaners, Team is $119 for up to 10, and Growth is $189 for up to 25.
            Month to month, cancel anytime.
          </p>
          {page.priceNote && (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">{page.priceNote}</p>
          )}
          <Link
            href="/pricing"
            className="mt-3 inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
          >
            Compare plans <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>

      {/* FAQ */}
      <section className="relative z-10 mx-auto w-full max-w-3xl px-6 pb-16">
        <h2 className="mb-6 text-center text-2xl font-bold tracking-tight sm:text-3xl">
          Common questions
        </h2>
        <div className="divide-y divide-border rounded-xl border border-border bg-white/80 shadow-sm backdrop-blur-sm">
          {page.faqs.map((f) => (
            <details key={f.q} className="group px-5 py-4 sm:px-6">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
                {f.q}
                <span className="text-muted-foreground transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {f.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      {/* Final CTA */}
      <section className="relative z-10 mx-auto w-full max-w-3xl px-6 pb-14 text-center">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Try it with your own jobs
        </h2>
        <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">
          {page.closing ??
            "Set up your services, add a few clients, and book next week. 14 days free, no card required."}
        </p>
        <CtaButtons className="mt-6" />
      </section>

      {/* The other landing pages */}
      <nav
        aria-label="More from Sollos 3"
        className="relative z-10 mx-auto w-full max-w-5xl px-6 pb-16"
      >
        <p className="text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Also on Sollos 3
        </p>
        <ul className="mt-3 flex flex-wrap justify-center gap-2">
          {[...others, ...COMPARE_PAGES].map((o) => (
            <li key={o.slug}>
              <Link
                href={`/${o.slug}`}
                className="inline-flex rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm transition-colors hover:text-foreground"
              >
                {o.navLabel}
              </Link>
            </li>
          ))}
          <li>
            <Link
              href="/help"
              className="inline-flex rounded-full border border-border bg-white px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm transition-colors hover:text-foreground"
            >
              Help guides
            </Link>
          </li>
        </ul>
      </nav>

      <MarketingFooter />
    </main>
  );
}

function Flow({ flow }: { flow: NonNullable<LandingPageContent["flow"]> }) {
  return (
    <section className="relative z-10 mx-auto w-full max-w-5xl px-6 pb-16">
      <div className="rounded-xl border border-border bg-white/80 p-6 shadow-sm backdrop-blur-sm sm:p-8">
        <h2 className="text-xl font-bold tracking-tight sm:text-2xl">{flow.heading}</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">{flow.intro}</p>
        <ol className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
          {flow.steps.map((s, i) => {
            const guide = s.guide ? getHelpArticle(s.guide) : undefined;
            return (
              <li key={s.title} className="flex items-start gap-3 text-sm leading-6">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="mt-1 text-muted-foreground">{s.body}</p>
                  {guide && (
                    <Link
                      href={`/help/${guide.slug}`}
                      className="mt-1 inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      {guide.title}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {flow.shots.map(({ shot, caption }) => (
            <li key={shot}>
              <figure>
                {/* One height for phone and desktop screens, each shown from its top; payroll skips its sidebar. */}
                <div className="h-64 overflow-hidden rounded-lg border border-border bg-white shadow-sm">
                  <Image
                    src={SHOTS[shot].src}
                    alt={SHOTS[shot].alt}
                    sizes="(min-width: 640px) 440px, 92vw"
                    placeholder="blur"
                    className={cn("h-full w-full object-cover object-left-top", shot === "payroll" && "object-[26%_top]")}
                  />
                </div>
                <figcaption className="mt-2 text-xs text-muted-foreground">{caption}</figcaption>
              </figure>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm leading-6 text-muted-foreground">{flow.outro}</p>
      </div>
    </section>
  );
}

export function CtaButtons({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-3", className)}>
      <Link
        href="/signup"
        className={cn(
          buttonVariants({ size: "lg" }),
          "rounded-full px-6 text-sm font-semibold sollos-cta-glow",
        )}
      >
        Start free trial
        <ArrowRight className="ml-1.5 h-4 w-4" />
      </Link>
      <Link
        href="/pricing"
        className={cn(
          buttonVariants({ size: "lg", variant: "outline" }),
          "rounded-full border-border bg-white px-6 text-sm font-semibold shadow-sm hover:bg-muted",
        )}
      >
        See pricing
      </Link>
    </div>
  );
}
