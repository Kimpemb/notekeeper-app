// Sends queued "a note was shared with you" emails through Resend.
// Called only by the database (ping_share_notifier), authenticated by a shared secret.
// Secrets: RESEND_API_KEY, NOTIFY_SECRET.
import { createClient } from "npm:@supabase/supabase-js@2";
import { shareEmail } from "./email.ts";

Deno.serve(async (req) => {
  const secret = Deno.env.get("NOTIFY_SECRET");
  if (!secret || req.headers.get("x-notify-secret") !== secret) {
    return new Response("forbidden", { status: 403 });
  }

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data, error } = await db.rpc("claim_share_notifications");
  if (error) return new Response("claim failed", { status: 500 });

  // Resend remembers idempotency keys for 24 hours across the whole account, so the key
  // includes this project's host: local and live both number their rows from 1.
  const host = new URL(Deno.env.get("SUPABASE_URL")!).hostname;

  let sent = 0;
  for (const row of data ?? []) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `share-notification-${host}-${row.id}`,
      },
      body: JSON.stringify({
        from: "Idemora <no-reply@idemora.com>",
        to: [row.email],
        ...shareEmail(row.actor_name, row.note_title, row.kind),
      }),
    });
    if (res.ok) {
      await db.rpc("mark_share_notification_sent", { p_id: row.id });
      sent++;
    } else {
      // no address or key in logs; the row is retried on a later ping
      const reason = await res.json().then((j) => j?.name, () => "unreadable");
      console.error(`resend rejected notification ${row.id}: ${res.status} ${reason}`);
    }
    // Resend allows 10 requests a second
    await new Promise((r) => setTimeout(r, 150));
  }
  return Response.json({ sent });
});
