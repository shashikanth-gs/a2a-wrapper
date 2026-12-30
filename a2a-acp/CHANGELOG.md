# a2a-acp

## 0.4.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

### Patch Changes

- Updated dependencies [1c6013b]
  - @a2a-wrapper/core@3.7.0

## 0.3.1

### Patch Changes

- Updated dependencies [53634d0]
  - @a2a-wrapper/core@3.6.0

## 0.3.0

### Minor Changes

- 173127e: New `workspace` block, the same as in the native wrappers: folder, base instructions and skills from local folders or Git repositories. Instructions go to the agent as the ACP `systemPrompt`, or in front of the first message when the agent does not offer it. Skills go into `.agents/skills`, or the folder in the new setting `acp.skillsDirectory`. `--fetch-skills` fetches the skills and exits. The Copilot CLI sample starts again on current versions.

### Patch Changes

- 22a1167: Security, Windows only: `acp.command` without a path is looked up in the `PATH` alone. Before, a file with that name in the workspace was started instead of the agent, and so was a `node` there when the agent was installed with npm. The agent now also gets `NoDefaultCurrentDirectoryInExePath=1`, so in `cmd` it has to write `.\gradlew` for a program in the workspace, and so do scripts of the project that it runs, such as npm scripts.
- Updated dependencies [7767647]
- Updated dependencies [84f257d]
  - @a2a-wrapper/core@3.5.0

## 0.2.2

### Patch Changes

- 6ae9b62: Describe `a2a-acp` as a bridge from A2A to any local coding agent that speaks ACP, rather than as another wrapper: updated package description and README.

## 0.2.1

### Patch Changes

- a78dd3e: README: install from npm, a quick start, and npm keywords.
- Updated dependencies [128285e]
- Updated dependencies [564c86a]
  - @a2a-wrapper/core@3.4.0

## 0.2.0

### Minor Changes

- af01d9d: Add a generic ACP v1 provider for local coding agents. Configure an agent executable and workspace to expose streamed text replies, follow-ups, permission requests, and task cancellation over A2A.

### Patch Changes

- Updated dependencies [4159f34]
  - @a2a-wrapper/core@3.3.1
