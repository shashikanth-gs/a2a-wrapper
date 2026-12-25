/**
 * The `workspace` config block: folder, instructions and skills, the same for every wrapper.
 *
 * @module workspace
 */

export type {
  WorkspaceConfig, GitSkillSource, InlineInstructions, SkillSource, PreparedSkill, PreparedWorkspace, LoadedSkill,
} from "./types.js";
export { applyWorkspaceBlock } from "./config.js";
export { prepareWorkspace, describeSource, type PrepareOptions } from "./prepare.js";
export { assembleSkills, defaultStateDir } from "./store.js";
export { fetchSkills } from "./fetch.js";
export { readProjectInstructions, joinInstructions, findProjectSkills, besideConfigured } from "./project.js";
export { placeSkills, skillsOfOthers, nameInWorkspace, isSameSkill, agentId, type PlaceOptions } from "./placement.js";
export { confirmSkills, type SkillReport } from "./confirm.js";
