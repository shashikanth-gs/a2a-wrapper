/** Text from an agent that a person will read before deciding something. */

/**
 * Control characters (but not newline or tab), bidirectional controls, zero-width characters and line/paragraph
 * separators. Any of them can make a command or a path look like a different one.
 */
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

/** `text` with every character that would not show up as itself written out, for example `<U+202E>`. */
export function visible(text: string): string {
  return text.replace(HIDDEN, (character) => `<U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}>`);
}

/** `text` cut to `max` characters, saying so when something was left out. */
export function capped(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n... [truncated, ${text.length} characters in total]`;
}

const SENSITIVE_KEYS = new Set([
  "token", "access_token", "authorization", "api_key", "apikey",
  "password", "secret", "credential", "private_key", "client_secret",
]);
const MAX_EVENT_TEXT = 10_000;

/** `name=value` assignments of anything that is called like a credential, with the value removed. */
export function redactText(text: string): string {
  // A lookbehind instead of a word boundary, so that DB_PASSWORD and API_KEY match too.
  return text.replace(
    /(?<![A-Za-z0-9])(api_?key|access_?token|private_?key|client_?secret|token|key|password|secret|credential|authorization)s?\s*[:=]\s*(?:Bearer\s+|Basic\s+)?[^\s"']+/gi,
    "$1=<redacted>",
  );
}

/** A value from a tool call as it may go into an event: credentials removed, long text cut. */
export function redactValue(value: unknown): unknown {
  if (typeof value === "string") return capped(redactText(value), MAX_EVENT_TEXT);
  if (Array.isArray(value)) return value.map(redactValue);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    [key, SENSITIVE_KEYS.has(key.toLowerCase()) ? "<redacted>" : redactValue(entry)],
  ));
}
