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
