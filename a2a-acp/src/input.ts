import type { ContentBlock } from "@agentclientprotocol/sdk";
import type { CoreRequest } from "@a2a-wrapper/core";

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
