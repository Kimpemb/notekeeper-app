// src/features/sync/components/AuthForm.tsx
//
// Account creation, slice 1. The signed-out screen of Settings > Sync: sign in, create an
// account, confirm the email with a code, and reset a forgotten password with a code. Codes,
// not links, so nothing has to bring the person back to the desktop app from a browser.
// Rendered by SignInPanel while there is no session (or while a password reset is half done).
// The wording and checks are in lib/authText.ts (tested); the calls are in useSyncStore.

import { useEffect, useState } from "react";
import { Cloud, KeyRound, Mail } from "lucide-react";
import { btn } from "@/features/sharing/lib/shareStyles";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import {
  RESEND_COOLDOWN_SECONDS,
  checkCode,
  checkEmail,
  checkPassword,
  normalizeCode,
  normalizeEmail,
  secondsLeft,
} from "@/features/sync/lib/authText";
import {
  AUTH_INPUT,
  AUTH_LINK,
  AuthError,
  AuthHero,
  AuthNote,
  CodeField,
  Field,
  ModeSwitch,
  PasswordField,
} from "@/features/sync/components/AuthFields";

type Screen = "signin" | "signup" | "verify" | "forgot" | "reset";

const PRIMARY = `${btn("primary", "lg")} w-full`;

export function AuthForm() {
  const signIn = useSyncStore((s) => s.signIn);
  const signUp = useSyncStore((s) => s.signUp);
  const verifyEmailCode = useSyncStore((s) => s.verifyEmailCode);
  const resendCode = useSyncStore((s) => s.resendCode);
  const requestPasswordReset = useSyncStore((s) => s.requestPasswordReset);
  const resetPassword = useSyncStore((s) => s.resetPassword);

  const [screen, setScreen] = useState<Screen>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // When the next code may be requested (epoch ms), and a clock that ticks while it matters.
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (screen !== "verify" && screen !== "reset") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  const wait = secondsLeft(resendAt, now);

  function go(next: Screen, message: string | null = null) {
    setScreen(next);
    setError(null);
    setNote(message);
    setCode("");
    setPassword("");
    setConfirm("");
  }

  function startCooldown() {
    const t = Date.now();
    setNow(t);
    setResendAt(t + RESEND_COOLDOWN_SECONDS * 1000);
  }

  function fail(text: string | null) {
    setError(text);
    return text !== null;
  }

  async function submitSignIn(e: React.FormEvent) {
    e.preventDefault();
    const em = checkEmail(email);
    if (!em.ok) return void fail(em.text);
    if (!password) return void fail("Enter your password.");
    setBusy(true);
    setError(null);
    const r = await signIn(normalizeEmail(email), password);
    if (r.code === "email_not_confirmed") {
      // They signed up but never entered the code: send a fresh one and carry on from there.
      const sent = await resendCode(normalizeEmail(email));
      setBusy(false);
      go("verify", sent.error ? null : `Your email isn't confirmed yet. We sent a new code to ${normalizeEmail(email)}.`);
      if (sent.error) setError(sent.error);
      else startCooldown();
      return;
    }
    setBusy(false);
    fail(r.error);
  }

  async function submitSignUp(e: React.FormEvent) {
    e.preventDefault();
    const em = checkEmail(email);
    if (!em.ok) return void fail(em.text);
    const pw = checkPassword(password, email);
    if (!pw.ok) return void fail(pw.text);
    if (password !== confirm) return void fail("The two passwords don't match.");
    setBusy(true);
    setError(null);
    const r = await signUp(normalizeEmail(email), password);
    setBusy(false);
    if (fail(r.error)) return;
    if (r.next === "exists") {
      fail("There's already an account with this email. Sign in, or reset your password.");
    } else if (r.next === "verify") {
      go("verify", `We sent a code to ${normalizeEmail(email)}.`);
      startCooldown();
    }
    // "signed_in": the store now has a session and the Sync screen switches on its own.
  }

  async function submitVerify(e: React.FormEvent) {
    e.preventDefault();
    const c = checkCode(code);
    if (!c.ok) return void fail(c.text);
    setBusy(true);
    setError(null);
    const r = await verifyEmailCode(normalizeEmail(email), normalizeCode(code));
    setBusy(false);
    fail(r.error);
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    const em = checkEmail(email);
    if (!em.ok) return void fail(em.text);
    setBusy(true);
    setError(null);
    const r = await requestPasswordReset(normalizeEmail(email));
    setBusy(false);
    if (fail(r.error)) return;
    go("reset", `If ${normalizeEmail(email)} has an account, we sent a code to it.`);
    startCooldown();
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    const c = checkCode(code);
    if (!c.ok) return void fail(c.text);
    const pw = checkPassword(password, email);
    if (!pw.ok) return void fail(pw.text);
    if (password !== confirm) return void fail("The two passwords don't match.");
    setBusy(true);
    setError(null);
    const r = await resetPassword(normalizeEmail(email), normalizeCode(code), password);
    setBusy(false);
    fail(r.error);
    // On success the store has a session and the Sync screen switches on its own.
  }

  async function resend() {
    if (wait > 0 || busy) return;
    setBusy(true);
    setError(null);
    const r =
      screen === "verify"
        ? await resendCode(normalizeEmail(email))
        : await requestPasswordReset(normalizeEmail(email));
    setBusy(false);
    if (fail(r.error)) return;
    setNote("A new code is on its way.");
    startCooldown();
  }

  const emailField = (
    <Field label="Email">
      <input
        type="email"
        autoComplete="email"
        autoFocus
        disabled={busy}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={AUTH_INPUT}
      />
    </Field>
  );

  const resendLink = (
    <button type="button" onClick={resend} disabled={wait > 0 || busy} className={AUTH_LINK}>
      {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
    </button>
  );

  const shell = "mx-auto flex w-full max-w-sm flex-col gap-5 pb-4 pt-2 text-sm";

  if (screen === "verify") {
    return (
      <form onSubmit={submitVerify} className={shell}>
        <AuthHero
          icon={<Mail size={22} />}
          title="Check your email"
          subtitle="Enter the code we sent to confirm your account."
        />
        {note && <AuthNote text={note} />}
        <CodeField value={code} onChange={setCode} disabled={busy} />
        {error && <AuthError text={error} />}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? "Checking…" : "Confirm"}
        </button>
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => go("signin")} disabled={busy} className={AUTH_LINK}>
            Back to sign in
          </button>
          {resendLink}
        </div>
      </form>
    );
  }

  if (screen === "forgot") {
    return (
      <form onSubmit={submitForgot} className={shell}>
        <AuthHero
          icon={<KeyRound size={22} />}
          title="Reset your password"
          subtitle="Enter your email and we'll send you a code to choose a new password."
        />
        {emailField}
        {error && <AuthError text={error} />}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? "Sending…" : "Send code"}
        </button>
        <button type="button" onClick={() => go("signin")} disabled={busy} className={`${AUTH_LINK} self-center`}>
          Back to sign in
        </button>
      </form>
    );
  }

  if (screen === "reset") {
    return (
      <form onSubmit={submitReset} className={shell}>
        <AuthHero
          icon={<KeyRound size={22} />}
          title="Choose a new password"
          subtitle="Enter the code from the email, then your new password."
        />
        {note && <AuthNote text={note} />}
        <CodeField value={code} onChange={setCode} disabled={busy} />
        <PasswordField
          label="New password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          disabled={busy}
          hint="At least 8 characters."
        />
        <PasswordField
          label="Confirm new password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          disabled={busy}
        />
        {error && <AuthError text={error} />}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? "Saving…" : "Save password and sign in"}
        </button>
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => go("signin")} disabled={busy} className={AUTH_LINK}>
            Back to sign in
          </button>
          {resendLink}
        </div>
      </form>
    );
  }

  const signingUp = screen === "signup";
  return (
    <form onSubmit={signingUp ? submitSignUp : submitSignIn} className={shell}>
      <AuthHero
        icon={<Cloud size={22} />}
        title={signingUp ? "Create your account" : "Welcome back"}
        subtitle={
          signingUp
            ? "Sync your notes across devices and share them with others."
            : "Sign in to sync your notes with your online vault."
        }
      />
      <ModeSwitch
        value={screen === "signup" ? "signup" : "signin"}
        options={[
          { value: "signin", label: "Sign in" },
          { value: "signup", label: "Create account" },
        ]}
        onChange={(v) => go(v)}
        disabled={busy}
      />
      {emailField}
      <PasswordField
        label="Password"
        value={password}
        onChange={setPassword}
        autoComplete={signingUp ? "new-password" : "current-password"}
        disabled={busy}
        hint={signingUp ? "At least 8 characters." : undefined}
      />
      {signingUp && (
        <PasswordField
          label="Confirm password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          disabled={busy}
        />
      )}
      {error && <AuthError text={error} />}
      <button type="submit" disabled={busy} className={PRIMARY}>
        {signingUp ? (busy ? "Creating account…" : "Create account") : busy ? "Signing in…" : "Sign in"}
      </button>
      {!signingUp && (
        <button type="button" onClick={() => go("forgot")} disabled={busy} className={`${AUTH_LINK} self-center`}>
          Forgot password?
        </button>
      )}
      <p className="text-center text-xs leading-relaxed text-idemora-text-muted">
        Idemora works fully without an account. Your notes stay on this device until you choose to sync.
      </p>
    </form>
  );
}
