---
"a2a-antigravity": minor
---

New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system instructions, together with the project's `AGENTS.md` and `GEMINI.md`, and skills into the SDK's `skills_paths`. Before, `memory` wrote files the SDK does not look for. The project's files are never overwritten. A configured skill that is missing stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name.
