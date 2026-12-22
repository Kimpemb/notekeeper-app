// Pure email text. Names and titles are user input, so they are cleaned and HTML-escaped.
const clean = (s: string, max: number) =>
  s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function shareEmail(actorName: string, noteTitle: string, kind = "shared") {
  const actor = clean(actorName, 60) || "Someone";
  const title = clean(noteTitle, 120) || "Untitled";
  const how = "Open Idemora and look under Shared with me.";
  if (kind === "updated") {
    return {
      subject: `${actor} updated a note shared with you on Idemora`,
      text: `${actor} updated "${title}", which is shared with you.\n\n${how}`,
      html: `<p><strong>${escapeHtml(actor)}</strong> updated <strong>${escapeHtml(title)}</strong>, which is shared with you.</p><p>${how}</p>`,
    };
  }
  return {
    subject: `${actor} shared a note with you on Idemora`,
    text: `${actor} shared "${title}" with you.\n\n${how}`,
    html: `<p><strong>${escapeHtml(actor)}</strong> shared <strong>${escapeHtml(title)}</strong> with you.</p><p>${how}</p>`,
  };
}
