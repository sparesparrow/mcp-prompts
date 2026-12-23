# AGENTS.md

Guidance for any coding agent working in this repository. Claude Code reads this file through `CLAUDE.md`, which holds only the Claude-specific rules.

## What this repo is

An MCP server that stores, searches and serves prompts and prompt templates over stdio and HTTP. A profile limits an install to the prompts one kind of work needs. The npm package is `@sparesparrow/mcp-prompts`; the current version is in `package.json`.

## Commands

```bash
pnpm install
pnpm run build           # tsc (declarations) then swc (JavaScript) into dist/; .mcp.json runs dist/, so build first
pnpm run type-check      # tsc --noEmit, tests included
pnpm run lint            # eslint on src; warnings are expected, errors fail CI
pnpm test                # vitest run
pnpm run test:mod        # tests of the plugin's hooks module; needs the claude CLI, CI does not run it
pnpm run sync:plugin     # regenerate plugin/hooks/*.md from the library; a test fails if they drift
pnpm run dev             # stdio server from source, restarting on change
pnpm run dev:http        # HTTP server from source
pnpm start               # node dist/mcp-server-standalone.js
pnpm start:http          # node dist/index.js
docker compose up -d --wait --build                              # HTTP server from this checkout, 127.0.0.1:3003
node deploy/smoke-test.mjs -- node dist/mcp-server-standalone.js --profile software-dev
```

CI (`.github/workflows/test-matrix.yml`) runs lint, type-check, tests and build on Node 20 and 22.

## Layout

- `src/mcp-server-standalone.ts`: the stdio entry point (binary `mcp-prompts`), with the `profiles`, `catalog`, `config`, `export --skills <dir>` and `render <id>` commands. `mcp-prompts start` is accepted for 3.x configurations.
- `src/index.ts` and `src/http-server.ts`: the HTTP entry point (binary `mcp-prompts-http`), a JSON API on `node:http` plus MCP Streamable HTTP at `/mcp`.
- `src/mcp-prompts-server.ts`: builds the MCP server (tools, prompts, resources, instructions) for one profile view.
- `src/prompt-store.ts`: loads the library, makes selections and profiles, and manages the state directory. Both entry points share it.
- `src/server-options.ts`: the only place options are resolved.
- `src/state-backend.ts`: saves changes to a locked state directory or to Postgres.
- `src/template.ts`: the template language. `src/skills.ts`: prompts as Agent Skills (`SKILL.md`) and back.
- `src/http-security.ts`: Host, Origin and bearer-token checks. `src/config.ts`: HTTP-only settings.
- `src/plugin-hooks.ts`: the plugin hook texts, generated from the library.
- `src/core`, `src/adapters` and `src/mcp/mcp-server.ts`: an older hexagonal implementation. Neither binary uses it, so don't extend it.
- `archive/aws` and `cdk/`: the AWS adapters, Lambda handlers and CDK stack.
- `plugin/`: the Claude Code plugin (skills, hooks, the server's `.mcp.json`). `pane/`: the `prompt-library` mod, a pane for browsing the library; its `hooks/library.ts` repeats the loading and profile rules of `src/prompt-store.ts`, and `src/pane-library.test.ts` fails when they disagree. Both are listed in `.claude-plugin/marketplace.json`.

## Rules for this codebase

- The library in `data/prompts` is never written at runtime. Library changes go through a pull request. Runtime changes (`add_prompt`, `update_prompt`, `delete_prompt`) stay in memory or in the state directory.
- Stdio carries MCP messages on stdout, so logs go to stderr (pino).
- New options belong in `server-options.ts`. Flags override environment variables, which override the `--config` file. `.env.example` lists the current variables; `STORAGE_TYPE`, `MODE`, and the AWS, Postgres and Stripe variables of earlier versions are not read.
- Tool inputs are strict Zod schemas. A failed tool call returns an error that says what to do next.
- A profile hides prompts and never copies them. A profile serves at most 20 prompts (`android-phone`: 30), so combine profiles rather than growing one.
- Every variable a template reads must be declared in its `variables`. Malformed blocks and Jinja fail the library tests. The template language is documented in `docs/05-templates-guide.md`.
- Run `pnpm run sync:plugin` after changing a prompt that the plugin hooks use.

## Security

- HTTP listens on `127.0.0.1` by default. Beyond loopback it refuses to start with writes enabled and no token (`MCP_PROMPTS_AUTH_TOKEN`), unless it is read-only or `MCP_PROMPTS_ALLOW_INSECURE=true`.
- With a token set, every route except `/health`, `/ready` and `/version` needs `Authorization: Bearer <token>`.
- Host and Origin are checked. Request bodies must be `application/json` and at most 1 MB. CORS headers are sent only when `CORS_ORIGIN` is set.
- New prompt ids use a safe alphabet, and state files stay inside the state directory.
- Docker images run as a non-root user, and the HTTP image is read-only by default.
- Keep client and personal data out of this public repository.

## Deployment

- npm: `mcp-prompts` (stdio) and `mcp-prompts-http`. The package ships `dist`, `data/prompts`, `deploy`, `examples`, `scripts` and `migrations`.
- Docker, from `.github/workflows/docker-publish.yml`, pushed to GitHub Container Registry and Docker Hub: `Dockerfile` (tag `latest`, HTTP, read-only by default), `Dockerfile.mcp` (tag `mcp`, stdio, changes kept in memory) and `Dockerfile.file` (tag `file`, stdio, changes saved to `/data`).
- Public endpoint: https://mcp-prompts.vercel.app. It is read-only, has no authentication and keeps storage in memory. Vercel deploys only pushes to `main`, and `/version` must report the released version afterwards. Clients use `/mcp?profile=<name>`, so keep those URLs and profile names working. Don't enable writes on the public service without a strong token, durable storage and a reviewed access policy (see `deploy/vercel.md`).
- Claude Code plugin (`plugin/`): `plugin/.mcp.json` pins a published `@sparesparrow/mcp-prompts` version, and `plugin/hooks/matching/membership.ts` pins the same one (a test compares them). Bump both only after that version is published.
- MCP Registry: `server.json` lists the npm package and the public endpoint under `io.github.sparesparrow/mcp-prompts` (`mcpName` in `package.json`). A release bumps both versions in `server.json` (a test compares them). After the npm publish, run `.github/workflows/publish-mcp-registry.yml` by hand.
- Releases are a maintainer's job. Pushing a version tag runs the npm publish and Docker publish workflows. `release.yml` and `publish-github-packages.yml` run only when started by hand.

## Profiles

`deploy/README.md` describes the profiles defined in `data/prompts/profiles.json`: software-dev, agent-workflow, embedded-iot, mia-vehicle, voice-home, android-automation, claude-panel, tasker-automation, android-phone, learning-loop and liberty-citations. `deploy/smoke-test.mjs` checks an install through a real MCP client.

| Kind of work | `--profile` |
|---|---|
| Any code project | `software-dev,agent-workflow` |
| Firmware, Raspberry Pi, Android build/test, MIA repo | `embedded-iot,agent-workflow` |
| The MIA car at run time | `mia-vehicle` |
| Phone control, Tasker, Claude Panel | `android-phone,agent-workflow` (+ `claude-panel`) |
| Voice commands, home automation | `voice-home` |
| Czech libertarian writing | `liberty-citations` |
| The self-improvement loop | `learning-loop` |

This repo's own `.mcp.json` runs the built stdio server, read-only, with `software-dev,agent-workflow,learning-loop`.

## Prompts for work in this repo

| When | Prompt | Notes |
|---|---|---|
| Starting a change | `sdlc-slice-brief` | one slice, with its acceptance checks |
| Before opening or updating a PR | `checkpoint-review` (trigger `pull-request`), `pr-description` | |
| Reviewing a PR | `sdlc-review-brief`, `code-review-checklist` | for a subagent reviewer |
| Before merging | `sdlc-local-gate` | |
| After every merged PR | `sdlc-retro` | apply at most three edits; "nothing to change" is a valid result |
| Looking back over a cycle | `learning-cycle-report` | |

Library prompts are never written from an agent session. To try a new or changed prompt first, `add_prompt` on a server started without `--read-only` keeps it in memory only.

## Working practice

- Reproduce a bug with a script or test before fixing it.
- Decide whether a branch is merged by comparing its file contents with `main`. Squash merges leave merged branches looking one commit ahead.
- When auditing a repo, check `main` as well as the open PRs: its latest CI runs and the live version.
- Hand branch deletion, tag pushes and publishing to a maintainer as runnable commands.
