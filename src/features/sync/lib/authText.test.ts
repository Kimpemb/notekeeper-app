// src/features/sync/lib/authText.test.ts
import { describe, expect, it } from "vitest";
import {
  authErrorCode,
  authErrorText,
  checkCode,
  checkEmail,
  checkPassword,
  normalizeCode,
  normalizeEmail,
  secondsLeft,
} from "@/features/sync/lib/authText";

describe("email", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Jay@Example.COM ")).toBe("jay@example.com");
  });
  it("accepts a normal address", () => {
    expect(checkEmail("jay@example.com").ok).toBe(true);
  });
  it("asks for an address when empty", () => {
    expect(checkEmail("   ")).toEqual({ ok: false, text: "Enter your email address." });
  });
  it("rejects a malformed address", () => {
    expect(checkEmail("jay@example").ok).toBe(false);
    expect(checkEmail("jay example@x.com").ok).toBe(false);
  });
});

describe("password", () => {
  it("needs 8 characters", () => {
    expect(checkPassword("short").ok).toBe(false);
    expect(checkPassword("longenough").ok).toBe(true);
  });
  it("refuses more than 72 bytes", () => {
    expect(checkPassword("a".repeat(73)).ok).toBe(false);
    expect(checkPassword("a".repeat(72)).ok).toBe(true);
  });
  it("counts bytes, not characters", () => {
    expect(checkPassword("é".repeat(37)).ok).toBe(false);
  });
  it("refuses a password equal to the email", () => {
    expect(checkPassword("Jay@Example.com", "jay@example.com").ok).toBe(false);
  });
});

describe("code", () => {
  it("keeps only digits", () => {
    expect(normalizeCode("123 456")).toBe("123456");
    expect(normalizeCode("12-34-56")).toBe("123456");
  });
  it("accepts 6 to 10 digits", () => {
    expect(checkCode("123456").ok).toBe(true);
    expect(checkCode("12345678").ok).toBe(true);
    expect(checkCode("12345").ok).toBe(false);
    expect(checkCode("12345678901").ok).toBe(false);
    expect(checkCode("abc").ok).toBe(false);
  });
});

describe("secondsLeft", () => {
  it("rounds up and never goes negative", () => {
    expect(secondsLeft(10_000, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 4_000)).toBe(6);
    expect(secondsLeft(10_000, 10_000)).toBe(0);
    expect(secondsLeft(10_000, 20_000)).toBe(0);
  });
});

describe("authErrorText", () => {
  it("wrong sign-in", () => {
    expect(authErrorText({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(
      "The email or password is incorrect."
    );
    expect(authErrorText({ message: "Invalid login credentials" })).toBe("The email or password is incorrect.");
  });
  it("unconfirmed email", () => {
    expect(authErrorText({ code: "email_not_confirmed" })).toMatch(/Confirm your email/);
  });
  it("existing account", () => {
    expect(authErrorText({ code: "user_already_exists" })).toMatch(/already an account/);
  });
  it("weak password", () => {
    expect(authErrorText({ code: "weak_password" })).toMatch(/too easy to guess/);
  });
  it("wrong or expired code", () => {
    expect(authErrorText({ code: "otp_expired" })).toMatch(/wrong or has expired/);
    expect(authErrorText({ message: "Token has expired or is invalid" })).toMatch(/wrong or has expired/);
  });
  it("rate limits win over the server wording", () => {
    expect(authErrorText({ code: "over_email_send_rate_limit", message: "email rate limit exceeded" })).toMatch(
      /Too many attempts/
    );
    expect(authErrorText({ status: 429, message: "For security purposes, you can only request this after 49 seconds." })).toMatch(
      /Too many attempts/
    );
  });
  it("network failure uses the shared wording", () => {
    expect(authErrorText(new Error("Failed to fetch"))).toMatch(/No internet connection/);
  });
  it("unknown failure is generic and hides the raw text", () => {
    const t = authErrorText({ message: "pq: relation \"x\" does not exist" });
    expect(t).toBe("Something went wrong. Try again.");
  });
  it("reads the code", () => {
    expect(authErrorCode({ code: "email_not_confirmed" })).toBe("email_not_confirmed");
    expect(authErrorCode(null)).toBe("");
    expect(authErrorCode({ code: 5 })).toBe("");
  });
});
