/**
 * Where Antigravity keeps conversations, and what a conversation id looks like.
 *
 * An SDK conversation is a SQLite file in the agent's `save_dir` (`<save_dir>/<conversation id>.db`, observed with
 * google-antigravity 0.1.24; the layout is not documented). With no `antigravity.saveDir` the SDK uses a temporary directory per
 * session, so the conversation does not outlive the Python process.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The shape of a conversation id. The SDK rejects a `conversation_id` that is shorter than 32 characters or has anything but
 * letters, digits and `-` (its own ids are 32 hex digits). A ref that does not have this shape is not one this wrapper
 * bound, and is never handed to the SDK.
 */
const CONVERSATION_ID = /^[A-Za-z0-9-]{32,}$/;

export function isConversationId(value: string): boolean {
  return CONVERSATION_ID.test(value);
}

/**
 * Does the conversation file exist in the configured save directory? `true` when it does, `undefined` when that cannot
 * be told: a missing file does not prove the SDK lost the conversation (the file layout is the SDK's, not ours).
 */
export function conversationFileExists(saveDir: string, conversationId: string): true | undefined {
  if (!isConversationId(conversationId)) return undefined;
  return existsSync(join(saveDir, `${conversationId}.db`)) ? true : undefined;
}
