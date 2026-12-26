---
"a2a-claude": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system prompt and skills into a local plugin (`workspace:<name>`). Before, `memory` had no effect unless `claude.settingSources` included `"project"`, and it overwrote the project's `CLAUDE.md`. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. A copy of the instructions that an earlier version wrote to `CLAUDE.md` is no longer updated: delete it if you did not write it yourself.
