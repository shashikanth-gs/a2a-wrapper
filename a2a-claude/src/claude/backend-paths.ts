/**
 * Backend Paths — Claude Memory Materialization Targets
 *
 * Claude reads project instructions from CLAUDE.md and skills from
 * .claude/skills within the workspace. The wrapper itself no longer copies
 * anything there (see workspace.ts); this stays for programs that import it.
 */

import type { BackendPaths } from "@a2a-wrapper/core";

export const CLAUDE_BACKEND_PATHS: BackendPaths = {
  instructionsPath: "CLAUDE.md",
  skillsBaseDir: ".claude/skills",
};
