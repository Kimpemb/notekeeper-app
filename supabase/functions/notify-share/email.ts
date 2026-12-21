// Pure email text. Names and titles are user input, so they are cleaned and HTML-escaped.
const clean = (s: string, max: number) =>
  s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function shareEmail(actorName: string, noteTitle: string) {
  const actor = clean(actorName, 60) || "Someone";
  const title = clean(noteTitle, 120) || "Untitled";
  const how = "Open Idemora and look under Shared with me.";
  return {
    subject: `${actor} shared a note with you on Idemora`,
    text: `${actor} shared "${title}" with you.\n\n${how}`,
    html: `<p><strong>${escapeHtml(actor)}</strong> shared <strong>${escapeHtml(title)}</strong> with you.</p><p>${how}</p>`,
  };
}
