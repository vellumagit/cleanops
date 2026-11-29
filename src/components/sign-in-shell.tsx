import Image from "next/image";
import Link from "next/link";
import { BriefcaseBusiness, CalendarDays, Check, Home, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import schedulingShot from "@/assets/landing/scheduling.webp";

/**
 * The frame both sign-in pages share, client and team: the homepage's look,
 * the form on the left, and on a wide screen a picture of what is behind the
 * door on the right. On a phone it is the form alone, starting at the top.
 *
 * `here` draws the switch between the two sign-ins. Leave it out where the
 * person has already said which one they are (an emailed link, an invite).
 */
export function SignInShell({
  here,
  title,
  lede,
  aside,
  children,
}: {
  here?: "client" | "team";
  title: string;
  lede?: React.ReactNode;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex min-h-[100dvh] flex-1 flex-col overflow-x-clip bg-background text-foreground">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(70%_70%_at_30%_0%,rgba(99,102,241,0.14),transparent_70%)]"
      />
      <header className="relative z-10 mx-auto w-full max-w-6xl px-5 pt-5 sm:px-8 sm:pt-7">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <Image src="/sollos-logo.png" alt="" width={32} height={32} className="rounded-lg dark:invert" />
          <span className="text-base font-semibold tracking-tight">Sollos 3</span>
        </Link>
      </header>

      <main
        className={cn(
          "relative z-10 mx-auto grid w-full max-w-6xl flex-1 content-start gap-16 px-5 pb-12 pt-8 sm:px-8 sm:content-center sm:pt-6",
          aside && "lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-center",
        )}
      >
        <div className="group/door mx-auto w-full max-w-[26rem]">
          {here && <SignInSwitch here={here} />}
          <h1
            className={cn(
              "text-balance text-[2rem] font-bold leading-[1.1] tracking-[-0.035em] sm:text-[2.5rem]",
              here && "mt-8",
            )}
          >
            {title}
          </h1>
          {/* A form that has done its job (data-sent) has its own words. */}
          {lede && (
            <p className="mt-3 text-pretty text-lg leading-relaxed text-muted-foreground group-has-data-sent/door:hidden">
              {lede}
            </p>
          )}
          <div className="mt-7">{children}</div>
        </div>
        {aside && <aside className="hidden min-w-0 lg:block">{aside}</aside>}
      </main>
    </div>
  );
}

/** Which one are you? The first thing on both sign-in pages, always in this order. */
function SignInSwitch({ here }: { here: "client" | "team" }) {
  return (
    <nav
      aria-label="Who is signing in?"
      className="grid grid-cols-2 gap-1 rounded-full border border-border bg-muted/70 p-1"
    >
      <SwitchLink href="/client/login" current={here === "client"} icon={Home} label="I’m a client" />
      <SwitchLink href="/login" current={here === "team"} icon={BriefcaseBusiness} label="I’m on the team" />
    </nav>
  );
}

function SwitchLink({
  href,
  current,
  icon: Icon,
  label,
}: {
  href: string;
  current: boolean;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  label: string;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-12 items-center justify-center gap-2 rounded-full px-2 text-[15px] font-semibold transition-colors",
        current
          ? "bg-card text-foreground shadow-sm ring-1 ring-black/5 dark:ring-white/10"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="hidden h-[18px] w-[18px] shrink-0 min-[360px]:block" aria-hidden />
      <span className="whitespace-nowrap">{label}</span>
    </Link>
  );
}

const panel =
  "relative overflow-hidden rounded-[2rem] border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-violet-50 dark:border-white/10 dark:from-indigo-950/40 dark:via-background dark:to-violet-950/30";

/** What a client finds inside, drawn rather than photographed. A made-up company and client. */
export function ClientPreview() {
  return (
    <div aria-hidden className={cn(panel, "select-none px-8 py-12 xl:px-14")}>
      <div className="mx-auto max-w-sm rounded-[1.75rem] border border-black/5 bg-white p-5 text-zinc-900 shadow-[0_30px_60px_-25px_rgba(49,46,129,0.35)]">
        <p className="text-sm font-semibold text-zinc-500">Maple Street Cleaning</p>
        <p className="mt-3 text-2xl font-bold tracking-tight">Hi Dana</p>

        <div className="mt-4 rounded-2xl bg-zinc-900 p-4 text-white">
          <p className="text-xs font-medium text-zinc-400">Your next clean</p>
          <p className="mt-1 text-xl font-semibold tracking-tight">Thursday, 9:00 AM</p>
          <p className="mt-2.5 flex items-center gap-2 text-sm text-zinc-300">
            <CalendarDays className="h-4 w-4 shrink-0" /> About 3 hours, with Anna and Bea
          </p>
          <p className="mt-1.5 flex items-center gap-2 text-sm text-zinc-300">
            <MapPin className="h-4 w-4 shrink-0" /> 18 Birch Lane
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 text-center text-sm font-semibold">
            <span className="rounded-full bg-white px-3 py-2 text-zinc-900">Leave a note</span>
            <span className="rounded-full border border-white/25 px-3 py-2">Skip this one</span>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between rounded-2xl border border-zinc-200 p-4">
          <div>
            <p className="text-lg font-semibold tabular-nums">$140.00</p>
            <p className="text-sm text-zinc-500">November 20</p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-sm font-semibold text-emerald-700">
            <Check className="h-4 w-4" /> Paid
          </span>
        </div>
      </div>
    </div>
  );
}

/** The office's own screen: the seeded demo company from the homepage, never production. */
export function TeamPreview() {
  return (
    <div aria-hidden className={cn(panel, "select-none pb-0 pl-10 pt-12")}>
      <div className="overflow-hidden rounded-tl-2xl border-l border-t border-black/10 bg-white shadow-[0_30px_60px_-25px_rgba(49,46,129,0.35)]">
        <div className="flex items-center gap-1.5 border-b border-zinc-200 bg-zinc-50 px-3.5 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300" />
        </div>
        <div className="h-[420px] overflow-hidden">
          <Image src={schedulingShot} alt="" sizes="900px" className="h-full w-auto max-w-none object-cover object-left-top" />
        </div>
      </div>
    </div>
  );
}
