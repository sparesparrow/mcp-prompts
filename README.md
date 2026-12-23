# mcp-prompts

A [Model Context Protocol](https://modelcontextprotocol.io/) server that stores, searches and serves
prompt templates and agent configurations to any MCP client (Claude Desktop, Claude Code, Cursor and
others), plus a script that uses those templates to orchestrate Claude CLI agents over a whole project.

Listed on [Glama](https://glama.ai/mcp/servers/sparesparrow/mcp-prompts),
[MCP Market](https://mcpmarket.com/server/prompts-server) and
[AIBASE](https://mcp.aibase.com/server/1916334459480600578). A Rust reimplementation focused on memory
efficiency and concurrency lives in [mcp-prompts-rs](https://github.com/sparesparrow/mcp-prompts-rs).

**[Configure an install in the browser](https://sparesparrow.github.io/mcp-prompts/):** pick a profile
or your own prompts and templates, choose the MCP capabilities, and copy the matching `claude mcp add`
command, client config, URL or config file. The page reads the library from this branch. Choose
**Hosted URL** there to use the public read-only server at `https://mcp-prompts.vercel.app` with
nothing to install ([Install by URL](#install-by-url-nothing-to-install)).

## Which install should I choose?

There are many ways to install mcp-prompts, but they differ in only three decisions. Decide them in this order.

**1. Where does the server run?** Pick the first row that fits.

| You need | Choose | Why |
|---|---|---|
| Read the bundled prompts, nothing to maintain | **Hosted URL** (`https://mcp-prompts.vercel.app/mcp?profile=<name>`) | Always the latest release, no Node, works from Claude Code, Claude Desktop (as a connector) and phones |
| Your own prompts, saved changes, offline use | **Local stdio** with `--state-dir` and `--dir` (`npx -y @sparesparrow/mcp-prompts` or `npm i -g`) | The only way to read your folders and keep `add_prompt` changes |
| Skills and hooks as well as the server | **Claude Code plugin** (`/plugin install mcp-prompts --marketplace sparesparrow/mcp-prompts`) | Adds `find-prompt`, `use-prompt`, `save-prompt`, `checkpoint` and the compaction hooks |
| Developing this library | **From the checkout**: `node dist/mcp-server-standalone.js` | Sees your unmerged prompt edits |

Docker (`ghcr.io/sparesparrow/mcp-prompts:<version>-mcp`) is the local stdio server in a container, for machines without Node. Docker Hub, GitHub Packages and npm are mirrors of the same build: use npm, which needs no token.

**2. Which scope?** The scope decides who sees the server, so one server needs one entry, not one per client.

| Scope | File | Put there |
|---|---|---|
| Project | `.mcp.json` in the repository | The profile that project needs (committed, shared) |
| User | `~/.claude.json` (`claude mcp add -s user`) | Your own writable library, with `--state-dir` |
| Plugin | the plugin's own `.mcp.json` | Comes with the plugin; do not add the same server again |

Claude Code resolves a name as local, then project, then user, then plugin, then claude.ai connectors, and never merges entries. Claude Desktop does not share this file: a remote URL goes in Settings → Connectors, a local server in `claude_desktop_config.json`, or `claude mcp add-from-claude-desktop` imports once. So you choose the server once per scope, and Claude Desktop needs the same choice again only when you want it there; a connector you added at claude.ai also appears in Claude Code.

**3. Which profile?** Profiles are views of one library; pick by the kind of work in the folder, and combine with a comma.

| Folder or work | `--profile` |
|---|---|
| Any code project | `software-dev,agent-workflow` |
| This repository | `software-dev,agent-workflow,learning-loop` |
| Firmware, Raspberry Pi, Android build, the MIA repository | `embedded-iot,agent-workflow` |
| The MIA car at run time | `mia-vehicle` |
| Voice commands, home automation | `voice-home` |
| Phone control, Tasker, Claude Panel | `android-phone,agent-workflow` (+ `claude-panel`) |
| Czech libertarian writing | `liberty-citations` |
| Anything else | no project profile; use `list_categories` |

Keep a profile to what a folder needs: every served prompt costs a line in `list_prompts`.

### Recommended setup for Claude Code

1. **Project `.mcp.json`** names the profile (table above). The hosted URL is enough: `{"mcpServers":{"mcp-prompts":{"type":"http","url":"https://mcp-prompts.vercel.app/mcp?profile=software-dev,agent-workflow"}}}`.
2. **One user-scope server** for prompts you write: `claude mcp add -s user mcp-prompts-data -- npx -y @sparesparrow/mcp-prompts --prompts none --state-dir ~/.local/share/mcp-prompts`. Library prompts stay read-only and go in through pull requests; your own are saved here.
3. **The plugin** gives the skills and hooks. Its server serves the whole library (in Claude Code it [lists what fits the work](#matching-prompts-to-the-work)), so if you also use a project profile, tell the model to use the project's server by naming the profile in `CLAUDE.md`.
4. **When to use a prompt** is decided in three places, from strongest to weakest: a `metadata.triggers` entry on the prompt (the server's instructions then tell the model to use it unprompted, e.g. `checkpoint-review` before compaction, a pull request or a handoff); a hook (`PreCompact`, `SessionStart`) that cannot be forgotten; and a line in `CLAUDE.md`/`AGENTS.md` such as "before a PR apply `checkpoint-review`, after a merge apply `sdlc-retro`". `CLAUDE.md` is advice, a hook is enforcement.
5. **When to add or refine a prompt**: `sdlc-retro` after every merged pull request (at most three edits; "nothing to change" is valid) and `checkpoint-review` item 8 at each milestone. Draft with `add_prompt` on a writable server; promote to `data/prompts` by pull request.
6. **Subagents** inherit the parent's MCP tools unless their `tools` list says otherwise, so name `mcp__<server>__get_prompt` and `apply_template` in a subagent's `tools`, or deny the whole server with `disallowedTools: mcp__<server>`. Subagents defined by a plugin ignore their `mcpServers`, `hooks` and `permissionMode`. Where an agent name exists twice, managed settings win over `--agents`, then `.claude/agents/`, then `~/.claude/agents/`, then plugins.

Tool availability, from the outside in: managed policy and permission rules decide whether a tool may run at all; the server's `--profile`, `--expose` and `--read-only` decide what exists; the subagent's `tools` and `disallowedTools` decide what that subagent sees.

Check any choice with `mcp-prompts catalog --profile <name>` and `node deploy/smoke-test.mjs -- <command>`.

## What's new in 4.4.0

- **`liberty-citations` profile** for the liberty-citations Agent Skill and its toolkit (the
  `liberty` MCP server and CLI): fifteen prompts and templates for Czech libertarian writing
  backed by verified, page-cited quotes. A router maps any request to one of eight branches
  (Cite, Write, Stoky, Forum, Video, Corpus, Setup, Never) with a gate per leaf; the citation rules
  and a reference cover all thirteen `liberty` tools and their CLI commands; templates find and
  check quotes, write Czech texts (drug prohibition as home turf), take a Stoky post from idea to
  an approved submission, read and post in the Fórum Svobodného přístavu, transcribe Kanál
  Svobodného přístavu videos and quote them with timestamps, write parody dabing subtitles, and
  install and refresh the toolkit. Anything that publishes under the user's name needs approval of
  the exact text. See [docs/12-liberty-citations.md](docs/12-liberty-citations.md).
- **New prompt group** `data/prompts/liberty-citations/`; template variables carry descriptions,
  so MCP clients show described prompt arguments and exported skills list them.
- **Evaluations**: `evaluations/liberty-citations.xml` (ten questions for the profile), and
  `evaluations/verify.mjs` now pages `list_prompts` (it asked for 100 a page, over the limit of 50,
  and failed).

## What's new in 4.3.0

- **Android automation, the flagship use case.** Two new profiles: `android-automation` (app agents,
  Termux and the PRoot bridge, the router, and end-to-end scenarios such as Deep Research into a
  notebook with an audio overview, or a multi-AI PR review) and `tasker-automation` (project
  architecture, profiles, tasks and actions, variables and secrets, scene design/XML, config
  audits and safe direct edits). Use them together with `--profile android-automation,tasker-automation`, and add
  `voice-home` for home commands and `claude-panel` for the Claude Panel templates. See [docs/10-android-automation.md](docs/10-android-automation.md).
  The phone-side code they are written for (MCP server, app agents, Tasker tools) is in the
  [android-assistant](https://github.com/sparesparrow/android-assistant) repository, split out of
  cliphist-android's `assistant/` with its history.
- **New prompt groups** `data/prompts/android-automation/` and `data/prompts/tasker/`.
- **Research write-up**
  [docs/research/2026-11-ai-ecosystem-consolidation.md](docs/research/2026-11-ai-ecosystem-consolidation.md):
  an English summary of a Deep Research report on consolidating a personal agent ecosystem across
  Android and Linux, with a fact-check and Claude's assessment. The
  [roadmap issues](https://github.com/sparesparrow/mcp-prompts/issues/136) come from it.

## What It Does

- **Stores prompts** as JSON files in `data/prompts/`
- **Exposes MCP tools** for querying and managing prompts
- **Provides agent templates** for project orchestration
- **Works with Claude Desktop, Cursor, and other MCP clients**

## Packages

- **GitHub Packages (preferred):** [`@sparesparrow/mcp-prompts`](https://github.com/sparesparrow/mcp-prompts/pkgs/npm/mcp-prompts), registry `https://npm.pkg.github.com`
- npm: [`@sparesparrow/mcp-prompts`](https://www.npmjs.com/package/@sparesparrow/mcp-prompts), no token needed

Both registries receive the same version from every `v*` tag (first together at 4.0.2); Docker images follow the same tag.
- Docker: `ghcr.io/sparesparrow/mcp-prompts` (Docker Hub: [`sparesparrow/mcp-prompts`](https://hub.docker.com/r/sparesparrow/mcp-prompts))

## Install by URL: nothing to install

A read-only server runs the latest release from `main` at **`https://mcp-prompts.vercel.app`**
(deployed on Vercel from [`vercel.json`](vercel.json) and the [`Dockerfile`](Dockerfile)). Point any
MCP client that speaks Streamable HTTP at its `/mcp` URL; the query string picks what it serves.

**The fastest way:** open the [install page](https://sparesparrow.github.io/mcp-prompts/?run=hosted)
on GitHub Pages, choose **Hosted URL**, pick a profile, and copy the command or config for your
client.

| Profile | URL |
|---|---|
| everything | `https://mcp-prompts.vercel.app/mcp` |
| `software-dev` | `https://mcp-prompts.vercel.app/mcp?profile=software-dev` |
| `agent-workflow` | `https://mcp-prompts.vercel.app/mcp?profile=agent-workflow` |
| `embedded-iot` | `https://mcp-prompts.vercel.app/mcp?profile=embedded-iot` |
| `mia-vehicle` | `https://mcp-prompts.vercel.app/mcp?profile=mia-vehicle` |
| `voice-home` | `https://mcp-prompts.vercel.app/mcp?profile=voice-home` |
| `android-automation` | `https://mcp-prompts.vercel.app/mcp?profile=android-automation` |
| `claude-panel` | `https://mcp-prompts.vercel.app/mcp?profile=claude-panel` |
| `tasker-automation` | `https://mcp-prompts.vercel.app/mcp?profile=tasker-automation` |
| `android-phone` | `https://mcp-prompts.vercel.app/mcp?profile=android-phone` |
| `learning-loop` | `https://mcp-prompts.vercel.app/mcp?profile=learning-loop` |
| `liberty-citations` | `https://mcp-prompts.vercel.app/mcp?profile=liberty-citations` |

Add `&expose=tools,prompts,resources` to get each prompt as a slash command and as a `prompts://<id>`
resource as well as the tools. Every option of [Choose what gets installed](#choose-what-gets-installed)
that has a URL column works here (`profile`, `prompts`, `templates`, `exclude`, `expose`, `readOnly`).

**Claude Code**

```bash
claude mcp add -s user --transport http mcp-prompts "https://mcp-prompts.vercel.app/mcp?profile=software-dev"
```

**claude.ai and Claude Desktop**: Settings → Connectors → Add custom connector, name it `mcp-prompts`
and paste the URL. Remote servers go there, not in `claude_desktop_config.json`.

**Cursor** (`~/.cursor/mcp.json`) and a project's **`.mcp.json`**:

```json
{
  "mcpServers": {
    "mcp-prompts": { "type": "http", "url": "https://mcp-prompts.vercel.app/mcp?profile=software-dev" }
  }
}
```

**VS Code** (`.vscode/mcp.json`):

```json
{ "servers": { "mcp-prompts": { "type": "http", "url": "https://mcp-prompts.vercel.app/mcp?profile=software-dev" } } }
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.mcp-prompts]
url = "https://mcp-prompts.vercel.app/mcp?profile=software-dev"
```

The Claude API's MCP connector takes the same URL; it uses the tools only.

Check what it runs: [`/version`](https://mcp-prompts.vercel.app/version) gives the package version,
[`/ready`](https://mcp-prompts.vercel.app/ready) the mode (`readOnly: true`, `auth: none`,
`storage: memory`). The same prompts are on its REST API, e.g.
`curl https://mcp-prompts.vercel.app/v1/prompts?category=mia-car`.

What the hosted server does not do: it is **read-only** (no `add_prompt`, `update_prompt` or
`delete_prompt`), it serves only the **bundled library**, and it cannot read your own directories
or save changes. For those, install locally ([Quick Start](#quick-start)) or run your own URL
([Run your own URL](#run-your-own-url)).

### Run your own URL

| Where | How |
|---|---|
| This machine | `mcp-prompts-http` (or `docker run -p 127.0.0.1:3003:3003 ghcr.io/sparesparrow/mcp-prompts:latest`), then `http://localhost:3003/mcp?…`. See [HTTP Mode](#http-mode). |
| Your tailnet | Read-only and behind a token: [docs/10, Remote use over Tailscale](docs/10-android-automation.md#remote-use-over-tailscale). |
| Your own Vercel project | Fork the repository and import it in Vercel. `vercel.json` runs the `Dockerfile` as a container: read-only, no token. For your own prompts or writes, set `MCP_PROMPTS_AUTH_TOKEN`, `MCP_PROMPTS_READ_ONLY=false` and, for prompts that last, `MCP_PROMPTS_STORAGE=postgres` with `DATABASE_URL` (a container's disk does not persist). Clients then send `Authorization: Bearer <token>`. See [deploy/README.md](deploy/README.md#hosted-on-vercel). |
| Any container host | The `latest` image is the HTTP server on port 3003, read-only by default. |

## Claude Code plugin

The plugin starts the server for you, asks for your settings once, adds four skills that do the tool calls, lists the prompts that fit your work, and adds hooks that keep a checkpoint across compaction:

```
/plugin install mcp-prompts --marketplace sparesparrow/mcp-prompts
```

Or in two steps: `/plugin marketplace add sparesparrow/mcp-prompts`, then `/plugin install mcp-prompts@sparesparrow`.

Claude Code then asks for these settings; change them later in `/config`:

| Setting | What it does |
|---|---|
| Package registry | `github` (default) or `npm`. Both serve the same build. `npm` needs no token and is the one that works in cloud sessions. |
| GitHub token | A classic personal access token with `read:packages`, used only with `github`. Claude Code keeps it in secure storage and passes it to npm in `NODE_AUTH_TOKEN`; it is never written to a file. |
| Your prompts folder | Your own prompt JSON files, loaded on top of the bundled ones (`PROMPTS_EXTRA_DIRS`). A prompt with the same `id` replaces the bundled one. |
| Default tags | Comma-separated tags the skills search unless you name others, such as `mia-dev`. |
| Preferred language | `any`, `cs` or `en`: which version to pick when a prompt exists in more than one language. |
| Shared catalog URL | An `https` URL of a JSON catalog, such as one on GitHub Pages (`PROMPTS_CATALOG_URL`). |
| Allowed profiles | Comma-separated profiles whose prompts fit, such as `embedded-iot,mia-vehicle`. Empty (default) works them out from the repository. See [Matching prompts to the work](#matching-prompts-to-the-work). |
| Prompt matching | `on` (default) lists only the prompts that fit the repository and the request; `off` lists all that the server serves. |

The skills:

- `/mcp-prompts:find-prompt` searches by your default tags, a search text and your language.
- `/mcp-prompts:use-prompt <id>` asks for each template variable, fills the template and checks that nothing is
  left unfilled.
- `/mcp-prompts:save-prompt` writes a prompt as a JSON file into your folder. Unlike the `add_prompt` tool, which
  keeps it in memory only, the file outlasts a restart. Reconnect the server in `/mcp` to load it.
- `/mcp-prompts:checkpoint [pre-compact|pull-request|handoff|milestone]` runs the `checkpoint-review` template:
  what was achieved, the state, what is next, other directions, helpful skills and MCP servers, cost,
  deployability, and prompt upkeep. Claude also picks it by itself before a pull request or a handoff.

### Matching prompts to the work

`list_prompts` lists only the prompts that fit, both on the plugin's server and on a server named `mcp-prompts`:

- **Allowed profiles**, once per session, from the first of: the *Allowed profiles* setting; `--profile`,
  `MCP_PROMPTS_PROFILE` or a `?profile=` URL in `.mcp.json`; rules on the files (a code project gives `software-dev`,
  PlatformIO, Arduino or Android build files add `embedded-iot`, the `liberty-citations` skill adds
  `liberty-citations`). `agent-workflow` is always added. Files and `.mcp.json` are read in the session's directory
  and at the repository's root. If an mcp-prompts server there is narrowed with `prompts` or `templates`, nothing is
  filtered.
- **Per request**, a small model picks one of the allowed profiles. `list_prompts` then lists `agent-workflow` and that
  profile, and Claude is told the prompt ids. With no pick yet, and in a subagent, everything allowed is listed.
- `get_prompt` and `apply_template` refuse library prompts outside the allowed profiles; `checkpoint-review` is never
  hidden or refused. Your own prompts are not filtered.
- Results, searches included, are limited to what fits the repository and the request. The *Allowed profiles* and
  *Prompt matching* settings widen them, and an allowed id can still be fetched directly.

Limits:

- Claude Code only. Other MCP clients keep the profiles their server was started with.
- It is a relevance filter for what is listed, not a security control. Where anything fails, the call goes on
  unfiltered. A failure is reported in a notice; a slow load or a slow pick passes silently.
- MCP slash commands and `prompts://` resources are not filtered.
- Each typed prompt costs one small model call, when there is a profile to choose besides `agent-workflow`.
- A user-scope mcp-prompts server started with `--profile` is not seen; set the *Allowed profiles* setting instead.
- Matching reads the catalog with the plugin's *Package registry*. With `github` and no GitHub token that fails; set
  the registry to `npm`.
- Each request gets at most one profile besides `agent-workflow`, so work that spans two areas sees one of them.
- A prompt from a shared catalog URL, or from the folders of a separately configured `mcp-prompts` server, that reuses
  a library id is treated as the library prompt.
- `list_categories` and `get_stats` are unchanged, so their counts can exceed what is listed.
- On a server already started with `--profile`, matching can only narrow what it serves.
- It is a hooks module, which Claude Code turns on by a rollout switch for installed plugins. Where it is off, nothing
  is filtered.

The hooks (`plugin/hooks/`), when the conversation is compacted:

- **PreCompact** adds the `checkpoint-review` instructions for the `pre-compact` moment to the compaction
  instructions, so the summary ends with a `## Checkpoint` section: state, exact names and the next action.
  No tool call and no network: the text ships with the plugin (generated from the library by
  `pnpm run sync:plugin`).
- **SessionStart** (after compaction) reminds Claude to resume from that section, and to run the review again
  before a pull request or a handoff.

Set `MCP_PROMPTS_CHECKPOINT_HOOKS=off` in your environment to turn both hooks off.

The plugin runs the server with `npx`, pinned to the plugin's version. For that one command it uses its own npm
settings file (`plugin/npmrc/`) instead of your `~/.npmrc`, so a registry mirror or proxy set there is not used.

### Prompt library pane

A second plugin in the same marketplace, `prompt-library`, adds a pane beside the Claude Code chat for browsing
the library: pick a profile, search, open a prompt to read it, and copy its text or the command that installs
that profile. It reads `data/prompts` from the project (a checkout or `node_modules/@sparesparrow/mcp-prompts`)
with the server's own rules, and needs no server running:

```
/plugin install prompt-library --marketplace sparesparrow/mcp-prompts
```

`/prompt-library` reopens the pane, and `/prompt-library <path>` points it at another library. See
[pane/README.md](pane/README.md).

## Quick Start

To use the hosted server instead of installing anything, see [Install by URL](#install-by-url-nothing-to-install).

### 1. Install from GitHub Packages

GitHub Packages asks for a token even for public packages (without one the install fails with `401 Unauthorized`). Create a personal access token with the `read:packages` scope (or, with the GitHub CLI, run `gh auth refresh -h github.com -s read:packages`), then add this to `~/.npmrc`:

```ini
@sparesparrow:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=YOUR_TOKEN
```

Keep the token out of any file you commit. Then install:

```bash
npm install -g @sparesparrow/mcp-prompts
mcp-prompts   # starts the MCP server on stdio; stop it with Ctrl+C
```

The package ships the prompts in `data/prompts`, and the server finds them wherever an MCP client starts it from. Three environment variables change what it loads, each layer replacing the one before it for prompts with the same `id`:

| Variable | What it loads |
|---|---|
| `PROMPTS_DIR` | A directory used *instead of* the bundled prompts. |
| `PROMPTS_CATALOG_URL` | A JSON catalog fetched once at start: an array of prompts, or `{ "prompts": [...] }`. It must be `https` (plain `http` only to `localhost`). The server waits at most 5 s and reads at most 1 MB, and it skips entries that are not valid prompts. If the fetch fails, the other prompts stay. |
| `PROMPTS_EXTRA_DIRS` | Your own directories, separated by `:` (`;` on Windows), loaded last. |

`get_stats` reports how many prompts came from each source (`bundled`, `catalog`, `user`, and `session` for prompts added with `add_prompt`).

To install from npm instead, skip the `~/.npmrc` lines above and run `npm install -g @sparesparrow/mcp-prompts`. It is the same package, and npm needs no token.

### 2. Add the server to your MCP client

**Claude Code**, for every project:

```bash
claude mcp add -s user mcp-prompts -- mcp-prompts
```

Or for one project, commit a `.mcp.json` at its root (no paths or tokens in it). Claude Code asks you to approve it the first time:

```json
{
  "mcpServers": {
    "mcp-prompts": {
      "command": "mcp-prompts",
      "args": []
    }
  }
}
```

Check it with `claude mcp list`. Use one of the two: registering the same name at both scopes gives you two servers.

**Claude Desktop** and other clients take the same command in their config (for Claude Desktop, `claude_desktop_config.json`), with the same `mcpServers` block as above. If the client does not find `mcp-prompts` on its PATH, use the full path from `which mcp-prompts` as the `command`.

### Install a profile

By default an install serves every bundled prompt. No call returns them all at once: `list_prompts`
gives 20 summaries a page (at most 50, descriptions cut to 110 characters) and `list_categories`
says what each part of the library holds, so an agent starts there and asks for one category. A
**profile** serves only the prompts one kind of work needs, so its categories and pages are that
much smaller:

| Profile | For | Prompts |
|---|---|---|
| `software-dev` | Analysing and reviewing a software project, with checkpoint reviews and pull request text | 20 |
| `agent-workflow` | The coding agent's workflow: checkpoints, slice and review briefs, merge gate, retros, AGENTS.md, PR and commit text, consolidation, learning-cycle logs | 12 |
| `embedded-iot` | Firmware, Raspberry Pi, Android and device bridges | 12 |
| `mia-vehicle` | The MIA in-car assistant at run time | 8 |
| `voice-home` | Voice commands and home automation | 14 |
| `learning-loop` | The self-improvement loop, with checkpoints, learning-cycle logs and the project retro | 11 |
| `android-automation` | Natural-language control of an Android phone: app agents, Termux, PRoot, the agent browser, the event bus, scenarios | 17 |
| `tasker-automation` | Building and maintaining Tasker: architecture, profiles, scenes, tasks, audits and direct edits | 8 |
| `android-phone` | The phone as one install: `android-automation` and `tasker-automation` together | 25 |
| `claude-panel` | The Claude Panel: a dictated task routed to local Claude Code, answered or opened as a draft PR | 4 |
| `liberty-citations` | Czech libertarian writing with verified quotes: citations, Stoky, the Facebook forum, Urza's videos, the toolkit | 15 |

```bash
claude mcp add -s user mcp-prompts -- mcp-prompts --profile software-dev
mcp-prompts profiles          # what each profile serves, and which prompts are in none
```

Several names (`--profile software-dev,embedded-iot`) serve the prompts of any of them. The
profiles live in [`data/prompts/profiles.json`](data/prompts/profiles.json);
[deploy/README.md](deploy/README.md) says what is in each, how the sizes were measured, how to
install one over Docker or HTTP, and how to change or add one.
The two phone profiles, `android-automation` and `tasker-automation`, have their own guide:
[docs/10-android-automation.md](docs/10-android-automation.md) explains the stack they are written
for, an example client config, every prompt in them, four worked scenarios and the safety model.
The `liberty-citations` profile has its own guide too: [docs/12-liberty-citations.md](docs/12-liberty-citations.md).

### Choose what gets installed

Beyond the profiles, you can choose yourself (the [install page](https://sparesparrow.github.io/mcp-prompts/)
does it with checkboxes and writes the options below for you):

- which **plain prompts** and which **templates** to serve (two separate lists);
- which **MCP capabilities** expose them: `tools`, `prompts` (each prompt becomes a slash command, with a template's variables as its arguments) and `resources` (each prompt is readable as `prompts://<id>`, for attaching as context);
- whether the install is **read-only** (no `add_prompt`, `update_prompt` or `delete_prompt`).

The same options go in the install command, the client config file, a dedicated config file or the URL:

| Option | Flag | Environment | Config file | URL (`/mcp?…`) |
|---|---|---|---|---|
| Profiles to serve | `--profile` | `MCP_PROMPTS_PROFILE` | `profile` | `profile` |
| Plain prompts to serve | `--prompts` | `MCP_PROMPTS_PROMPTS` | `prompts` | `prompts` |
| Templates to serve | `--templates` | `MCP_PROMPTS_TEMPLATES` | `templates` | `templates` |
| Leave out of both | `--exclude` | `MCP_PROMPTS_EXCLUDE` | `exclude` | `exclude` |
| Capabilities (default `tools`) | `--expose` | `MCP_PROMPTS_EXPOSE` | `expose` | `expose` |
| Read-only | `--read-only` | `MCP_PROMPTS_READ_ONLY` | `readOnly` | `readOnly` |
| Library instead of the bundled one | `--prompts-dir` | `PROMPTS_DIR` | `promptsDir` | – |
| Your own directories, served in full | `--dir` (repeat) | `MCP_PROMPTS_DIRS` | `dirs` | – |
| Save changes to a directory | `--state-dir` | `MCP_PROMPTS_STATE_DIR` | `stateDir` | – |
| Config file | `--config` | `MCP_PROMPTS_CONFIG` | – | – |

A list is comma-separated, and its entries can be:

- `all` (the default for each list) or `none`;
- a **group**, meaning a directory of the library such as `mia-car` (`cognitive` also covers `cognitive/meta`);
- a prompt **id**;
- `tag:<tag>`.

Flags override environment variables, which override the config file. Paths in a config file are relative to that file. The lists narrow a profile when both are given. Only the library is filtered: prompts in your own `--dir` directories, and prompts added while the server runs, are always served. An own prompt with a library prompt's id replaces it.

See what there is to choose, and what a choice serves:

```bash
mcp-prompts catalog                                   # groups, with plain/template counts, tags and ids
mcp-prompts catalog --prompts none --templates mia-car --json
```

Then install it in any of these forms. `mcp-prompts config` with the same options prints all four, ready to paste:

```bash
# Command
claude mcp add -s user mcp-prompts -- mcp-prompts --prompts none --templates mia-car,openclaw --expose tools,prompts --read-only
```

The same in a client config (`.mcp.json`, `claude_desktop_config.json`, Cursor and others):

```json
{
  "mcpServers": {
    "mcp-prompts": {
      "command": "mcp-prompts",
      "args": ["--prompts", "none", "--templates", "mia-car,openclaw", "--expose", "tools,prompts", "--read-only"]
    }
  }
}
```

```bash
# Dedicated config file (see examples/mcp-prompts.config.json), referenced from any client
mcp-prompts --config /absolute/path/to/mcp-prompts.json

# Docker: the mcp tag is the stdio server; options go after the image name or in the environment
docker run --rm -i ghcr.io/sparesparrow/mcp-prompts:mcp --prompts none --templates mia-car --expose tools,prompts
docker run --rm -i -e MCP_PROMPTS_PROFILE=mia-vehicle ghcr.io/sparesparrow/mcp-prompts:mcp

# URL, against a server started with mcp-prompts-http (see HTTP Mode)
claude mcp add -s user --transport http mcp-prompts "http://localhost:3003/mcp?prompts=none&templates=mia-car,openclaw&expose=tools,prompts&readOnly=true"
```

A URL chooses from what that server serves. It can narrow the server's selection and turn read-only on, but it cannot widen the selection, turn read-only off, or name directories. Mistyped options, and a profile the library does not have, stop the server with exit code 2, and a URL with them gets HTTP 400. An entry that matches nothing, or matches only the other list (`--prompts mia-car` when mia-car holds only templates), is logged as a warning.

### Export prompts as Agent Skills

`mcp-prompts export --skills <dir>` writes what the options select as Agent Skills
(`<dir>/<name>/SKILL.md`, valid against the [specification](https://agentskills.io/specification)),
for Claude Code, Codex, opencode and other CLIs that read skills. A template's variables become a
Parameters section. A `--dir` that holds skill folders is served as prompts, so an export read
back gives the same prompts, and skills written by hand are served too.

```bash
mcp-prompts export --skills ~/.agent-rules/skills --profile android-automation
mcp-prompts --dir ~/.claude/skills            # skills as prompts
```

[docs/11-agent-skills.md](docs/11-agent-skills.md) describes the mapping, and
`contrib/agent-rules/sync.sh`, which links one `AGENTS.md` and one `skills/` folder into every
CLI's place instead of copying them.

### Build from source

To run unreleased changes:

```bash
pnpm install
pnpm build
node dist/mcp-server-standalone.js    # or: pnpm start
```

and point your client at that file:

```json
{
  "mcpServers": {
    "mcp-prompts": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-prompts/dist/mcp-server-standalone.js"],
      "env": { "PROMPTS_DIR": "/absolute/path/to/mcp-prompts/data/prompts" }
    }
  }
}
```

### 3. Use in Claude

Ask Claude:
- "List all prompts tagged with orchestration"
- "Get the claudepy-esp32-android-bridge-workflow prompt"
- "Apply the claudepy-esp32-android-bridge-workflow template with esp32_firmware_path set to ./firmware"
- "Add a prompt for Python FastAPI best practices"

Prompts added or changed through `add_prompt` / `update_prompt` live in memory and are lost when the server restarts, unless the server has a state directory: with `--state-dir ~/.local/share/mcp-prompts` each change is saved there as a JSON file and loaded at the next start. Every MCP client on a machine starts its own server; pointed at the same directory they see each other's changes without a restart. `get_stats` says which applies (`"storage": "file"`, `"postgres"` or `"memory"`). Several servers can instead save to one Postgres database: set `MCP_PROMPTS_STORAGE=postgres`, `DATABASE_URL` and `MCP_PROMPTS_OWNER` (see [deploy/README.md](deploy/README.md#save-changes-to-postgres-optional)). A prompt that belongs in the bundled library is a JSON file under `data/prompts/` with a stable id, added by pull request.

## HTTP Mode

The same prompts are also available as a JSON API, for clients that don't speak MCP:

```bash
pnpm build
PORT=3003 pnpm start:http
# or: mcp-prompts-http, or the default Docker image (port 3003), or: docker compose up -d --wait --build
```

A public read-only instance runs at `https://mcp-prompts.vercel.app` ([Install by URL](#install-by-url-nothing-to-install)). Your own listens on `127.0.0.1` unless `HOST` says otherwise. To reach it from another machine, keep it
inside a Tailscale network, read-only and behind a token: [docs/10, Remote use over Tailscale](docs/10-android-automation.md#remote-use-over-tailscale)
has the settings and the client config.

| Method and path | Does |
|---|---|
| `GET /health`, `/ready`, `/version` | Liveness; readiness and mode (`readOnly`, `auth`, `storage`); package version |
| `GET /v1/prompts?tags=a,b&search=text&category=c&isTemplate=true&limit=20&offset=0` | List prompt summaries, 20 by default and at most 50 (`limit` above 50 is a 400), with `total` and `has_more` |
| `POST /v1/prompts` | Add a prompt (same fields as `add_prompt`) |
| `GET` / `PUT` / `DELETE /v1/prompts/:id` | Read, update or delete one prompt |
| `POST /v1/prompts/:id/apply` | Fill a template: `{ "variables": { ... } }` → `{ "id": "...", "version": 1, "result": "...", "missing": [], "unused": [] }` |
| `GET /v1/stats` | Same counts as `get_stats` |
| `GET /mcp/tools`, `POST /mcp/tools/:name` | Call any MCP tool by name: `{ "arguments": { ... } }` |
| `POST /mcp?…` | MCP itself (Streamable HTTP, stateless), for `claude mcp add --transport http`; the query string chooses a profile, prompts, templates and capabilities (see [Install a profile](#install-a-profile)) |

```bash
curl -s -X POST localhost:3003/v1/prompts/claudepy-esp32-android-bridge-workflow/apply \
  -H 'Content-Type: application/json' -d '{"variables":{"esp32_firmware_path":"./firmware"}}'
```

`mcp-prompts-http` takes the same options as `mcp-prompts` (flags, environment, `--config`); they set what the whole server serves. With `--read-only`, the write routes and tools are left out.
Invalid input answers 400, unknown prompts 404, a taken id 409. Set `CORS_ORIGIN` to allow browser clients.
Changes made over HTTP live in memory, like those made over MCP, unless `--state-dir` is set; the files in `data/prompts` are never rewritten.

Prompts are instructions agents act on, so the server is careful about who may change them:

- `MCP_PROMPTS_AUTH_TOKEN` (or `MCP_PROMPTS_AUTH_TOKEN_FILE`): when set, every request except `/health`, `/ready` and `/version` must send `Authorization: Bearer <token>`.
- Listening beyond loopback (`HOST=0.0.0.0`) with writes enabled and no token is refused at start. Serve read-only, set a token, or set `MCP_PROMPTS_ALLOW_INSECURE=true` behind a proxy that authenticates.
- `MCP_PROMPTS_ALLOWED_HOSTS` and `MCP_PROMPTS_ALLOWED_ORIGINS` list the Host names and browser origins to accept; on loopback only loopback names are.
- The Docker image is read-only unless `MCP_PROMPTS_READ_ONLY=false` is set together with a token.

## Orchestrating Projects

Use the orchestrate script to analyze entire projects:

```bash
./scripts/orchestrate-project.sh ~/projects/mia analyze
./scripts/orchestrate-project.sh ~/projects/esp32-bpm-detector review
```

This automatically:
1. Detects project type
2. Loads appropriate main agent
3. Spawns specialized subagents
4. Runs comprehensive analysis
5. Returns structured results

## MCP Tools

| Tool | Description |
|------|-------------|
| `list_categories` | Start here: the categories this server serves, with the number of prompts and templates in each |
| `list_prompts` | List prompt summaries, filtered by category, tags, kind or a search term, a page at a time (default 20, at most 50, `has_more` and `next_offset` lead to the rest) |
| `get_prompt` | Retrieve a prompt by ID |
| `add_prompt` | Add a new prompt or template |
| `update_prompt` | Modify existing prompt |
| `delete_prompt` | Remove prompt |
| `apply_template` | Fill a template prompt's `{{variables}}`, naming any left unfilled |
| `get_stats` | Repository statistics |

## Prompts Organization

```
data/prompts/
├── main-agents/          # 9 project orchestration templates
│   ├── main_agent_python_backend.json
│   ├── main_agent_cpp_backend.json
│   ├── main_agent_android_app.json
│   ├── main_agent_embedded_iot.json
│   ├── main_agent_web_frontend.json
│   └── ...                # also web backend, DevOps, multiplatform IoT, generic
│
├── subagents/            # architecture, security and test analysts
├── cognitive/            # 7 layers: perception, episodes, semantic, procedures,
│                         #   evaluation, meta, transfer
├── embedded/, cross-platform/, home-automation/, mia-car/, voice-intelligence/
│                         # domain knowledge
├── claudepy-workflows/, openclaw/
│                         # agent workflow and routing prompts
├── learned/              # prompts produced by the learning loop
├── governance/           # evidence review: executor, evaluator, rubric, requirements importer
└── profiles.json         # the profiles: which of the above each kind of work gets
```

## Architecture

Two layers. The full server (`src/mcp/mcp-server.ts`) is hexagonal: the domain in `src/core` (entities,
events, services and the repository and event-bus ports) knows nothing about storage or transport, and
storage adapters plug in behind the ports — file and in-memory in `src/adapters`; the earlier DynamoDB,
S3 and SQS adapters, Lambda handlers and CDK stack are kept in `archive/aws` and `cdk/`. The standalone
server that `pnpm start` and the npm binary run is the small one below: it reads the JSON files in
`PROMPTS_DIR` directly and speaks MCP over stdio.

```
┌──────────────────────────────┐
│   MCP Server (stdio)         │
│   ├── list_prompts           │
│   ├── get_prompt             │
│   ├── add_prompt             │
│   └── ...                    │
├──────────────────────────────┤
│   File Storage               │
│   └── data/prompts/*.json    │
└──────────────────────────────┘

Orchestration:
  orchestrate-project.sh
    ↓ loads prompts
    ↓ builds agent config
    ↓ calls claude CLI
  Actual agent execution
```

## Development

```bash
pnpm install       # Install dependencies
pnpm build         # Build TypeScript
pnpm dev           # Watch mode
pnpm test          # Run tests
pnpm orchestrate   # Test orchestration
pnpm run site      # Rebuild the install page (index.html) from site/; see site/README.md
```

## Enterprise Deployment

For enterprise features (AWS, multi-tenant, payments), see [archive/aws/README.md](archive/aws/README.md).

Most users don't need this - the local MCP server is sufficient.

## License

MIT, see [LICENSE](LICENSE).
