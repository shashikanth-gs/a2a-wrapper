---
"@a2a-wrapper/core": minor
---

New `workspace` config block with the same shape for every wrapper: `directory`, `instructions` (a file or text) and `skills` (local folders, or Git repositories by commit, tag, branch or default branch). It can also be the path of a JSON file, so that several agents share one block. Core exports what a wrapper needs for it: `applyWorkspaceBlock`, `prepareWorkspace`, `placeSkills`, `assembleSkills`, `findProjectSkills`, `besideConfigured`, `readProjectInstructions`, `joinInstructions`, `confirmSkills`, `fetchSkills` and `agentId`. `memory` is deprecated. With `A2A_UNTRUSTED_SKILLS=1`, no skill can approve tools or run hooks, for programs that start agents from configs of other people.
