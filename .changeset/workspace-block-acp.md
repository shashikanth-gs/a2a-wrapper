---
"a2a-acp": minor
---

New `workspace` block, the same as in the native wrappers: folder, base instructions and skills from local folders or Git repositories. Instructions go to the agent as the ACP `systemPrompt`, or in front of the first message when the agent does not offer it. Skills go into `.agents/skills`, or the folder in the new setting `acp.skillsDirectory`. `--fetch-skills` fetches the skills and exits. The Copilot CLI sample starts again on current versions.
