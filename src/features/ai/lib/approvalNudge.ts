// src/features/ai/lib/approvalNudge.ts
//
// When the assistant proposed something in plain text ("Ready to create it once you approve!")
// and the user answers with a short "create it" / "yes", the model has sometimes searched
// again and asked again instead of acting. This adds a short, conditional reminder to that
// one message. It is only sent to the model; the chat shows the user's own words.

const APPROVAL_WORDS =
  /\b(yes|yeah|yep|yup|ok|okay|sure|go ahead|go on|do it|just do it|create it|make it|add it|place it|put it|proceed|approve[d]?|confirm|please do|apply it)\b/i;

const PROPOSAL_HINTS =
  /(approve|approval|ready to|shall i|should i|want me to|would you like|if you (want|like|approve|confirm)|let me know|i can (create|add|place|put|set|move)|i'll (create|add|place|put|set|move))|\?\s*$/i;

export const APPROVAL_NUDGE =
  "[Note to assistant: if this message approves the proposal in your previous reply, carry it out now " +
  "by calling the write tool you need. Do not search again for things you already found and do not ask " +
  "for approval again. If a confirmation card for it is already showing, just tell the user to click Apply.]";

/** A short message that reads like "yes" / "go ahead" / "create it". */
export function looksLikeApproval(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) return false;
  return APPROVAL_WORDS.test(text);
}

/** Did the assistant's last reply end on a proposal or a question? */
export function awaitsApproval(lastAssistantText: string | undefined | null): boolean {
  if (!lastAssistantText) return false;
  const tail = lastAssistantText.trim().slice(-400);
  return PROPOSAL_HINTS.test(tail);
}

/** The text to send to the model for this user message. */
export function withApprovalNudge(query: string, lastAssistantText: string | undefined | null): string {
  return looksLikeApproval(query) && awaitsApproval(lastAssistantText)
    ? `${query}\n\n${APPROVAL_NUDGE}`
    : query;
}
