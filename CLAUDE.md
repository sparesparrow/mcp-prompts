# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Checkpoints

Before compacting (or when the context is nearly full), before opening or updating a pull request and
before handing work to another agent or session, apply the mcp-prompts template `checkpoint-review`
with `trigger` set to `pre-compact`, `pull-request` or `handoff` (`mcp-prompts render checkpoint-review
--var trigger=… ` from a shell, or `/mcp-prompts:checkpoint` with the plugin). After a milestone use
`trigger=milestone`.

## Package Information

**Name:** @sparesparrow/mcp-prompts
**Version:** see `package.json` (4.5.x)
**Description:** MCP (Model Context Protocol) server that stores, searches and serves prompts and prompt templates, over stdio and HTTP, with profiles that limit an install to the prompts one kind of work needs

## Build & Development Commands

These are all the scripts in `package.json`:

```bash
pnpm install

pnpm run build               # tsc (types, declarations) + swc (JavaScript) into dist/
pnpm run build:clean         # rm -rf dist, then build
pnpm run type-check          # tsc --noEmit, tests included
pnpm run lint                # eslint; warnings are expected, errors fail CI
pnpm run lint:fix

pnpm test                    # vitest run
pnpm run test:watch
pnpm run test:coverage

pnpm run dev                 # stdio server from source, restarting on change (tsx watch)
pnpm run dev:http            # HTTP server from source
pnpm start                   # node dist/mcp-server-standalone.js
pnpm start:http              # node dist/index.js
pnpm run orchestrate         # scripts/orchestrate-project.sh
pnpm run sync:plugin         # regenerate plugin/hooks/*.md from the library (a test checks they match)
```

CI (`.github/workflows/test-matrix.yml`) runs lint, type-check, tests and build on Node 20 and 22.

```bash
docker build -t mcp-prompts:local .                 # HTTP image
docker build -f Dockerfile.mcp -t mcp-prompts:mcp . # stdio image
docker compose up -d --wait --build                 # HTTP server from this checkout, 127.0.0.1:3003
node deploy/smoke-test.mjs -- node dist/mcp-server-standalone.js --profile software-dev
```

## Architecture Overview

The binaries run a small server built from these files:

```
src/
├── mcp-server-standalone.ts  # `mcp-prompts`: stdio entry point and the profiles/catalog/config commands
├── index.ts                  # `mcp-prompts-http`: HTTP entry point
├── mcp-prompts-server.ts     # builds the MCP server: tools, MCP prompts, resources, instructions
├── http-server.ts            # node:http JSON API and MCP Streamable HTTP at /mcp
├── http-security.ts          # Host, Origin and bearer-token checks
├── prompt-store.ts           # loading, selections, profiles, the state directory
├── template.ts               # the template language: {{name}}, #if/#unless/#each, {{> id}}
├── state-backend.ts          # where changes are saved: a state directory (locked) or Postgres
├── plugin-hooks.ts           # texts of the Claude Code plugin's hooks, generated from the library
├── server-options.ts         # options from flags, environment, config file and URL query
├── install-commands.ts       # text of the profiles, catalog and config commands
├── skills.ts                 # prompts as Agent Skills (SKILL.md) and back: export command, --dir import
├── config.ts                 # HTTP-only settings (HOST, PORT, token, allowed hosts)
├── utils.ts                  # pino logger on stderr
└── testing/                  # fixture library for tests
```

`src/core`, `src/adapters` and `src/mcp/mcp-server.ts` are an older hexagonal implementation
(entities, ports, services, file and memory repositories). They compile and have tests, but
neither binary uses them. The AWS adapters, Lambda handlers and CDK stack are in `archive/aws`
and `cdk/`.

### Principles in the current server

1. **One store, two transports**: stdio and HTTP serve the same `PromptStore`, so they behave alike
2. **Views, not copies**: a profile or selection is a filtered view of the store; a prompt added through one view is stored once
3. **The library is read-only**: changes go to memory or the state directory, never to `data/prompts`
4. **Options have one source of truth**: `server-options.ts` resolves flags, environment, config file and URL the same way for both entry points

## The Two Servers

### MCP over stdio (`mcp-prompts`)
- Entry point: `src/mcp-server-standalone.ts`; what MCP clients start
- `mcp-prompts start` is accepted for configurations written for 3.x
- Commands: `mcp-prompts profiles`, `mcp-prompts catalog`, `mcp-prompts config`, `mcp-prompts export --skills <dir>`,
  `mcp-prompts render <id> [--var name=value] [--vars file.json]` (each takes the options below)
- `src/skills.ts` maps prompts to Agent Skills (`SKILL.md`) and back; `loadTree` in `prompt-store.ts`
  reads a directory holding `SKILL.md` as one prompt. See `docs/11-agent-skills.md`

### HTTP (`mcp-prompts-http`)
- JSON API on `node:http` (no web framework), sharing `src/prompt-store.ts` with the stdio server
- Entry point: `src/index.ts` → `src/http-server.ts`; `pnpm start:http`
- Endpoints: `GET /health`, `/ready` (also reports `readOnly`, `auth`, `storage`), `/version`;
  `GET|POST /v1/prompts`; `GET|PUT|DELETE /v1/prompts/:id`; `POST /v1/prompts/:id/apply`; `GET /v1/stats`;
  `GET /mcp/tools` and `POST /mcp/tools/:name` (body `{ "arguments": {...} }`);
  `POST /mcp` is MCP Streamable HTTP (stateless), its query string narrowing the selection
- Errors: 400 invalid input, 401 missing or wrong token, 403 Host or Origin not allowed, 404 unknown
  prompt or path, 405 wrong method, 409 id taken, 413 body over 1 MB, 415 body not JSON

### Install options (both servers)
- `src/server-options.ts` reads one set of options from flags, env (`MCP_PROMPTS_*`, `PROMPTS_DIR`),
  a `--config` JSON file and, for `/mcp`, the URL query: `profile` (names from the library's
  `profiles.json`), `prompts` / `templates` (separate lists of groups = library directories, ids or
  `tag:<tag>`; `all`/`none`), `exclude`, `expose` (`tools,prompts,resources`), `readOnly`,
  `promptsDir`, `dirs`, `stateDir`. Flags > env > config file.
- `PromptStore.selectProfiles()` and `select()` return filtered views; only library prompts are
  filtered, `dirs` and runtime-added prompts are always served. `src/mcp-prompts-server.ts` builds
  the MCP server for a view.
- `mcp-prompts profiles` lists the profiles; `mcp-prompts catalog` lists groups and what a
  selection serves; `mcp-prompts config` prints the matching install command, client config, URL
  and config file.

## MCP Tools Implementation

Tools are registered in `src/mcp-prompts-server.ts` with `server.registerTool`: each has a title,
a strict Zod input schema, an output schema (results carry `structuredContent` beside the text)
and annotations. A failure is returned as a tool error that says what to do next.

### Available MCP Tools

These eight are all the tools.

- **`list_categories`** - The categories served, with the number of prompts and templates in each

- **`list_prompts`** - Summaries of the prompts this install serves
  - Parameters: `tags[]` (any match), `category`, `isTemplate`, `search` (name, description, content), `limit` (1-50, default 20), `offset`
  - Returns: `total`, `has_more`, `next_offset` and the page of summaries (descriptions cut to 110 characters)

- **`get_prompt`** - One prompt as JSON, including a template's `variables`
  - Parameters: `id`

- **`apply_template`** - Fill a template's placeholders and blocks (see Template System)
  - Parameters: `id`, `variables` (object)
  - Returns: `text`, plus `missing` (placeholders left unfilled), `unused` (values not used) and, when
    there are any, `warnings` (block tags or partials left as text)

- **`get_stats`** - Counts, tags, categories, and `storage` (`memory`, `file` or `postgres`)

- **`add_prompt`** - Add a prompt or template
  - Parameters: `name`, `content`, optional `id`, `description`, `isTemplate`, `variables`, `tags`, `category`, `metadata`

- **`update_prompt`** - Change fields of a prompt; the version goes up
  - Parameters: `id`, `updates` (the fields to change)

- **`delete_prompt`** - Delete a prompt
  - Parameters: `id`

The last three are absent from a read-only install. With `--expose prompts` each prompt is also an
MCP prompt named by its id; with `--expose resources` each is readable as `prompts://<id>`.

## Storage

One store (`src/prompt-store.ts`) serves both servers.

- **Library**: JSON files under `data/prompts/` (or `PROMPTS_DIR`), one prompt per file, loaded
  recursively at start in name order. Files that fail validation are skipped with a warning.
  `profiles.json` and `index.json` are not prompts. The library is never written to.
- **Changes** (`add_prompt`, `update_prompt`, `delete_prompt`): in memory by default, lost at
  restart. With `--state-dir` / `MCP_PROMPTS_STATE_DIR` each change is saved as a JSON file there
  (atomic writes; deleted library ids are remembered in `.deleted.json`) and loaded at the next
  start. Several servers may share one state directory: each re-reads it when it changes, and a
  change is made under the directory's `.lock`, checking that the prompt is still the version it
  started from (as the Postgres backend does).
- **Postgres**: `MCP_PROMPTS_STORAGE=postgres` with `DATABASE_URL` and `MCP_PROMPTS_OWNER` saves
  changes to a database instead (`src/storage`, `migrations/`). The file and memory repositories in
  `src/adapters` belong to the older hexagonal server and are not used by the binaries.

## Testing Strategy

### Test Organization
- Unit tests: `src/**/*.test.ts`; the library tests also validate every prompt in `data/prompts`

## Configuration & Environment

Every setting is optional. Flags override environment variables, which override a `--config` file;
`.env.example` lists them all. `STORAGE_TYPE`, `MODE` and the AWS, Postgres and Stripe variables of
earlier versions are not read by current code.

### What an install serves (both servers)
```bash
MCP_PROMPTS_PROFILE=software-dev        # profiles of the library, comma-separated
MCP_PROMPTS_PROMPTS=all                 # all, none, or groups / ids / tag:<tag>
MCP_PROMPTS_TEMPLATES=all
MCP_PROMPTS_EXCLUDE=
MCP_PROMPTS_EXPOSE=tools                # tools, prompts, resources
MCP_PROMPTS_READ_ONLY=true
PROMPTS_DIR=/path/to/library            # instead of the bundled data/prompts
MCP_PROMPTS_DIRS=/own/prompts           # served in full beside the library
MCP_PROMPTS_STATE_DIR=~/.local/share/mcp-prompts   # save add/update/delete here
MCP_PROMPTS_CONFIG=/path/to/config.json
LOG_LEVEL=info                          # logs go to stderr
```

### HTTP server only
```bash
HOST=127.0.0.1
PORT=3003
MCP_PROMPTS_AUTH_TOKEN=...              # or MCP_PROMPTS_AUTH_TOKEN_FILE
MCP_PROMPTS_ALLOWED_HOSTS=prompts.example.com
MCP_PROMPTS_ALLOWED_ORIGINS=https://app.example.com
CORS_ORIGIN=https://app.example.com
MCP_PROMPTS_ALLOW_INSECURE=false
```

## Code Style Requirements

- TypeScript strict mode enabled
- ESLint 9.0+ flat config
- Prettier for formatting
- Use Zod for schema validation
- Structured logging with Pino

## Deployment Targets

### npm Package
- Main entry and `mcp-prompts` binary: `dist/mcp-server-standalone.js` (MCP over stdio, plus the
  `profiles`, `catalog` and `config` commands); `mcp-prompts-server` is the same binary
- `mcp-prompts-http`: `dist/index.js` (HTTP server)
- Ships `dist`, `data/prompts` (with `profiles.json`), `deploy`, `examples`, `scripts`

### Docker Images
Three Dockerfiles, published by `.github/workflows/docker-publish.yml`; arguments after the image
name go to the server:
- `Dockerfile` (tag `latest`) - HTTP server on port 3003, read-only by default
- `Dockerfile.mcp` (tag `mcp`) - MCP stdio server, changes kept in memory
- `Dockerfile.file` (tag `file`) - MCP stdio server that saves changes to `/data`

`docker-compose.yml` runs the HTTP image from this checkout. Earlier AWS, Postgres and memory
variants are in `archive/`.

### Profiles
`deploy/README.md` describes the profiles of `data/prompts/profiles.json` (`software-dev`,
`agent-workflow`, `embedded-iot`, `mia-vehicle`, `voice-home`, `android-automation`, `claude-panel`,
`tasker-automation`, `android-phone`, `learning-loop`, `liberty-citations`) and how to install one;
`deploy/smoke-test.mjs` checks an install through a real MCP client. A profile serves at most 20
prompts (`android-phone` 30): combine profiles rather than growing one.

### Claude Code plugin
`plugin/` (marketplace in `.claude-plugin/`): the server via `npx`, pinned in `plugin/.mcp.json` to a
published version; skills `find-prompt`, `use-prompt`, `save-prompt`, `checkpoint`; hooks
(`plugin/hooks/`) that add the `checkpoint-review` text to compaction instructions (PreCompact) and a
reminder after compaction (SessionStart, matcher `compact`). Bump the pin only after the version is
published.

## Template System

`src/template.ts`, documented in `docs/05-templates-guide.md`: `{{name}}` and `{{name^}}`; blocks
`{{#if name}}` / `{{#if name == "v"}}` with `{{else if …}}` and `{{else}}`, `{{#unless}}`, `{{#each list}}`
(`this`, `this.field`, `@index`, `@number`, `@first`, `@last`) and `{{> id}}` partials. Every variable a
template reads must be in its `variables`; malformed blocks and Jinja fail the library tests.
`metadata.triggers` (`pre-compact`, `pull-request`, `handoff`, `milestone`, …) makes the server's
instructions tell the model to use a prompt unprompted at those moments.

## Security Considerations

- HTTP mode listens on `127.0.0.1` by default. Beyond loopback it refuses to start with writes
  enabled and no token (`MCP_PROMPTS_AUTH_TOKEN`), unless read-only or `MCP_PROMPTS_ALLOW_INSECURE=true`
- With a token, every route except `/health`, `/ready` and `/version` needs `Authorization: Bearer <token>`
- Host and Origin are checked (`src/http-security.ts`); bodies must be `application/json`, at most 1 MB
- CORS headers are sent only when `CORS_ORIGIN` is set
- Input validation with Zod; tool input schemas are strict (an unknown argument is an error)
- Prompt ids for new prompts are limited to a safe alphabet; state files never leave the state directory
- Docker images run as a non-root user; the HTTP image is read-only by default

## Build Configuration

- `pnpm run build` = `tsc -p tsconfig.build.json` (type check, declarations only) then `swc src -d dist` (JavaScript)
- **TypeScript**: target ES2020, module CommonJS; `tsconfig.build.json` leaves out tests and `src/testing`
- **Output**: `dist/` with `.js`, `.d.ts` and maps
- `pnpm run type-check` (`tsc --noEmit`) covers tests as well

## Agent prompts

@AGENTS.md
