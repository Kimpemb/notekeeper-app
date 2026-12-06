// src/features/sync/store/useSyncStore.ts
import { create } from "zustand";
import type { Session } from "@supabase/supabase-js";
import { supabase, isSyncConfigured } from "@/features/sync/db/supabaseClient";
import { authErrorCode, authErrorText } from "@/features/sync/lib/authText";

/** `error` is one plain sentence (never raw server text); `code` is Supabase's error code, if any. */
export interface AuthResult {
  error: string | null;
  code?: string;
}

/** What happened to a new account: a code was emailed, the account is already signed in
 *  (the project does not ask for confirmation), or the address already has an account. */
export interface SignUpResult extends AuthResult {
  next?: "verify" | "signed_in" | "exists";
}

const NOT_CONFIGURED: AuthResult = { error: "Sync isn't configured in this build." };

function failure(err: unknown): AuthResult {
  return { error: authErrorText(err), code: authErrorCode(err) || undefined };
}

interface SyncStore {
  session: Session | null;
  sessionLoaded: boolean;
  /** true while a password reset is half done (code accepted, new password not saved yet),
   *  so the Sync screen keeps showing the reset form instead of the signed-in view. */
  recovering: boolean;

  isSignedIn: () => boolean;
  restoreSession: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  verifyEmailCode: (email: string, code: string) => Promise<AuthResult>;
  resendCode: (email: string) => Promise<AuthResult>;
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
}

// Module-level so repeated restoreSession() calls never stack subscriptions.
let authSubscription: { unsubscribe: () => void } | null = null;

export const useSyncStore = create<SyncStore>((set, get) => ({
  session: null,
  sessionLoaded: false,
  recovering: false,

  isSignedIn: () => get().session !== null,

  restoreSession: async () => {
    if (!isSyncConfigured) {
      set({ session: null, sessionLoaded: true });
      return;
    }

    try {
      const { data } = await supabase.auth.getSession();
      set({ session: data.session, sessionLoaded: true });
    } catch (err) {
      console.warn("[sync] Session restore failed:", err);
      set({ session: null, sessionLoaded: true });
    }

    // Keep store in sync with token refreshes / external sign-out.
    authSubscription?.unsubscribe();
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      set({ session });
    });
    authSubscription = data.subscription;
  },

  signIn: async (email, password) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return failure(error);
      set({ session: data.session });
      return { error: null };
    } catch (err) {
      return failure(err);
    }
  },

  signUp: async (email, password) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    try {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) return failure(error);
      if (data.session) {
        // The project does not require confirmation: the account is already signed in.
        set({ session: data.session });
        return { error: null, next: "signed_in" };
      }
      // With confirmation on, an address that already has an account comes back as a user
      // with no identities (and no error), so nothing leaks through the API.
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        return { error: null, next: "exists" };
      }
      return { error: null, next: "verify" };
    } catch (err) {
      return failure(err);
    }
  },

  verifyEmailCode: async (email, code) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "signup" });
      if (error) return failure(error);
      set({ session: data.session });
      return { error: null };
    } catch (err) {
      return failure(err);
    }
  },

  resendCode: async (email) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email });
      return error ? failure(error) : { error: null };
    } catch (err) {
      return failure(err);
    }
  },

  // Always reports success for a well-formed request, whether or not the address has an
  // account, so the screen cannot be used to find out who is registered.
  requestPasswordReset: async (email) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      return error ? failure(error) : { error: null };
    } catch (err) {
      return failure(err);
    }
  },

  resetPassword: async (email, code, newPassword) => {
    if (!isSyncConfigured) return NOT_CONFIGURED;
    // Raised first: accepting the code signs the person in, and the Sync screen must not
    // swap to the signed-in view before the new password is saved.
    set({ recovering: true });
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "recovery" });
      if (error) return failure(error);
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) {
        // The code is used up and cannot be tried again; do not leave a session behind.
        await supabase.auth.signOut();
        set({ session: null });
        return failure(updateError);
      }
      set({ session: data.session });
      return { error: null };
    } catch (err) {
      return failure(err);
    } finally {
      set({ recovering: false });
    }
  },

  signOut: async () => {
    if (isSyncConfigured) await supabase.auth.signOut();
    set({ session: null });
  },
}));
