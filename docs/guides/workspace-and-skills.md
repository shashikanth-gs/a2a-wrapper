# Workspace, instructions and skills

The `workspace` block says which folder an agent works in, which base instructions it gets and which skills it has. The block is the same for every wrapper and the ACP bridge. Each of them passes the result to its agent in the way that agent supports.

```json
{
  "workspace": {
    "directory": "./project",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": ["skills/pdf", "skills/docx"] }
    ]
  }
}
```

| Setting | Meaning |
|---|---|
| `directory` | The folder the agent works in. It has to exist. The wrapper's environment variable and command line flag for the folder still override it |
| `instructions` | The path of a markdown file, or `{ "text": "..." }` |
| `skills` | A list of local skill folders and Git repositories |

Relative paths start from the folder of the config file. `${VAR}` is replaced from the environment in paths, repository URLs and `ref`. An unknown setting in the block is an error.

**The block adds to the project.** The project's own `CLAUDE.md`, `AGENTS.md` and skills stay active, and yours come on top. Nothing of the project is overwritten. The project is the Git repository the folder is in: when the folder is only a part of it, the files in the folders above it count too.

## Skills

A [skill](https://agentskills.io) is a folder with a `SKILL.md`: a name, a description, and instructions the agent reads when it needs them. It can have more files, such as scripts and references. The wrapper copies the whole folder.

A path can also be a folder that contains skill folders. Then the agent gets all of them.

```json
{
  "workspace": {
    "skills": [
      "./skills",
      { "git": "https://github.com/anthropics/skills", "ref": "main", "path": "skills/pdf" },
      { "git": "git@github.com:my-company/skills.git", "ref": "v1.2.0" }
    ]
  }
}
```

| Git setting | Meaning |
|---|---|
| `git` | `https://...`, `ssh://...` or `git@host:owner/repo` |
| `ref` | A tag, a branch or a full commit id. Without it, the latest commit of the default branch |
| `path` | A skill folder, a folder with skill folders, or a list of them. Without it: the repository itself if it is a skill, else its `skills` folder, else its top-level folders |

### When Git skills are updated

| `ref` | Looked up |
|---|---|
| None, a branch or a tag | At every start |
| A commit | Once |

A running server keeps the skills it started with. The log names the exact commit of every skill. Put that commit into `ref` to stay on it.

If the repository cannot be reached at start, the wrapper uses the copy from the last start and logs a warning. Without an earlier copy it does not start.

With a branch, whoever can push to that repository decides what your agent is told at the next start. For a repository you do not control, use a commit.

### Private repositories

The wrapper runs `git` as the user of the server, so the access that user has is used. It never asks for a password. You can also put a token into the URL from the environment: `https://x-access-token:${SKILLS_TOKEN}@github.com/my-company/skills.git`. Tokens are left out of logs and files.

### What a skill may do

A skill is text the agent follows, so treat it like code you run.

- The wrapper never runs anything from a skill when it installs it.
- `allowed-tools` and `hooks` in a `SKILL.md` can approve tools or run commands. They count for skill folders you name in the config. They are left out of skills from a Git repository, with a line in the log. If you start agents from configs that other people wrote, set the environment variable `A2A_UNTRUSTED_SKILLS=1`: then they are left out of every skill. a2a-claude, a2a-copilot and a2a-antigravity also leave them out of the project's own skills. With a2a-codex, a2a-opencode and a2a-acp the agent reads the project's skills itself, and its own rules apply.
- One path gives one skill. Further `SKILL.md` files inside a skill from a Git repository are left out.
- Links that lead outside the skill's folder are refused, and so is a skill with more than 1,000 files or 32 MiB, or with more than 16 KiB of frontmatter. Of the project's own skills, those beyond 256 MiB in total are left out.
- Whether an agent may run the scripts of a skill is decided by the wrapper's permission settings, as for any other command. The wrapper logs a warning when a skill has scripts that those settings refuse.

## What stops a start

A server does not start without something you configured. These are errors: a missing file or folder, a `SKILL.md` without a description, two different skills with the same name, a Git `ref` that does not exist, and a skill that the agent did not load although it was handed over.

A project can have a skill with the same name as one of yours. If it is the same skill, with the same files, it is used once. Files that its scripts made there do not count, unless they are in the repository. If it is a different one, the start stops and names both.

## Several agents in one folder

Agents can share a workspace folder, also agents of different wrappers.

- Instructions go to each agent directly, not into the folder. Each agent has its own.
- Some agents find skills only in the workspace (see the table below). Their skills go to `.agents/skills`, each with a note that names the agents that need it. A skill stays until no agent needs it any more, also when you remove the whole block from a config.
- Each agent finds its own skills and those of the project, not those of other agents. Two agents can have different skills with the same name. In `.agents/skills` the second one is then called `<name>-<8 characters>`, and its agent knows it by that name.
- This keeps agents out of each other's way. It does not protect anything: the files are in a folder that all of them can read.
- An agent is recognised by its wrapper, name, port and config folder. If you change one of these or remove an agent, its copies in `.agents/skills` stay. You can delete them. They are in nobody's way, with one exception: OpenCode cannot tell such a copy from a different skill of the project with the same name. When you give an agent another workspace folder, its skills move along.
- What the project's Git repository has is the project's. If somebody commits a skill where a copy was, or the copy itself, the wrapper leaves it alone from then on. An agent with a different skill of that name then no longer starts, as with any skill of the project. (For the old `memory` block, see [below](#from-memory-to-workspace).) The wrapper has to be able to read the repository for this: when you mount only a linked worktree or a submodule into a container, also mount the folder that its `.git` file names.
- For a2a-codex, a2a-opencode and a2a-acp, the workspace must be writable at the start when the config has skills.
- These copies do not show up in `git status`. A `.gitignore` inside each copy covers only that copy.
- a2a-acp does not know its agent, so it cannot hide anything from it. Such an agent also sees the skills of other agents in `.agents/skills`, and it does not start when one of them has a different skill with the name of its own. The message says which.
- a2a-codex and a2a-opencode look for the skills of other agents when a turn starts. A skill that another agent adds at that very moment can still be listed in that turn. When you start several agents together, send the first message when all of them are up.
- OpenCode can only leave out a name. If another agent in the folder has a skill with the name of one in the home folder of the user running the OpenCode server, that one is left out too. And if the project gets a skill with the name of another agent's copy, OpenCode can use either of them until that agent starts again.
- An OpenCode 1.x server still lists the skills of other agents to the model, but does not let it use them.
- When two agents name the same Git skill with the same `ref` and it was updated in between, both get the version of the agent that started last. That is the newer one, unless this agent could not reach the repository. An agent with a commit in `ref` keeps its version.
- A skill is not updated while a program runs in its folder. On Windows the start then stops and says so.

To give several agents the same block, put it into a file of its own and name that file:

```json
{ "workspace": "./shared/workspace.json" }
```

Paths in that file start from its own folder.

## How each agent gets it

| Wrapper | Your instructions | Your skills | Written into the workspace | Check at start |
|---|---|---|---|---|
| [a2a-claude](../../a2a-claude/README.md) | System prompt | A local plugin. Names appear as `workspace:<name>` | Nothing | Yes |
| [a2a-copilot](../../a2a-copilot/README.md) | System message | Skill folders of the session | Nothing | Yes |
| [a2a-codex](../../a2a-codex/README.md) | Developer instructions | `.agents/skills` | Skills | Yes |
| [a2a-opencode](../../a2a-opencode/README.md) | Session instructions | `.agents/skills` | Skills | Yes |
| [a2a-antigravity](../../a2a-antigravity/README.md) | System instructions | `skills_paths` of the SDK | Nothing | The log lists what was handed over |
| [a2a-acp](../../a2a-acp/README.md) | ACP `systemPrompt`, or in front of the first message | `.agents/skills`, or `acp.skillsDirectory` | Skills | A warning, for agents that list their skills |

a2a-claude loads two kinds of project files only with `"project"` in `claude.settingSources`: rules with `paths`, and `CLAUDE.md` files in folders below the workspace. That setting also turns on the hooks and settings of the project.

A change to the instructions applies to new conversations. Whether it also reaches a running one depends on the agent.

## Prepare an image without a network

`--fetch-skills` fetches and checks everything the block names, prints it and exits. Run it while you build an image:

```bash
a2a-claude --config config.json --fetch-skills
```

Copies are kept in `.a2a-wrapper` in the home folder of the user running the server. Set `A2A_WRAPPER_HOME` to use another folder. It can be deleted while no server runs; the next start fills it again.

## From `memory` to `workspace`

`memory` is the old name for the instructions and skills in the native wrappers. It still works and logs a hint. To move, rename the block and add the folder:

```json
{
  "workspace": {
    "directory": "./workspace",
    "instructions": "./memory/instructions.md",
    "skills": ["./memory/skills/code-review"]
  }
}
```

These things are different from earlier versions:

- Files such as `CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md` and `.opencode/instructions.md` are no longer written into the workspace (except by a2a-codex, for `memory` instructions that are too long for its command line). Copies from an earlier version are still there, are no longer updated, and the agent may read them as part of the project. If the project's repository has its own text there, get that back, for example with `git checkout`. Otherwise delete them if you did not write them yourself, also when you stay with `memory`: once you change your instructions, the agent has the old text next to the new one. While both texts are equal, the log names the file at each start.
- The same goes for skills an earlier version copied into `.claude/skills`, `.github/skills`, `.agents/skills` or `.opencode/skills`. With `workspace` they count as skills of the project, so an old copy that differs from the configured skill stops the start. Delete the folders that have no `.a2a-wrapper.json` and are not the project's own, and commit that if the repository has them. Nothing reads the copies in `.antigravity/skills` any more.
- With `workspace`, a missing file or a broken skill stops the start. With `memory`, it is skipped with a warning, as before. That is also so for a skill with more than 1,000 files in `scripts`, `references` and `assets`, which earlier versions copied.
- When the project has a different skill in `.agents/skills` with the name of one of yours, the agent does not start with `workspace`. With `memory` it starts. a2a-opencode then puts your skill next to the project's. a2a-codex replaces the files of the project's skill, as earlier versions did, and logs a warning. To rule that out, use `workspace`.
- With `workspace`, the project's own instruction files and skills are active for every agent. `memory` does not add them.
