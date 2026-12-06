// src/features/sync/lib/authText.ts
//
// Account creation, slice 1. PURE helpers for the sign-in / create-account / code / reset
// screens: input checks, the one-line wording for every failure, and the resend countdown.
// No React, no Supabase import, so it runs in the node test environment.

import { classifyError } from "@/features/sync/lib/classifyError";

export const PASSWORD_MIN = 8;
/** Supabase (bcrypt) ignores anything past 72 bytes, so refuse longer ones instead of cutting silently. */
export const PASSWORD_MAX = 72;
export const RESEND_COOLDOWN_SECONDS = 60;

export type Check = { ok: true } | { ok: false; text: string };

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function checkEmail(raw: string): Check {
  const email = normalizeEmail(raw);
  if (!email) return { ok: false, text: "Enter your email address." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, text: "That email address doesn't look right." };
  }
  return { ok: true };
}

export function checkPassword(password: string, email = ""): Check {
  if (password.length < PASSWORD_MIN) {
    return { ok: false, text: `Use at least ${PASSWORD_MIN} characters for your password.` };
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX) {
    return { ok: false, text: `Use ${PASSWORD_MAX} characters or fewer for your password.` };
  }
  const e = normalizeEmail(email);
  if (e && password.trim().toLowerCase() === e) {
    return { ok: false, text: "Your password can't be the same as your email." };
  }
  return { ok: true };
}

/** Keep only the digits (people paste "123 456" or "123-456"). */
export function normalizeCode(raw: string): string {
  return raw.replace(/\D/g, "");
}

/** The email code is numeric. Supabase's length is a setting (6 by default), so accept 6 to 10. */
export function checkCode(raw: string): Check {
  const code = normalizeCode(raw);
  if (code.length < 6 || code.length > 10) {
    return { ok: false, text: "Enter the code from the email." };
  }
  return { ok: true };
}

/** Whole seconds until `until` (epoch ms), never negative. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

interface ErrorLike {
  message?: unknown;
  code?: unknown;
  status?: unknown;
}

/** The auth error code (Supabase's `code` field), or "". */
export function authErrorCode(err: unknown): string {
  const code = (err as ErrorLike | null)?.code;
  return typeof code === "string" ? code : "";
}

/** One plain sentence for a failed auth call. Never shows the raw server text. */
export function authErrorText(err: unknown): string {
  const e = (err ?? {}) as ErrorLike;
  const code = typeof e.code === "string" ? e.code : "";
  const msg = typeof e.message === "string" ? e.message : "";

  if (code === "invalid_credentials" || /invalid login credentials/i.test(msg)) {
    return "The email or password is incorrect.";
  }
  if (code === "email_not_confirmed" || /email not confirmed/i.test(msg)) {
    return "Confirm your email first. We'll send you a code.";
  }
  if (code === "user_already_exists" || /user already registered/i.test(msg)) {
    return "There's already an account with this email. Try signing in.";
  }
  if (code === "weak_password" || /password should be|password is too weak|weak password/i.test(msg)) {
    return `That password is too easy to guess. Use at least ${PASSWORD_MIN} characters and avoid common passwords.`;
  }
  if (code === "same_password" || /different from the old password/i.test(msg)) {
    return "Choose a password you haven't used before.";
  }
  if (code === "otp_expired" || /token has expired or is invalid|otp.*expired|invalid.*otp/i.test(msg)) {
    return "That code is wrong or has expired. Request a new one.";
  }
  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    /rate limit|too many requests|security purposes/i.test(msg)
  ) {
    return "Too many attempts. Wait a minute and try again.";
  }
  if (code === "signup_disabled" || /signups? (?:are )?(?:not allowed|disabled)/i.test(msg)) {
    return "New accounts are turned off right now. Try again later.";
  }
  if (code === "email_address_invalid" || code === "validation_failed" || /unable to validate email|invalid format/i.test(msg)) {
    return "That email address doesn't look right.";
  }

  const c = classifyError(err, "other");
  if (c.kind === "offline" || c.kind === "timeout" || c.kind === "server") return c.text;
  return "Something went wrong. Try again.";
}
