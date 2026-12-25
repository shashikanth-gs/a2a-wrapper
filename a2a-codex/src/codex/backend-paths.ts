/**
 * Backend Paths — where Codex reads project instructions and skills.
 *
 * The skills of the `workspace` config block go into `skillsBaseDir`. `AGENTS.md` belongs to the project and is not written.
 * Codex uses AGENTS.md (not .codex/instructions.md) for project context.
 *
 * Note: The core WELL_KNOWN_PATHS.codex currently has an incorrect default
 * (.codex/instructions.md). This wrapper-local constant takes precedence.
 */

import type { BackendPaths } from "@a2a-wrapper/core";

export const CODEX_BACKEND_PATHS: BackendPaths = {
  instructionsPath: "AGENTS.md",
  skillsBaseDir: ".agents/skills",
};
