"use client";

import { useRef, useState } from "react";
import { Check, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveBrandingAction } from "@/app/app/settings/branding/actions";
import type { GuideResult } from "./guide-actions";

/**
 * The guide's branding step: logo, brand colour, and a live look at an
 * invoice wearing both. Brian, 2026-12-03: branding is "integral", and it
 * had only been a card on the overview. It sits second, straight after the
 * company basics, so everything the owner makes next already looks like
 * theirs.
 *
 * Saves through saveBrandingAction, the action behind Settings → Branding
 * (same file checks, same storage path, same audit entry).
 */

const PRESET_COLORS = [
  { hex: "4f46e5", label: "Indigo" },
  { hex: "0891b2", label: "Cyan" },
  { hex: "059669", label: "Emerald" },
  { hex: "d97706", label: "Amber" },
  { hex: "dc2626", label: "Red" },
  { hex: "7c3aed", label: "Violet" },
  { hex: "0f172a", label: "Slate" },
  { hex: "1d4ed8", label: "Blue" },
];

const FALLBACK = "6366f1";

export function BrandFields({
  orgName,
  currentLogoUrl,
  currentBrandColor,
  currency,
  children,
}: {
  orgName: string;
  currentLogoUrl: string | null;
  currentBrandColor: string | null;
  currency: string;
  /** The step's footer, given a function that saves what's on screen. */
  children: (api: { dirty: boolean; save: () => Promise<GuideResult> }) => React.ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(currentLogoUrl);
  const [remove, setRemove] = useState(false);
  const [color, setColor] = useState(currentBrandColor ?? "");

  const validColor = /^[0-9a-fA-F]{6}$/.test(color);
  const shown = validColor ? color : FALLBACK;
  const dirty = file !== null || remove || color !== (currentBrandColor ?? "");

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setRemove(false);
    const reader = new FileReader();
    reader.onload = () => setPreviewUrl(reader.result as string);
    reader.readAsDataURL(f);
  }

  function clearLogo() {
    setFile(null);
    setPreviewUrl(null);
    setRemove(currentLogoUrl !== null);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function save(): Promise<GuideResult> {
    const fd = new FormData();
    fd.set("brand_color", color);
    fd.set("remove_logo", remove ? "1" : "0");
    if (file) fd.set("logo", file);
    const res = await saveBrandingAction({}, fd);
    const err = res.errors?._form ?? res.errors?.logo ?? res.errors?.brand_color;
    return err ? { ok: false, error: err } : { ok: true };
  }

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-5">
          <div>
            <Label>Logo</Label>
            <div className="mt-1.5 flex items-center gap-3">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt={`${orgName} logo`} className="h-full w-full object-contain p-1" />
                ) : (
                  <span className="text-2xl font-bold text-muted-foreground/30">
                    {orgName.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  {previewUrl ? "Replace" : "Upload logo"}
                </Button>
                {previewUrl && (
                  <Button type="button" variant="ghost" size="sm" onClick={clearLogo} className="text-muted-foreground">
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </Button>
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={pick}
                aria-label="Logo file"
              />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              PNG, JPEG or WebP, up to 2 MB. No logo yet? Skip it; your company&rsquo;s initial stands in.
            </p>
          </div>

          <div>
            <Label htmlFor="g-b-color">Brand colour</Label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  aria-label={c.label}
                  aria-pressed={color.toLowerCase() === c.hex}
                  onClick={() => setColor(c.hex)}
                  className="flex h-8 w-8 items-center justify-center rounded-full transition-shadow"
                  style={{
                    backgroundColor: `#${c.hex}`,
                    boxShadow:
                      color.toLowerCase() === c.hex ? `0 0 0 2px white, 0 0 0 4px #${c.hex}` : "none",
                  }}
                >
                  {color.toLowerCase() === c.hex && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                </button>
              ))}
            </div>
            <div className="relative mt-2 max-w-[11rem]">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">#</span>
              <Input
                id="g-b-color"
                value={color}
                maxLength={6}
                onChange={(e) => setColor(e.target.value.replace(/[^0-9a-fA-F]/g, ""))}
                placeholder="or a hex code"
                className="pl-7 font-mono uppercase placeholder:normal-case placeholder:font-sans"
              />
            </div>
          </div>
        </div>

        {/* What a client will see. */}
        <div>
          <Label>How clients will see you</Label>
          <div className="mt-1.5 overflow-hidden rounded-xl border border-border bg-white text-zinc-900 shadow-sm">
            <div className="h-1.5" style={{ backgroundColor: `#${shown}` }} />
            <div className="p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-white">
                  {previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewUrl} alt="" className="h-full w-full object-contain p-0.5" />
                  ) : (
                    <span className="text-lg font-bold" style={{ color: `#${shown}` }}>
                      {orgName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{orgName}</p>
                  <p className="text-xs text-zinc-500">Invoice INV-0001</p>
                </div>
              </div>
              <div className="mt-4 flex items-baseline justify-between border-t border-zinc-100 pt-3 text-xs">
                <span className="text-zinc-500">Standard clean</span>
                <span className="font-medium">160.00 {currency}</span>
              </div>
              <div
                className="mt-4 rounded-md px-4 py-2 text-center text-xs font-semibold text-white"
                style={{ backgroundColor: `#${shown}` }}
              >
                Pay now
              </div>
            </div>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            A sample. Your logo and colour go on invoices, estimates, booking emails and the client portal.
          </p>
        </div>
      </div>
      {children({ dirty, save })}
    </>
  );
}
