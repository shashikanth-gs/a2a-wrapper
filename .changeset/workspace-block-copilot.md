---
"a2a-copilot": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system message and skills are given to the session. Before, the skills of `memory` were never loaded, and its instructions were lost with `copilot.systemPromptMode: "replace"`. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. A copy of the instructions that an earlier version wrote to `.github/copilot-instructions.md` is no longer updated: delete it if you did not write it yourself.
