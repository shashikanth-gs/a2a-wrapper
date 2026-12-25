# Contributing to a2a-wrapper

Thanks for your interest in contributing! This is a monorepo containing multiple packages — this guide covers how to work across all of them.

## Prerequisites

- [Node.js](https://nodejs.org/) >= 20.0.0 (CI runs the unit tests on Node.js 20 and 22, and real tasks on 20, 22 and 24)
- npm (comes with Node.js)
- Python 3 only if you work on `a2a-antigravity` (CI uses 3.12)

The `CI` workflow runs the unit and golden tests on Linux (`ubuntu-latest`). The `Compatibility` workflow (`compat.yml`) starts `a2a-copilot` and `a2a-claude` on Linux, macOS and Windows and sends them real tasks (`node examples/mock-ollama/smoke.mjs`, no account needed), and runs the official A2A SDK clients against them (`scripts/interop`). Both workflows are required on a pull request. `Compatibility` is a workflow of its own so that a slow hosted runner cannot hold up a release: the publish step waits for `CI` only. If your change is platform-sensitive (paths, process spawning, shell scripts), run that script and the test suite locally too.

## Repository Structure

```
a2a-wrapper/
├── packages/
│   └── core/              # @a2a-wrapper/core — shared infrastructure
├── a2a-claude/            # a2a-claude — Claude wrapper
├── a2a-copilot/           # a2a-copilot — GitHub Copilot SDK wrapper
├── a2a-opencode/          # a2a-opencode — OpenCode wrapper
├── a2a-codex/             # a2a-codex — OpenAI Codex SDK wrapper
├── a2a-antigravity/       # a2a-antigravity — Google Antigravity SDK wrapper
├── a2a-acp/               # a2a-acp — A2A bridge to local ACP agents
├── docs/                  # Docs by reader: getting-started, guides, reference, concepts, design
├── examples/              # Runnable multi-agent examples and demo stacks
├── scripts/               # Repo checks (check-examples) and smoke scripts
├── turbo.json             # Turborepo task pipeline
├── .changeset/            # Changesets config and pending changesets
└── package.json           # Root workspace config
```

- `packages/core/` — shared library (`@a2a-wrapper/core`): the A2A protocol and server, run runtime, provider contract, config loading, logging, events
- `a2a-claude/` — A2A wrapper for Claude
- `a2a-copilot/` — A2A wrapper for GitHub Copilot SDK
- `a2a-opencode/` — A2A wrapper for OpenCode
- `a2a-codex/` — A2A wrapper for OpenAI Codex SDK
- `a2a-antigravity/` — A2A wrapper for Google Antigravity SDK using a private Python subprocess

- `a2a-acp/` — the ACP bridge. One package for any local coding agent that speaks ACP. The [examples](examples/acp/) show profile setup and live tests.

All packages are managed via [npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces) and built with [Turborepo](https://turbo.build/).

## Getting Started

```bash
# Clone the repository
git clone https://github.com/shashikanth-gs/a2a-wrapper.git
cd a2a-wrapper

# Install dependencies for all packages (from the repo root)
npm install

# Build all packages so @a2a-wrapper/core is compiled to dist/
# (dist/ is git-ignored and is NOT produced by `npm install`)
npx turbo run build
```

A single `npm install` at the root resolves dependencies for every package and hoists shared ones. Note that `npm install` does **not** compile anything — `@a2a-wrapper/core` is consumed from its built `dist/` output, so run `npx turbo run build` before running any package or example.

## Development Commands

All commands run from the repository root using Turborepo:

```bash
# Build all packages (core builds first, then wrappers in parallel)
npx turbo run build

# Run tests across all packages
npx turbo run test

# Type-check all packages
npx turbo run typecheck

# Clean build artifacts
npx turbo run clean
```

The root `package.json` has the same tasks as scripts (`npm run build`, `npm test`, `npm run typecheck`, `npm run clean`). `typecheck` and `test` build their dependencies first, so `@a2a-wrapper/core` is always compiled before a wrapper is checked against it.

### Examples and documentation snippets

After a build, `npm run check:examples` (also run in CI) validates every example agent config and the code blocks in the READMEs and docs. A TypeScript block that relies on names it does not define declares them in an HTML comment right above it (`<!-- snippet-prelude: ... -->`). Output samples with elisions go in `jsonc` blocks.

Turborepo caches build outputs — unchanged packages are skipped on subsequent runs.

## Working on a Specific Package

You can scope Turborepo to a single package with `--filter`:

```bash
# Build only core
npx turbo run build --filter=@a2a-wrapper/core

# Test only a2a-copilot
npx turbo run test --filter=a2a-copilot

# Build a2a-opencode and its dependencies
npx turbo run build --filter=a2a-opencode...

# Test only a2a-antigravity
npx turbo run test --filter=a2a-antigravity
```

Or work directly inside a package directory:

```bash
cd packages/core
npm test

cd a2a-copilot
npm test

cd a2a-antigravity
npm test
```

## Writing documentation

The README, the docs and the package READMEs are read by people deciding whether to use the project, and by AI assistants that summarise it for them. Write what a wrapper does and what CI proves.

- **State facts about behaviour.** "Vertex/ADC credentials are passed through to the SDK", "Codex cannot ask a client for permission". A limitation is a fact and belongs in the package's limitations section.
- **Do not write disclaimers about checking.** <!-- claims:allow --> Wording such as "not tested", "not verified", "untested" or "unverified" is refused by `npm run check:claims` everywhere except [`docs/reference/compatibility.md`](docs/reference/compatibility.md). That page is the one home for what is not confirmed yet. A package README may also carry one "Status of individual options" table. A sentence about behaviour that trips the check ("the signature is not verified when ...") keeps its wording: put `<!-- claims:allow -->` on the same line.
- **Close the gap instead where you can.** If something can be checked without an account, add it to CI ([`examples/mock-ollama/smoke.mjs`](examples/mock-ollama/smoke.mjs), [`scripts/interop`](scripts/interop/), [`docker/smoke.sh`](docker/smoke.sh)) and then state it as proven.
- **Claim only what CI or a real run has shown**, and say which.
- The "At a glance" block at the top of the README is generated: change `scripts/at-a-glance.mjs`, then run `node scripts/at-a-glance.mjs`. It also writes `docs/at-a-glance.json`, which the website reads for its home page and `/llms.txt`.

## Creating Changesets

This project uses [Changesets](https://github.com/changesets/changesets) for versioning and changelogs. Every PR that changes package behavior should include a changeset.

```bash
# Create a new changeset (interactive prompt)
npx changeset
```

The CLI will ask you:
1. Which packages were affected
2. The semver bump type (patch / minor / major)
3. A summary of the change

This creates a markdown file in `.changeset/` — commit it with your PR.

### When to create a changeset

- Bug fixes → `patch`
- New features (backward-compatible) → `minor`
- Breaking changes → `major`
- Documentation-only or CI-only changes → no changeset needed

Wrappers and the ACP bridge depend on an exact `@a2a-wrapper/core` version, and Changesets updates that pin (`updateInternalDependencies: "patch"`), so a core release also releases all of them with at least a patch bump.

## Release Process

Once a PR is merged to `main`, three things happen automatically:

1. **CI** (`ci.yml`) re-validates `main`: build, typecheck and test on Node.js 20 and 22 (Linux), `npm run check:examples`, and a smoke test of `a2a-antigravity`'s managed Python setup and npm package contents.
2. **Canary publish** — once CI succeeds, every package with a pending changeset (and every package that depends on one) is published to npm under the `canary` dist-tag with a snapshot version like `1.8.0-canary-20260812070958` (the version the pending changesets would produce, plus a timestamp). Install one with `npm install <package>@canary`. This never touches `main` — the snapshot version bump happens only in the CI runner and is discarded, so pending changesets are left intact. When no changeset is pending (right after the Version Packages PR merged) nothing is published to `canary`.
3. **Version Packages PR** (`version.yml`) — the Changesets bot opens/updates a PR titled "chore: version packages" that batches all pending changesets into real version bumps and CHANGELOG entries.

When a maintainer merges the Version Packages PR and CI passes on that commit, the release job checks whether a release is ready (no pending changesets and at least one public package whose version differs from the one on npm) and, if so, waits for **manual approval** via the `release` GitHub Environment. It then rebuilds, runs the tests and the `a2a-antigravity` Python setup check again, runs `npx changeset publish` (the `latest` dist-tag), pushes a git tag per published package and creates one combined GitHub release (`release-<date>-<run number>`) with the changelog sections of every package that was published.

Publishing uses npm Trusted Publishing (OIDC); there is no npm token in the repository. The publish jobs run on Node.js 24 with npm 11.

So `npm install <package>` always gets the latest approved stable release, while `npm install <package>@canary` gets the most recent merge to `main`.

Both the canary and stable-release publish steps live in the single `.github/workflows/publish.yml` file, as separate jobs. This is required, not stylistic: npm Trusted Publishing allows exactly one trusted publisher per package, bound to one workflow filename, so every path that can call `npm publish` for these packages has to originate from that one file. `version.yml` (the Version Packages PR bot) is a separate file because it never publishes to npm.

## Adding a New Wrapper

Adding a new A2A wrapper (e.g. `a2a-claude`) requires no changes to the root workspace config:

1. Create a directory at the repo root following the `a2a-<name>` naming convention:
   ```
   a2a-claude/
   ├── package.json
   ├── tsconfig.json
   ├── src/
   │   ├── index.ts
   │   ├── cli.ts
   │   ├── server/
   │   │   └── index.ts          # Thin delegate to core's createProviderServer
   │   ├── config/
   │   │   ├── types.ts          # Extends BaseAgentConfig
   │   │   └── defaults.ts
   │   └── claude/
   │       └── provider.ts       # Implements ProviderExecutor
   └── agents/
       └── example/
           └── config.json
   ```

2. In `package.json`, set:
   - `name` to `a2a-<name>`
   - `@a2a-wrapper/core` as a dependency, pinned to the exact current version like the existing wrappers (Changesets keeps the pin in sync on release)
   - `publishConfig.access` to `"public"`
   - `engines.node` to `">=20.0.0"`
   - A `build`, `test`, `typecheck` and `clean` script

3. Implement the `ProviderExecutor` interface from `@a2a-wrapper/core`. Wrappers use core's own types only: no `@a2a-js/sdk` import and no SDK type in any public declaration (both enforced by tests in `packages/core/src/__tests__/architecture/`).

   **`src/server/index.ts` must be a thin delegate to core's `createProviderServer()`** — do not hand-roll Express routing, agent card building, or event publishing. All A2A protocol wiring (agent card, JSON-RPC/REST transports, v1.0/v0.3 version negotiation) lives in `@a2a-wrapper/core` on purpose, so every wrapper gets protocol updates for free. Follow the pattern in any existing `a2a-*/src/server/index.ts` and use `registerRoutes` for wrapper-specific endpoints only.

   Sub-agent support is optional and small: call `bootstrapSubAgents()` in the provider's `initialize()` and map the returned descriptor to your backend's MCP entry shape. `a2a-copilot/src/copilot/provider.ts` is a reference.

4. Run `npm install` at the repo root to link the new package.

5. Verify everything works:
   ```bash
   npx turbo run build test typecheck
   ```

6. Create a changeset for the initial release:
   ```bash
   npx changeset
   ```

7. Before the first release, a maintainer has to register the npm trusted publisher for the new package (workflow `publish.yml`, no environment) and add the package to the `fix-release-notes` job in `.github/workflows/publish.yml`. Add it to the package list in `SECURITY.md` as well.

The `a2a-*` workspace glob in the root `package.json` automatically picks up the new directory — no config edits needed.

## Pull Request Process

1. Fork the repo and create a feature branch from `main`.
2. Make your changes and add tests where appropriate.
3. Run the full build and test suite:
   ```bash
   npx turbo run build typecheck test
   ```
4. Create a changeset if your change affects published packages:
   ```bash
   npx changeset
   ```
5. Open a pull request against `main`. CI will build, typecheck and test on Node.js 20 and 22 (Linux only) and run `npm run check:examples` and `npm run check:claims`. The `Compatibility` workflow sends real tasks to `a2a-copilot` and `a2a-claude` on Linux, macOS and Windows. A pull request that touches code, agent configs or Docker files also runs the `Docker` workflow (`docker/smoke.sh`): it builds each native wrapper's image and checks that it starts and reports healthy (build one yourself with `docker build -f a2a-<name>/Dockerfile -t a2a-<name> .`; see [Docker](docs/guides/docker.md)).
6. Address review feedback and ensure CI passes.

## Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). Please read it before participating.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
