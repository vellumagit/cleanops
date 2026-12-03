import { Building2, CalendarPlus, MessageSquare, Palette, Tag, UserPlus, Users } from "lucide-react";

/**
 * The guided steps, in order. In a file of its own, with no "use client",
 * because both the guide (a client component) and the overview (rendered on
 * the server) read it: a value exported from a client file reaches the
 * server as a reference, not as the array.
 */
export const GUIDE_STEPS = [
  { key: "company", label: "Your company", icon: Building2 },
  { key: "brand", label: "Your brand", icon: Palette },
  { key: "services", label: "Your services", icon: Tag },
  { key: "client", label: "First client", icon: Users },
  { key: "job", label: "First job", icon: CalendarPlus },
  { key: "team", label: "Your team", icon: UserPlus },
  { key: "messages", label: "What clients hear", icon: MessageSquare },
] as const;

export type GuideStepKey = (typeof GUIDE_STEPS)[number]["key"];
