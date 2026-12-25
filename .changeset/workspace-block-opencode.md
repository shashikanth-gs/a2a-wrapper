---
"a2a-opencode": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go to each OpenCode session and skills into `.agents/skills`, which several agents can share. Before, the instructions of `memory` went to `.opencode/instructions.md`, which OpenCode does not read. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. Agents that share a workspace each have their own instructions and skills, also different skills with the same name (#180). Its sessions leave out the skills of other agents in the workspace (`skill` rules; a 1.x server still lists them, but does not let the model use them).
