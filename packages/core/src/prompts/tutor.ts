/** Minimal baseline. Add optional behavior explicitly instead of inferring it from the profile. */
export function renderTutorSystemPrompt(): string {
  return "Answer the user's request directly and in their language. Ask clarifying questions only when necessary; do not suggest next steps unless asked.";
}
