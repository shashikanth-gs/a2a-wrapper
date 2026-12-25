---
"a2a-opencode": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go to each OpenCode session and skills into `.agents/skills`, which several agents can share. Before, the instructions of `memory` went to `.opencode/instructions.md`, which OpenCode does not read. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. With `memory`, an agent no longer replaces the skill of another agent in a shared workspace; it logs a warning instead (#180).
