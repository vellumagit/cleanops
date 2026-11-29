import type { Metadata } from "next";
import Link from "next/link";
import { SignInShell } from "@/components/sign-in-shell";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = {
  title: "Forgot password",
  description: "Reset your Sollos 3 password.",
  // An auth form is nothing to rank; keep it out of the index.
  robots: { index: false, follow: true },
};

export default function ForgotPasswordPage() {
  return (
    <SignInShell
      title="Reset your password"
      lede="Enter the email you signed up with and we’ll send a reset link."
    >
      <ForgotPasswordForm />
      <p className="mt-6 text-center text-base text-muted-foreground">
        Remembered it?{" "}
        <Link href="/login" className="font-semibold text-foreground underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </SignInShell>
  );
}
