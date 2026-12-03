# Profiles: install only the prompts one kind of work needs

The bundled library holds prompts for very different work: reviewing a web backend, building
ESP32 firmware, running the MIA car assistant, understanding voice commands. An install that
serves all of it: an agent that is reviewing Python code is offered a prompt for car climate
control, and every category and page of `list_prompts` has to be read to tell them apart.

A **profile** is a named selection kept with the library, in
[`data/prompts/profiles.json`](../data/prompts/profiles.json). An install that names one serves
only those prompts; the rest do not exist for it.

| Profile | For | Prompts |
|---|---|---|
| `software-dev` | Analysing and reviewing a software project, with checkpoint reviews and pull request text | 20 |
| `agent-workflow` | The coding agent's workflow, to add to another profile | 12 |
| `embedded-iot` | Firmware, Raspberry Pi, Android and device bridges | 12 |
| `mia-vehicle` | The MIA in-car assistant at run time | 8 |
| `voice-home` | Voice commands and home automation | 14 |
| `learning-loop` | The self-improvement loop, with checkpoints, learning-cycle logs and the project retro | 11 |
| `android-automation` | Natural-language control of an Android phone: app agents, Termux, PRoot, the agent browser, the event bus, scenarios | 17 |
| `tasker-automation` | Building and maintaining Tasker: architecture, profiles, scenes, tasks, audits, direct edits | 8 |
| `android-phone` | The phone as one install: the whole `android-automation` and `tasker-automation` sets in one profile (add `claude-panel` for the panel) | 25 |
| `claude-panel` | The Claude Panel: a dictated task routed to local Claude Code, answered or opened as a draft PR | 4 |
| `liberty-citations` | Czech libertarian writing with verified quotes: citations, Stoky, the Facebook forum, Urza's videos, the toolkit | 15 |
| (none) | Everything | 105 |

No call returns a whole library, with or without a profile: `list_prompts` gives 20 summaries a page
(at most 50, descriptions cut to 110 characters), and `list_categories` shows what each part holds.
A profile makes the categories and the number of pages smaller. `mcp-prompts profiles` prints the
current counts.

## Install a profile

The server takes the profile's name wherever it takes its other options:

```bash
# Claude Code, every project
claude mcp add -s user prompts -- mcp-prompts --profile software-dev

# Docker (the stdio image; arguments after the image name go to the server)
claude mcp add -s user prompts -- docker run -i --rm --network none ghcr.io/sparesparrow/mcp-prompts:mcp --profile software-dev

# One HTTP server for everyone; each client names its profile in its URL
claude mcp add -s user --transport http prompts "http://localhost:3003/mcp?profile=software-dev"

# The public read-only server, nothing to install (see "Hosted on Vercel" below)
claude mcp add -s user --transport http prompts "https://mcp-prompts.vercel.app/mcp?profile=software-dev"
```

In a client config (`.mcp.json`, `claude_desktop_config.json`, Cursor):

```json
{
  "mcpServers": {
    "prompts": { "command": "npx", "args": ["-y", "@sparesparrow/mcp-prompts", "--profile", "software-dev"] }
  }
}
```

Also: the environment variable `MCP_PROMPTS_PROFILE=software-dev`, and `"profile": "software-dev"`
in a `--config` file. `mcp-prompts config --profile software-dev` prints all of these ready to
paste, and `mcp-prompts catalog --profile software-dev` lists exactly what the install will serve.

A project's own `.mcp.json` is the natural place: the MIA repository installs `embedded-iot`, a web
service installs `software-dev`, and neither pays for the other's prompts.

The HTTP server is `mcp-prompts-http`, or from a checkout `docker compose up -d --wait --build`
([`docker-compose.yml`](../docker-compose.yml): read-only, on this machine only). It can serve the
whole library and leave the choice to each URL, or be limited itself with `MCP_PROMPTS_PROFILE`.

## Hosted on Vercel

`https://mcp-prompts.vercel.app` is this repository's `main`, deployed by Vercel's GitHub
integration. [`vercel.json`](../vercel.json) runs the [`Dockerfile`](../Dockerfile) (the HTTP
server) as a container, so it behaves exactly like `docker run ghcr.io/sparesparrow/mcp-prompts:latest`:
read-only, no token, prompts in memory, the whole bundled library, with each URL choosing a profile.

| URL | Gives |
|---|---|
| `/mcp?profile=<name>` | MCP over Streamable HTTP (stateless), for any client that takes a URL |
| `/v1/prompts`, `/v1/prompts/:id`, `/v1/prompts/:id/apply` | The REST API |
| `/health`, `/ready`, `/version` | Liveness; mode (`readOnly`, `auth`, `storage`); package version |

How a release reaches it ([`vercel-smoke.yml`](../.github/workflows/vercel-smoke.yml), [`vercel-monitor.yml`](../.github/workflows/vercel-monitor.yml)):

1. A push to `main` starts a Vercel production deployment, and Vercel's Deployment Checks hold it
   until the check **Verify production MCP endpoint** passes.
2. That check builds the same `Dockerfile`, starts it as production does, and verifies read-only
   mode, the version in `package.json`, and every profile over MCP (`smoke-test.mjs`, at most 20
   prompts a profile). It tests the image, not the live URL, so it never waits on the deployment
   it gates.
3. Vercel promotes the deployment. **Monitor production MCP endpoint** then runs against the live
   URL (on Vercel's successful production `deployment_status`, every six hours and on demand) and
   fails if production does not serve the deployed version in safe mode.

To host your own: fork, import the repository in Vercel, and keep `vercel.json`. The defaults
are read-only. For writes set `MCP_PROMPTS_READ_ONLY=false` with `MCP_PROMPTS_AUTH_TOKEN`, and
`MCP_PROMPTS_STORAGE=postgres` with `DATABASE_URL` so changes outlast a container (see
[Save changes to Postgres](#save-changes-to-postgres-optional)); clients then send
`Authorization: Bearer <token>`. To answer only to your own domain, set `MCP_PROMPTS_ALLOWED_HOSTS=<domain>`.

The [install page](https://sparesparrow.github.io/mcp-prompts/?run=hosted) on GitHub Pages writes
the install command or config for any client and any selection against the hosted URL.

## What each profile serves

**`software-dev`** (13 plain, 7 templates). An orchestrator for each project type that
`scripts/orchestrate-project.sh` detects (Android app, C++ backend, DevOps infrastructure, embedded
IoT, generic, multi-platform IoT, Python backend, web backend, web frontend), the three analyst
subagents (architecture, security, tests), `software-design-life-story-analogy`, and from the
agent workflow `checkpoint-review`, `pr-description` and `code-review-checklist`, and the `sdlc`
group (slice brief, review brief, local merge gate, retro). Nothing about
vehicles, voice or home automation. Add `agent-workflow` for the rest of the workflow.

**`agent-workflow`** (12 templates). The `agent-workflow` group: `checkpoint-review` (look back and
plan ahead before compaction, a pull request or a handoff; the server tells the model to use it
unprompted at those moments), `agents-md` and `claude-md-shim`, `repo-consolidation`,
`learning-cycle-report`, `pr-description`, `commit-message`, `code-review-checklist`; and the `sdlc`
group: slice brief, review brief, local merge gate and retro. Meant to be combined:
`--profile embedded-iot,agent-workflow`.

**`embedded-iot`** (6 plain, 6 templates). The orchestrators for embedded IoT, multi-platform IoT
and Android apps, the three analyst subagents, the two claudepy workflows (Android build-test cycle,
ESP32-Android bridge), `mia-gpio-config`, the MIA repository's pull-request workflow
(`mia-pr-merge-gate`, `mia-subagent-pr-brief`) and `checkpoint-review`.

**`mia-vehicle`** (8 templates). The seven `mia-car` templates (climate, diagnostics, emergency,
maintenance, navigation, voice command, voice response) and `mia-gpio-config`. This is what the
assistant in the car needs at run time; nothing for developing it.

**`voice-home`** (1 plain, 13 templates). The `voice-intelligence` group (the MIA system identity,
voice-command learning, pattern and knowledge synthesis, failure analysis, context analysis,
implicit-reference resolution, light feedback, design principles, and `phone-voice-assistant`), the three OpenClaw templates
(agent router, cron failure recovery, weekly health summary) and the home command interpreter.

**`learning-loop`** (7 plain, 4 templates). The seven cognitive-layer instructions (perception,
episodes, semantic, procedures, meta, transfer, evaluation), `learning-loop-analyzer` (written for
embedded-firmware test results), `checkpoint-review`, `learning-cycle-report` and `sdlc-retro`,
the retro for any project: agents run it after a merged pull request or a live app eval.

**`android-automation`** (1 plain, 15 templates). The `android-automation` group: the router
(`android-automation-router`), the scenarios (Deep Research into a notebook with an audio
overview, multi-AI PR review), split screen with two apps, the app-agent pack (design, calibrate,
use, eval), the agent-browser brief (`android-browser-agent`), the Gemini advisor and Deep Research briefs, `termux-api-commands`,
`termux-proot-bridge` and the plain `phone-agent-handoff` contract; plus `android-proot-phone-ops`
and `phone-voice-assistant`. Home commands go to `openclaw-home-command-interpreter`, which is in
`voice-home`: combine the two (`--profile android-automation,tasker-automation,voice-home`).
[docs/10-android-automation.md](../docs/10-android-automation.md) is the guide.

**`tasker-automation`** (1 plain, 7 templates). The `tasker` group (project architecture, profile
builder, scene builder, task actions, variables, config audit, direct edit) and the plain `tasker-scene-xml`.
Combine with `android-automation` for the full phone stack.

**`android-phone`** (2 plain, 23 templates). One install for the phone: the whole `android-automation`
group (router, app agents, Termux, PRoot, scenarios, the event bus, `phone-voice-assistant`,
`android-proot-phone-ops`), the whole `tasker` group and the plain `tasker-scene-xml`. It is the
union of `android-automation` and `tasker-automation`, so it has no more to maintain than they do.
It does not include the `panel` group; for Claude Code on the phone use
`--profile android-phone,claude-panel`. Its size limit is 30 prompts, the others' 20.

**`claude-panel`** (4 templates). The `panel` group: `panel-router`, which classifies a dictated or
typed task, and the three routes it picks from (`panel-repo-question`, `panel-bug-fix`,
`panel-coding-task`) for local Claude Code. A profile of its own so `android-automation` stays
within the size limit; the phone's agents use `--profile android-automation,claude-panel`.
`android-phone` does not include it; pass `android-phone,claude-panel`.

**`liberty-citations`** (2 plain, 13 templates). The `liberty-citations` group, for the
liberty-citations Agent Skill and its `liberty` MCP server: `liberty-router` (eight branches, a
gate per leaf), the plain `liberty-citation-rules` and `liberty-tools-reference`, and templates to
find and check quotes, write Czech texts, find, draft and submit Stoky posts, read and post in the
Fórum Svobodného přístavu, find, transcribe and quote Kanál Svobodného přístavu videos, write
parody dabing subtitles, and run the toolkit. Read-only knowledge: install it with `--read-only`.
[docs/12-liberty-citations.md](../docs/12-liberty-citations.md) is the guide.

**In no profile** (served only without one): `gamepad-dynamic-remapper` (desktop control, none of
these kinds of work), `analysis-assistant` (a demonstration prompt) and
`ai-self-improvement-orchestrator` (its placeholders are Jinja expressions that `apply_template`
cannot fill, so it always comes back incomplete).

## Combine and narrow

- **Several profiles** serve the prompts of any of them: `--profile software-dev,embedded-iot`
  serves 25 prompts (the analysts and three orchestrators are in both).
- **The other options narrow a profile**, they never widen it: `--profile voice-home --exclude openclaw`
  drops the three templates of the `openclaw` group; `--profile embedded-iot --templates claudepy-workflows` keeps the
  profile's plain prompts and only those two templates.
- **A URL narrows its server**: with the server limited to `MCP_PROMPTS_PROFILE=software-dev,embedded-iot`,
  `?profile=embedded-iot` serves that profile, and `?profile=mia-vehicle` serves only what both
  share (`mia-gpio-config`).
- A name the library does not have stops the server with exit code 2 (a URL gets HTTP 400), and
  the message lists the profiles there are.

## What a profile does not limit

Only the library is filtered. Prompts in your own `--dir` directories, and prompts added through
`add_prompt`, are served by every install whatever its profile. With a shared `--state-dir` that
means a prompt one agent saves appears in every profile.

## Save changes to Postgres (optional)

Instead of memory or a `--state-dir`, `add_prompt`, `update_prompt` and `delete_prompt` can be
saved to a Postgres database, so that several servers share them. Environment variables, names
only (put the values in your secret store, not in a file you commit):

- `MCP_PROMPTS_STORAGE=postgres` (the default is `file`)
- `DATABASE_URL`, the database
- `MCP_PROMPTS_OWNER`, whose prompts this server saves and serves; every row carries its owner
  and one owner never sees another's. It cannot be combined with `MCP_PROMPTS_STATE_DIR`.

A pooled connection string (a PgBouncer in transaction mode, such as the `-pooler` host Neon
gives) is supported: the server sends no startup parameters a pooler refuses and sets its
10-second statement limit with `SET` once a connection is open.

The server applies the SQL files in `migrations/` when it starts (the Docker images carry them).
Servers that share an owner check the database every two seconds, and an HTTP request or an MCP
read (tool, prompt or resource) asks it first, waiting at most a second, so the first read after
a quiet time shows what another server saved. An update made from an older version of a prompt
is refused with a 409 saying to read it again; the store has by then read what the other server
saved, so the same call, repeated, goes through. That check compares version labels, and an
update only moves a version that is a number or `x.y.z`: a prompt whose version is any other
text keeps it through every update, so for it a stale update is not detected.

The server applies migrations only when some are missing: once they are applied, a database role
with just SELECT, INSERT, UPDATE and DELETE on the tables is enough. With `--read-only` it never
changes the schema (apply the migrations with a writable start first) and refuses changes; its
`storage` shows as `memory`, as for a read-only state directory. Every statement is stopped after
10 seconds, so a stuck connection or a lock held by someone else makes a call fail (and `/ready`
answer 503) instead of waiting for ever; the store keeps serving what it has and checks again.

The library stays read-only and shared; saved prompts are laid over it as they are over a state
directory. To copy a directory of prompts into the database once (ids the owner already has are
skipped, nothing is overwritten, only counts are printed), after `pnpm run build`:

```bash
DATABASE_URL=... node scripts/seed-postgres.mjs ./my-prompts --owner <owner>
```

## Other ways to keep calls small

- Leave `--expose` at `tools` unless you want slash commands: with `prompts`, a client loads the
  name, description and arguments of every prompt (50 at a time) when it connects.
- Start with `list_categories`, then `list_prompts` with a `category` (or `tags`, `isTemplate`,
  `search`); a page is 20 summaries unless `limit` asks for up to 50.
- With `prompts` or `resources` exposed, `prompts/list` and `resources/list` also return 50 entries
  at a time and a `nextCursor` for the rest.
- `--read-only` leaves out three tool definitions (`add_prompt`, `update_prompt`, `delete_prompt`).

## Change a profile, or add one

Edit [`data/prompts/profiles.json`](../data/prompts/profiles.json). A profile has a `description`,
a `prompts` list for plain prompts, a `templates` list for templates, and optionally `exclude`.
Entries are what `--prompts` and `--templates` take: a group (a directory of the library; `cognitive`
also covers `cognitive/meta`), a prompt id, or `tag:<tag>`; `"all"` and `"none"` are allowed in
place of a list. A group entry picks up prompts added to that directory later; an id does not.

```json
"web-backend": {
  "description": "Reviewing a web service.",
  "prompts": ["orchestration_main_web_backend", "orchestration_main_python_backend", "subagents"],
  "templates": "none"
}
```

`mcp-prompts profiles` then shows what it serves and warns about entries that match nothing. The
tests in `src/prompt-store.test.ts` ("bundled profiles") fail when a bundled profile has such an
entry, grows past 20 prompts, or lets a vehicle, voice or home prompt into `software-dev`;
`src/__tests__/profiles-validation.test.ts` checks every entry, placeholder and cs/en pair.

A library of your own (`--prompts-dir`) gets profiles the same way: a `profiles.json` at its root.

## Check an install

[`smoke-test.mjs`](smoke-test.mjs) connects the way a client does and fails if the install serves
more than you intended:

```bash
node deploy/smoke-test.mjs --max-prompts 15 -- mcp-prompts --profile software-dev
node deploy/smoke-test.mjs --max-prompts 15 --url "http://localhost:3003/mcp?profile=mia-vehicle"
node deploy/smoke-test.mjs --expect-read-only --max-prompts 20 --url "https://mcp-prompts.vercel.app/mcp?profile=liberty-citations"
```
