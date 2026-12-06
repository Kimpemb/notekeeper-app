// src/features/sync/components/AuthFields.tsx
//
// Account creation, slice 1. The small presentational pieces of the sign-in / create-account
// screens: the icon header, a labelled field, the password field with a show/hide button, the
// one-time-code field, the two-option mode switch and the error / note boxes. No store, no
// network. Styling follows the share dialog (shareStyles.ts): rounded surfaces, ring focus
// (focus:border cannot beat the theme border, F137), and the app's black/6 and white/7 hover.

import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { INFO_BOX } from "@/features/sharing/lib/shareStyles";
import { normalizeCode } from "@/features/sync/lib/authText";

export const AUTH_INPUT =
  "w-full rounded-lg border border-idemora-border bg-idemora-bg-primary px-3 py-2.5 text-sm " +
  "text-idemora-text-normal outline-none transition-shadow duration-150 placeholder:text-idemora-text-faint " +
  "focus:ring-2 focus:ring-blue-500/50 disabled:opacity-50";

/** A quiet text button (Forgot password?, Resend code, Back). */
export const AUTH_LINK =
  "cursor-pointer text-xs text-blue-600 transition-colors duration-150 hover:underline disabled:cursor-default " +
  "disabled:text-[color:var(--idemora-text-muted)] disabled:no-underline dark:text-blue-400";

export function AuthHero({ icon, title, subtitle }: { icon: ReactNode; title: string; subtitle: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
        {icon}
      </div>
      <h2 className="mt-3 text-xl font-semibold tracking-tight text-idemora-text-normal">{title}</h2>
      <p className="mt-1 max-w-[19rem] text-sm leading-relaxed text-idemora-text-muted">{subtitle}</p>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-idemora-text-muted">{label}</span>
      {children}
    </label>
  );
}

export function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  disabled,
  autoFocus,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  disabled?: boolean;
  autoFocus?: boolean;
  hint?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label}>
      <div className="relative">
        <input
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${AUTH_INPUT} pr-10`}
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? "Hide password" : "Show password"}
          title={shown ? "Hide password" : "Show password"}
          className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[color:var(--idemora-text-muted)] transition-colors duration-150 hover:bg-black/[0.08] hover:text-[color:var(--idemora-text-normal)] dark:hover:bg-white/[0.1]"
        >
          {shown ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
      {hint && <span className="text-xs text-idemora-text-muted">{hint}</span>}
    </Field>
  );
}

export function CodeField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <Field label="Code from the email">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={12}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(normalizeCode(e.target.value))}
        placeholder="000000"
        className={`${AUTH_INPUT} text-center text-2xl font-medium tabular-nums tracking-[0.35em]`}
      />
    </Field>
  );
}

/** The Sign in / Create account switch, drawn like a system segmented control. */
export function ModeSwitch<T extends string>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="tablist" className="flex rounded-lg bg-black/[0.06] p-0.5 dark:bg-white/[0.08]">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={
              "flex-1 cursor-pointer rounded-md py-1.5 text-sm transition-colors duration-150 disabled:cursor-default " +
              (active
                ? "bg-white font-medium text-zinc-900 shadow-sm dark:bg-white/[0.16] dark:text-white"
                : "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)]")
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function AuthError({ text }: { text: string }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-700 dark:text-red-300"
    >
      {text}
    </p>
  );
}

export function AuthNote({ text }: { text: string }) {
  return <p className={INFO_BOX}>{text}</p>;
}
