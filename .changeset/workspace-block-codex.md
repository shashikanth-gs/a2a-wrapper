---
"a2a-codex": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go to Codex as developer instructions and skills into `.agents/skills`, which several agents can share. The project's `AGENTS.md` is no longer overwritten, except by `memory` instructions that are too long for the command line. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. Agents that share a workspace each have their own instructions and skills, also different skills with the same name (#180). For each turn, the skills of other agents in the workspace are switched off (`skills.config`).
