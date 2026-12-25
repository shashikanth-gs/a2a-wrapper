---
"a2a-copilot": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system message and skills are given to the session. Before, the skills of `memory` were never loaded, and its instructions were lost with `copilot.systemPromptMode: "replace"`. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name.
