import type { ContentBlock } from "@agentclientprotocol/sdk";
import type { CoreRequest } from "@a2a-wrapper/core";

/** The operator's instructions in front of a prompt, for an agent that does not take a system prompt. */
export function withInstructions(instructions: string, prompt: ContentBlock[]): ContentBlock[] {
  // A block of its own, with its own line breaks: some agents join the blocks of a prompt with nothing in between.
  const text = `Instructions from the operator of this agent. They apply to the whole conversation.\n\n<instructions>\n${instructions.trim()}\n</instructions>\n\nThe message of the user:\n\n`;
  return [{ type: "text", text }, ...prompt];
}

/** The ACP prompt for a request, or why there is none. Text and `resource_link` are what every ACP agent must accept. */
export function promptFrom(input: CoreRequest["input"]): { prompt: ContentBlock[] } | { refused: string } {
  const prompt: ContentBlock[] = [];
  for (const part of input) {
    if (part.kind === "text") {
      prompt.push({ type: "text", text: part.text });
    } else if (part.kind === "file" && part.bytes === undefined && /^https?:\/\//i.test(part.uri)) {
      prompt.push({
        type: "resource_link",
        uri: part.uri,
        name: part.name ?? part.uri,
        ...(part.mediaType ? { mimeType: part.mediaType } : {}),
      });
    } else if (part.kind === "file") {
      return { refused: "ACP accepts a file only as an http or https link." };
    } else {
      return { refused: `ACP does not support the ${part.kind} input part.` };
    }
  }
  return prompt.length ? { prompt } : { refused: "An ACP prompt requires a text part or a link." };
}
