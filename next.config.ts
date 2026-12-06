import path from "node:path";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";
import { assertPreviewIsNotProduction } from "./src/lib/production-guard";

// A preview on the live database would be a click away from real clients.
assertPreviewIsNotProduction(process.env);

/**
 * Security headers + CSP for Sollos 3.
 *
 * The CSP intentionally allows:
 *   - 'self' for everything by default
 *   - https://*.supabase.co for the Supabase REST + Auth + Storage APIs
 *   - wss://*.supabase.co for the Supabase Realtime channels (chat)
 *   - https://*.ingest.sentry.io for the Sentry transport (Phase 10)
 *   - https://api.stripe.com for future Stripe calls (scaffolded in Phase 10)
 *
 * 'unsafe-inline' is allowed for `style-src` because Tailwind + shadcn/ui
 * inject component-level style attributes. We do NOT allow it for `script-src`.
 *
 * `frame-ancestors 'none'` blocks clickjacking. `Strict-Transport-Security`
 * is enabled in production only — local dev runs over plain HTTP.
 */

const SUPABASE_HOST = (() => {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) return null;
    return new URL(url).host;
  } catch {
    return null;
  }
})();

const supabaseHttp = SUPABASE_HOST ? `https://${SUPABASE_HOST}` : "https://*.supabase.co";
const supabaseWs = SUPABASE_HOST ? `wss://${SUPABASE_HOST}` : "wss://*.supabase.co";

const csp = [
  `default-src 'self'`,
  `base-uri 'self'`,
  `form-action 'self'`,
  `frame-ancestors 'none'`,
  `object-src 'none'`,
  // Next.js needs unsafe-eval in dev for HMR; production uses 'self' only.
  //
  // challenges.cloudflare.com is Turnstile (signup's bot check): its script
  // AND its iframe. It was missing from 2026-09-13 to 09-14, which blocked
  // the widget, which kept the signup button disabled — nobody could sign
  // up. A CSP that grows a third party has to grow here in the same commit.
  //
  // googletagmanager.com / google-analytics.com is GA4, rendered on the
  // public marketing pages only (src/components/public-analytics.tsx).
  process.env.NODE_ENV === "production"
    ? `script-src 'self' 'unsafe-inline' https://js.stripe.com https://challenges.cloudflare.com https://www.googletagmanager.com`
    : `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com https://challenges.cloudflare.com https://www.googletagmanager.com`,
  `style-src 'self' 'unsafe-inline'`,
  `img-src 'self' data: blob: ${supabaseHttp} https://www.google-analytics.com https://www.googletagmanager.com`,
  // Home videos on a client (client-media) play straight from storage.
  // Without this, media-src falls back to default-src 'self' and every
  // <video> from Supabase is blocked.
  `media-src 'self' blob: ${supabaseHttp}`,
  `font-src 'self' data:`,
  `connect-src 'self' ${supabaseHttp} ${supabaseWs} https://api.stripe.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io https://fcm.googleapis.com https://updates.push.services.mozilla.com https://nominatim.openstreetmap.org https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com`,
  `frame-src https://js.stripe.com https://hooks.stripe.com https://challenges.cloudflare.com`,
  `worker-src 'self' blob:`,
  `manifest-src 'self'`,
  `upgrade-insecure-requests`,
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self), interest-cohort=()",
  },
  ...(process.env.NODE_ENV === "production"
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),
];

/**
 * Crawlers that get the page's <title>, description and canonical in <head>
 * instead of streamed in later (Next 16 streams metadata to everyone else).
 *
 * This is Next's own default list (node_modules/next/dist/shared/lib/router/
 * utils/html-bots.js) plus the AI search crawlers it leaves out. Measured on
 * 2026-11-21: GPTBot and PerplexityBot got a blog post with no title or
 * canonical in the head at all, so ChatGPT search and Perplexity saw a page
 * without its metadata. Setting this replaces the default rather than adding
 * to it, so keep the first line in step with Next's list on upgrades.
 */
const HTML_LIMITED_BOTS = new RegExp(
  [
    "[\\w-]+-Google|Google-[\\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight",
    "Googlebot|GPTBot|OAI-SearchBot|ChatGPT-User|PerplexityBot|Perplexity-User|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|CCBot|Amazonbot|cohere-ai|meta-externalagent|DuckAssistBot|MistralAI-User",
  ].join("|"),
  "i",
);

const nextConfig: NextConfig = {
  htmlLimitedBots: HTML_LIMITED_BOTS,
  // Bake this build's identity into the client bundle. The update beacon
  // compares it against /api/version (which reports the RUNNING deploy) —
  // a stale tab's Save buttons carry dead server-action IDs that Next
  // "recovers" from with a silent quick reload that discards the change.
  env: {
    NEXT_PUBLIC_BUILD_SHA:
      process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? "dev",
  },
  // Pin Turbopack to this project root so a stray lockfile in the user's
  // home directory doesn't confuse the build.
  turbopack: {
    root: path.join(__dirname),
  },
  // Don't bundle puppeteer-core / @sparticuz/chromium with the server
  // function code — the Chromium binary path resolution must happen at
  // runtime against node_modules, not against a webpack-relocated dist
  // directory. Without this the PDF endpoint fails on Vercel with
  // "Could not find Chromium" or similar binary-resolution errors.
  serverExternalPackages: ["puppeteer-core", "@sparticuz/chromium"],
  experimental: {
    // Raise server action body limit for image/PDF uploads via forms.
    // Default is 1 MB. Client documents advertise 20 MB (bucket limit
    // matches); 25mb leaves headroom for multipart overhead. Feed images
    // + estimate PDFs remain capped at 10 MB by their own actions.
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
  // What a cleaning client types, or is told over the phone. All of them
  // are the client sign-in; /clients is the one we say. Temporary, so none
  // of these names is spent for good in anyone's browser.
  async redirects() {
    return ["clients", "my", "my-cleans", "mycleans", "portal", "client-portal", "client-login", "customer", "customers"].map(
      (name) => ({ source: `/${name}`, destination: "/client/login", permanent: false }),
    );
  },
  async headers() {
    return [
      {
        // Apply to every route — full lockdown by default.
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // Marketing front page only: allow velluma.co to embed it in an
        // iframe. This overrides the two blocking headers set above.
        //
        // CSP frame-ancestors is the modern mechanism; X-Frame-Options is
        // the legacy fallback. Modern browsers use CSP and ignore
        // X-Frame-Options when CSP is present, so setting SAMEORIGIN here
        // is safe — it only affects browsers too old to understand CSP
        // (essentially none in 2026). The app routes (/app/*, /field/*)
        // keep their DENY setting from the catch-all above.
        source: "/",
        headers: [
          {
            key: "Content-Security-Policy",
            value: csp.replace(
              "frame-ancestors 'none'",
              "frame-ancestors 'self' https://velluma.co",
            ),
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        // A company's booking page, and the steps after it, may sit inside
        // the company's own website (public/embed/book.js). We can't know
        // every company's domain, so any site may frame these pages, as with
        // Acuity or Calendly. Nothing behind a sign-in lives under /book: a
        // draft is "not found" there (sign-in cookies aren't sent into
        // another site's frame), and the visit and portal pages keep DENY.
        // X-Frame-Options can't say "anyone"; browsers that read the CSP
        // ignore it, as for the front page above.
        source: "/book/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: csp.replace("frame-ancestors 'none'", "frame-ancestors *"),
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

// Only apply Sentry's build wrapper when a DSN is set. Without it, the
// wrapper becomes a no-op pass-through, so shipping this line is safe.
const sentryEnabled = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: true,
      widenClientFileUpload: true,
      disableLogger: true,
      automaticVercelMonitors: false,
    })
  : nextConfig;
