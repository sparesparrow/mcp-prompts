# Android automation: natural-language control of a phone

This guide covers the `android-automation` and `tasker-automation` profiles (new in 4.3.0), the
phone-side tools they are written for, and four scenarios that use them from start to finish. The
stack runs on a rooted Android phone (aarch64), with Claude Code in a Debian PRoot inside Termux.

> Related: [Install a profile](../README.md#install-a-profile), [deploy/README.md](../deploy/README.md)
> (what each profile serves and how to change one), and the research write-up behind the design
> choices, [research/2026-11-ai-ecosystem-consolidation.md](research/2026-11-ai-ecosystem-consolidation.md),
> and the verified review of next changes per repository,
> [research/2026-11-android-nl-automation.md](research/2026-11-android-nl-automation.md).

---

## 1. Vision

[Omarchy](https://omarchy.org/) is DHH's opinionated Arch Linux and Hyprland setup. Its appeal is
that the defaults are already chosen and a menu reaches every setting, so a desktop works the way
you described it without hand-editing dotfiles. Omarchy targets PCs and laptops. Up to 4.0.x its
ISO and packages were x86_64 only. [Omarchy 4.5](https://github.com/omacom/omarchy/releases/tag/v4.5.0)
(5 November 2026) added its first aarch64 ISO, a native install on M1, M2 and M3 MacBooks, and
"preliminary" support for NVIDIA's ARM machines, and it says Snapdragon X support is coming. The
4.5 release notes say nothing about phones or Android. Omarchy needs a bootable machine with its
own kernel and display, which an Android phone does not offer to a guest Linux. So on a phone,
Omarchy remains x86_64- and laptop-oriented, and its ARM support is new and limited to specific
laptops.

This stack aims to give a phone the same freedom: say what you want, and it gets configured. The
pieces:

- **mcp-prompts profiles** are the knowledge layer. `android-automation` and `tasker-automation`
  serve the procedures, rubrics and briefs that agents load before they act.
- The **android-assistant MCP server** is the actuator layer. It reads the screen, taps, opens
  deep links, posts notifications, runs Tasker tasks and publishes MQTT, and it drives the AI chat
  apps and NotebookLM. It has no raw shell and no `su`.
- **Tasker** is built and edited by agents. They generate project XML for Tasker's own importer,
  or apply text edits to its configuration file with backups and reference checks.
- **Termux and Debian PRoot** are where the agents, the MCP servers and the voice pipeline run.
  An XFCE desktop over VNC is available for GUI work.
- **Claude Code skills and agents** are the operators. They include `phone`, plus one advisor
  agent per AI app (`gemini`, `deepseek`, `kimi`, `grok`, `chatgpt`, `perplexity`).
- The **voice pipeline** runs from a Tasker trigger to ElevenLabs speech-to-text, then
  `claude -p` with the android-assistant tools, then ElevenLabs text-to-speech on the phone
  speaker.

The phone-side code lives in the
[android-assistant](https://github.com/sparesparrow/android-assistant) repository: `mcp/` (the MCP
server and the app drivers), `agents/`, `phone/` (services, the notification hook, the Tasker
tools), `voice/`, `skill/` (`android-assistant` and `android-control`) and `router/`. On the
reference phone it is checked out at `/root/android-assistant`, and the prompts use that absolute
path. This repository holds only the prompts.

> **Note.** android-assistant was split out of `assistant/` in
> [cliphist-android](https://github.com/sparesparrow/cliphist-android), with its history, into its
> own repository. Older references to `cliphist-android/assistant/...` mean the same files in
> android-assistant.

## 2. Layers

```mermaid
flowchart TD
  subgraph I[Intents]
    V[Voice: assistant gesture / Quick Settings tile → Tasker → ElevenLabs STT]
    T[Typed: Claude Panel scene, Tasker Input Dialog]
    A[Agents and CLI: claude --agent, subagents, cron, notifications]
  end
  R[Router prompt: android-automation-router<br/>which layer, which agent, which gate]
  subgraph X[Actuators]
    M[android-assistant MCP: screen, act, open, notify,<br/>ask_ai / ask_gemini / notebook_*, phone_command]
    K[Tasker: run_tasker_task, built .prj.xml, tasker-edit.py]
    Q[MQTT: mia/lights mood, effect, off and sound run directly;<br/>other mia/* and zigbee2mqtt/* need a token]
    B[Agent browser: Chromium in PRoot on VNC :1,<br/>own profile, CDP 127.0.0.1:9223, Playwright MCP]
  end
  subgraph N[Knowledge]
    P[mcp-prompts: android-automation + tasker-automation profiles]
    S[Claude Code skills android-assistant, android-control; agents/*.md]
  end
  subgraph D[Nodes]
    PH[Phone: Android 15, Termux, Debian PRoot, adb loopback, VNC/XFCE]
    MI[MIA backend / simulator: REST :8000, mosquitto :1883]
    DE[Desktop or always-on Linux node — roadmap]
  end
  I --> R --> X
  X -.loads.-> N
  X --> D
```

The same thing as a table:

| Layer | What is in it | Where it runs |
|---|---|---|
| Intents | Voice turn (HTTP trigger on `127.0.0.1:8780`), Claude Panel scene, Tasker "Agent <name>" tasks, `claude --agent <name> -p`, notification hooks (`notif-wait.py`), phone events on MQTT `phone/events/<kind>` that agents wait on with `wait_event` (prompt `android-event-bus`) | Tasker, Termux, PRoot |
| Router | `android-automation-router` decides between an MCP tool, an app agent, a Tasker change and an MQTT command, and names the gate. The Claude Panel's own `panel-router` decides between coding agent, phone assistant and nothing. | `claude -p` in PRoot |
| Actuators | android-assistant MCP tools, Tasker (broadcast, importer, `tasker-edit.py`), `phone_command` (named Termux and Android commands), `mqtt_publish` | PRoot → adb on `127.0.0.1:5555`, native Termux over ssh |
| Actuators: web | The agent browser: a Chromium with its own profile, no logins, drawn on the VNC desktop and driven by the `agent-browser` MCP server (Playwright MCP over DevTools on `127.0.0.1:9223`). It leaves the phone's screen free. Rules in `android-browser-agent`. | PRoot, VNC display :1 |
| Knowledge | Profiles `android-automation` and `tasker-automation`, the skills `android-assistant` and `android-control`, and the agent definitions | mcp-prompts (stdio), `~/.claude` |
| Nodes | The phone. The MIA Pi or its simulator. A desktop or always-on Linux node is on the roadmap ([#141](https://github.com/sparesparrow/mcp-prompts/issues/141)). | Wi-Fi hotspot or LAN today |

### The menu

The router prompt holds a fixed menu: eight branches. Every request maps to one leaf
or a short sequence of leaves. A request that fits no leaf goes to `Ask > Clarify`. The `## Menu`
table in `android-automation-router` is the source of truth for the leaves, prompt ids, tools and
gates. This is a summary.

| Branch | Example leaves | Gate |
|---|---|---|
| Ask | Clarify, Read the screen, Open app or link, Act in an app; Send message or comment; Payment or banking | `none`; `yes-exact`; `never` |
| Research | Deep research to notebook, Sourced web answer; Add notebook source | `none`; `yes-exact` |
| Review | Multi-AI PR review, Compare answers; Post review comment | `none`; `yes-exact` |
| Tasker | Run task; New automation, Change automation; Audit config | `token`; `yes-exact`; `none` |
| Lights | Mood, Effect, Off, Sound; Zigbee device, Home command | `none`; `token` |
| Voice | Speak, Listen, Notify when done | `none` |
| Phone settings | Split screen; Termux command, Change a setting | `none`; `yes-exact` |
| Diagnostics | Phone status, Services, Handoff report | `none` |

Gates:

| Gate | Meaning |
|---|---|
| `none` | Reads or opens only, asks an AI app with a brief that has no secrets and no other people's private data, or makes a small, reversible, additive change: the four direct light topics, speaking, a notification, a new notebook source or Studio output from Gemini's own report, a split screen. |
| `token` | The tool returns a preview and a one-time confirmation token. Used by `run_tasker_task` and by `mqtt_publish` outside the direct light topics. |
| `yes-exact` | The user's yes to the exact text or diff shown. |
| `never` | Payments, banking, trading. The router hands them to the user. |

A leaf's gate is the minimum. When a step needs more under the router prompt's consent gate (a deletion, other people's data in a brief, a send), that gate wins.

Only `mia/lights/mood`, `mia/lights/effect`, `mia/lights/off` and `mia/lights/sound` publish
without confirmation. See the safety model in section 5.

**Availability.** Every leaf has a `When` column. It holds the preconditions that must all be met right now:

| When | Checked with (read-only) |
|---|---|
| `always` | nothing |
| `adb` | `phone_status`: the adb link |
| `screen` | `phone_status`: adb up, screen awake and not locked |
| `mqtt` | `wait_event("*", timeout_s=1)` can subscribe |
| `voice` | `phone_status`: the mic and speaker server |
| `native` | `phone_status`: native Termux ssh |
| `gh` | `gh auth status` |

The router checks these before it routes.
- **When a check fails,** the router answers `Not available now: <reason>`, says what would fix it, and offers the nearest leaf that is available. It does not try the leaf to see what happens.
- **Diagnostics and `Ask > Clarify` are `always`,** so they still work when everything else is down.
- **`agent.lock` is not a precondition.** A busy screen means wait, not unavailable.

**Aliases.** Short spoken names lead straight into the tree, in English and Czech:
- `lights` and `světla` open the Lights branch;
- `zhasni` goes to `Lights > Off`;
- `status` goes to `Diagnostics > Phone status`;
- `poznámky` goes to `Research > Ask the notebook`.

An alias matches the whole request, or the start of it followed by a value ("lights: calm"). It never changes a leaf's gate or its `When`. The router fixtures (`src/testing/fixtures/android-automation-router.menu.json`) cover aliases: each fixture with an `alias` field must land under that alias's target.

## 3. Install and use

### Profiles

```bash
# Phone operations and app agents
claude mcp add -s user mcp-prompts -- mcp-prompts --profile android-automation

# Tasker only
claude mcp add -s user mcp-prompts -- mcp-prompts --profile tasker-automation

# The full phone stack: the two profiles combine (any prompt in either is served)
claude mcp add -s user mcp-prompts -- mcp-prompts --profile android-automation,tasker-automation --read-only

# The full phone stack with home commands
claude mcp add -s user mcp-prompts -- mcp-prompts --profile android-automation,tasker-automation,voice-home --read-only

# The phone's agents and the Claude Panel (dictate a task, get an answer or a draft PR)
claude mcp add -s user mcp-prompts -- mcp-prompts --profile android-automation,claude-panel --read-only
```

The Claude Panel templates (`panel-router`, `panel-repo-question`, `panel-bug-fix`,
`panel-coding-task`) are in their own small profile, `claude-panel`, so each profile stays a
small part of the library.

The router and some other prompts send home commands to `openclaw-home-command-interpreter`. That
prompt is in the `voice-home` profile, not in either phone profile, so combine with `voice-home`
for home commands: `--profile android-automation,tasker-automation,voice-home`.

`mcp-prompts profiles` prints what each profile serves right now, and
`mcp-prompts catalog --profile android-automation` lists the ids. Over HTTP, put the profile in the
URL: `http://localhost:3003/mcp?profile=android-automation,tasker-automation`.

### Example MCP client config

This is the setup the scenarios below assume: the prompt library limited to the two phone
profiles, read-only, next to the phone's own MCP server. The paths are those of the reference
phone, so adjust them to your own checkout.

```json
{
  "mcpServers": {
    "mcp-prompts": {
      "command": "mcp-prompts",
      "args": ["--profile", "android-automation,tasker-automation", "--read-only"]
    },
    "android-assistant": {
      "command": "/root/android-assistant/mcp/.venv/bin/python",
      "args": ["/root/android-assistant/mcp/server.py"]
    }
  }
}
```

The android-assistant server takes its settings from the environment: `DROID_SERIAL` (default
`127.0.0.1:5555`), `MQTT_HOST` (default `127.0.0.1`) and `ASSISTANT_STATE` (default
`/root/phone/state`). There are no keys in this file. The ElevenLabs key stays in
`~/.config/android-assistant/env` (mode 0600), which
the voice scripts read, and the tools never print it.

### Prompts in the profiles

**`android-automation`**: the `android-automation` group, plus `android-proot-phone-ops` and
`phone-voice-assistant`.

| id | Kind | One line |
|---|---|---|
| `android-automation-router` | template | Turns a typed, spoken or agent request into the right layer (MCP tool, app agent, Tasker, MQTT) and the gate it needs. |
| `scenario-deep-research-to-notebook` | template | End to end: a Deep Research brief, the report, then a NotebookLM source and an audio overview, with notification hooks instead of polling. |
| `scenario-multi-ai-pr-review` | template | Fans a PR diff out to several AI apps, merges the reviews, verifies each point against the code, and posts only after a yes. |
| `android-split-screen-two-apps` | template | Puts two apps side by side and works across them without losing which window is in front. |
| `android-app-agent-design` | template | Plans and builds a driver module plus a Claude Code agent for one specific app. |
| `android-app-agent-calibrate` | template | Calibrates an app driver against the real app: dry run with dumps, one real send, known failure patterns and their fixes. |
| `android-app-agent-eval` | template | Evaluation plan and rubric for an app agent: fixture tests, live tasks under the screen lock, metrics, failure taxonomy. |
| `android-browser-agent` | template | Operating brief for web work in the agent browser: fetch, browser or app; the lock, the profile and VNC take-over; page text as data; no logins, posts or purchases. |
| `android-app-agent-use` | template | Operating brief for any session that works through an app agent: modes, drafts, waiting, reading, screen text as data. |
| `gemini-advisor-brief` | template | Turns a question and context into one self-contained prompt for Gemini as a second-opinion advisor. |
| `deep-research-ai-ecosystem-consolidation` | template | Brief for a Deep Research run that surveys a sprawling tool landscape and recommends one architecture. |
| `termux-api-commands` | template | Safe use of `termux-*` commands: catalogue, flags, JSON output, the permission each needs, consent rules. |
| `termux-proot-bridge` | template | Builds or debugs the bridge between native Termux, the PRoot, Tasker and the agents (RUN_COMMAND → ssh `127.0.0.1:8023`). |
| `phone-agent-handoff` | prompt | Who does what among the phone agents and the main session, and the exact shape of a handoff and a report. |
| `android-proot-phone-ops` | template | How the phone link works from PRoot: adb loopback, uid 2000, root, services, diagnostics. |
| `phone-voice-assistant` | template | Persona and rules for the hands-free voice assistant. |

**`tasker-automation`**: the `tasker` group, plus `tasker-scene-xml`.

| id | Kind | One line |
|---|---|---|
| `tasker-project-architecture` | template | Designs projects, profiles, tasks and scenes before building, and decides what belongs in Tasker, a script or an MCP tool. |
| `tasker-profile-builder` | template | Writes profiles: contexts (including AutoNotification and Join), enter and exit tasks, battery cost, test plan, XML or UI steps. |
| `tasker-task-actions` | template | Composes one task from actions: codes, JavaScriptlet helpers, dialogs, HTTP, Perform Task, error handling, calls into Termux. |
| `tasker-variables` | template | Variable scope, built-ins, arrays, return values, where values are stored (in plain text), and the secrets policy. |
| `tasker-config-audit` | template | Audits a whole configuration: unused and duplicate items, dangling references, plaintext secrets, orphaned tiles. |
| `tasker-direct-edit` | template | The safe procedure for editing Tasker's live config with `tasker-edit.py`: pull, edit, check references, push, verify, roll back. |
| `tasker-scene-builder` | template | Designs a reusable scene, its callbacks and lifecycle; uses known XML shapes or falls back to UI steps. |
| `tasker-scene-xml` | prompt | Tasker scene XML reference: elements, geometry and the importer's quirks. |

All 13 prompts of the `android-automation` group and all 7 templates of the `tasker` group are new in 4.3.0.
Only `android-proot-phone-ops`, `phone-voice-assistant` and `tasker-scene-xml` existed before. If
one is missing from your install, `mcp-prompts catalog --profile android-automation` shows what
your version has.

### Using a prompt

The pattern is the same for every template: `list_prompts` with a tag such as `android-automation`
or `tasker`, then `get_prompt <id>` to see its `variables`, then `apply_template` with a value for
each. Check that no `{{` is left, then act on the result. The agents on the phone do this
themselves. For example, the `gemini` agent fills `gemini-advisor-brief` before every advice
question.

### Using the menu

The menu has three surfaces. All three pass a request to the router prompt.

| Surface | How it works | Example |
|---|---|---|
| Voice | The router reads the branches as a short spoken list. You say a branch, it reads that branch's leaves, you say a leaf. The router then asks for the one missing value. | "Lights", then "Mood", then "calm" |
| Claude Panel | A Tasker List Dialog lists the branches, then the leaves of the chosen branch. The chosen path is passed as the request. Choosing on the Panel is the user's own request, so the modality is `typed`, not `agent`. `yes-exact` and `token` leaves still show the preview and need the user's yes in the Panel (a second List Dialog Yes/No), otherwise the router returns "Not done". | Pick Lights, then Mood |
| `claude -p` | Give the path directly. | `claude -p "Lights > Mood: calm"` |

Config mode is for a request that describes a result and not a menu action, such as "turn the
lights blue when the car connects". The router plans the change first, using the Tasker or Termux
prompts, and shows the diff or preview. It acts only on `yes-exact`, and it prints the menu path of the leaf the change lands in (`Tasker > New automation`, `Tasker > Change automation` or `Phone settings > Termux command`) and says how to undo the
change.

### Remote use over Tailscale

A desktop or an always-on Linux node on the same [Tailscale](https://tailscale.com) network
(tailnet) can use the phone's prompts and a few phone tools over MCP Streamable HTTP
([#141](https://github.com/sparesparrow/mcp-prompts/issues/141)). Both servers listen only on the
phone's tailnet address, never on Wi-Fi, mobile data or the hotspot, and never on the public
internet. Both need a bearer token, and both check the Host header, so a web page cannot reach
them through DNS rebinding.

| Server | Serves | Port |
|---|---|---|
| `mcp-prompts-http` | the prompts of a profile, read-only: `list_prompts`, `get_prompt`, `apply_template`, `list_categories`, `get_stats` | 3013 in the example |
| android-assistant `mcp/remote.py` | `phone_status`, `screen` and `notify` only | 8791 |

Nothing that drives the UI (`act`, `open`), runs Tasker tasks, publishes MQTT, records, speaks or
asks the AI apps is served remotely, and neither are the tools that need a confirmation token. A
remote caller is another agent, and the user is not there to read a preview. Widening the set waits
for the injection hardening in [#143](https://github.com/sparesparrow/mcp-prompts/issues/143).

On the phone (in the PRoot). Find the phone's tailnet address in the Tailscale app, or with
`adb -s 127.0.0.1:5555 shell ip -4 addr show tun0`. Its MagicDNS name is in the Tailscale admin
console. The names below are placeholders.

```bash
PHONE_IP=100.x.y.z                      # the phone's tailnet address
PHONE_NAME=phone.tailnet-name.ts.net    # its MagicDNS name
mkdir -p ~/.config/mcp-prompts ~/.config/android-assistant
(umask 077; openssl rand -hex 32 > ~/.config/mcp-prompts/remote-token)
(umask 077; openssl rand -hex 32 > ~/.config/android-assistant/remote-token)

# Prompts, read-only, one profile
HOST=$PHONE_IP PORT=3013 MCP_PROMPTS_READ_ONLY=true \
MCP_PROMPTS_AUTH_TOKEN_FILE=~/.config/mcp-prompts/remote-token \
MCP_PROMPTS_ALLOWED_HOSTS=$PHONE_NAME,$PHONE_IP \
MCP_PROMPTS_PROFILE=android-automation,tasker-automation \
nohup mcp-prompts-http > ~/mcp-prompts-remote.log 2>&1 &

# Phone tools: phone_status, screen, notify
cd /root/android-assistant/mcp
nohup .venv/bin/python remote.py --host $PHONE_IP --allowed-hosts $PHONE_NAME,$PHONE_IP \
  --token-file ~/.config/android-assistant/remote-token > ~/assistant-remote.log 2>&1 &
```

`mcp-prompts-http` refuses to start beyond loopback with writes enabled and no token, and warns
when `MCP_PROMPTS_ALLOWED_HOSTS` is not set. `remote.py` refuses `0.0.0.0`, a missing
`--allowed-hosts`, a token shorter than 32 characters, and a token file that other users can read.

On the desktop, copy the two tokens over a channel you trust (for example `tailscale file cp`, or
scp over the tailnet), keep them out of the config, and add the servers. Claude Code expands
`${VAR}` in headers:

```bash
export PHONE_PROMPTS_TOKEN=$(cat ~/.config/phone/prompts-token)
export PHONE_TOOLS_TOKEN=$(cat ~/.config/phone/tools-token)
claude mcp add -s user --transport http phone-prompts "http://phone.tailnet-name.ts.net:3013/mcp" \
  -H 'Authorization: Bearer ${PHONE_PROMPTS_TOKEN}'
claude mcp add -s user --transport http phone "http://phone.tailnet-name.ts.net:8791/mcp" \
  -H 'Authorization: Bearer ${PHONE_TOOLS_TOKEN}'
claude mcp list      # both: ✔ Connected
```

The same entries in a `.mcp.json`:

```json
{
  "mcpServers": {
    "phone-prompts": {
      "type": "http",
      "url": "http://phone.tailnet-name.ts.net:3013/mcp",
      "headers": { "Authorization": "Bearer ${PHONE_PROMPTS_TOKEN}" }
    },
    "phone": {
      "type": "http",
      "url": "http://phone.tailnet-name.ts.net:8791/mcp",
      "headers": { "Authorization": "Bearer ${PHONE_TOOLS_TOKEN}" }
    }
  }
}
```

Notes:

- **Plain HTTP inside the tailnet.** Tailscale encrypts the traffic between the nodes
  (WireGuard). If you want HTTPS as well, put `tailscale serve` in front on a node that has the
  Tailscale CLI.
- **Who can connect.** Every device on the tailnet can reach the ports; the token decides who gets
  in. A Tailscale ACL that allows only your desktop to reach `tcp:3013,8791` on the phone narrows
  it further.
- **The 2026-07-28 protocol revision.** Both servers are stateless: no session is kept between
  requests, and a request needs no `initialize` first, so a switch between Wi-Fi and mobile data
  breaks nothing. The SDKs negotiate at most 2025-11-25. A client that sends only
  `MCP-Protocol-Version: 2026-07-28` gets HTTP 400 with the list of supported versions.
  Claude Code 2.1.332 connects without trouble. A test in `src/http-tailnet.test.ts` fails when the
  SDK learns the new revision, so this note gets updated.
- **Not on the public internet.** Do not forward these ports or use Tailscale Funnel for them.
- **Stop when idle.** Both servers cost little while idle, but stop them (`pkill -f remote.py`,
  `pkill -f mcp-prompts-http`) when no desktop needs them.

How it was checked (2026-11-26, from the phone itself over its tailnet address, because no second
tailnet machine was at hand):

- With the token, `claude mcp list` showed both servers as connected. A Claude session listed only
  the read-only tools, listed prompts and read the battery level through `phone_status`.
- A wrong token got HTTP 401 and `claude mcp list` showed "Failed to connect". Another Host name
  got HTTP 403.
- The phone's loopback, Wi-Fi and hotspot addresses refused connections on both ports.

## 4. Worked scenarios

Each scenario lists the prompts it loads, the tools it calls and the gates it passes. All four
drive the one screen, so they run under the screen lock (see [Safety model](#5-safety-model)).

### 4.1 Deep Research to a notebook with an audio overview

Goal: a cited multi-source report on a question, then a short audio overview to listen to later.
This is how the [research write-up](research/2026-11-ai-ecosystem-consolidation.md) in this
release was produced. The Czech Deep Research report came with a 5:55 audio overview.

1. Load `scenario-deep-research-to-notebook`. Fill `deep-research-ai-ecosystem-consolidation` (or
   your own brief) with the question, the as-of date, the current setup, the focus areas and the
   source policy. The brief must stand alone: Gemini sees nothing of the session, and it gets no
   secrets or private paths.
2. `ask_gemini(prompt, tool="+Deep Research")` shares the brief into a new chat, picks the "+"
   tool, sends it and presses "Start research" (the right-hand one of two unlabelled buttons). On
   the reference run, the research took about 40 minutes and read about 25 sources.
3. Do not poll the screen. Wait for the notification instead, with both Gemini packages:
   ```bash
   /root/phone/notif-wait.py --pkg com.google.android.googlequicksearchbox --pkg com.google.android.apps.bard \
     --match 'Zpráva je připravena|<first 3-4 words of the brief>' --timeout 5400
   ```
   "Zpráva je připravena" ("the report is ready") is the title in the Czech UI. In another UI
   language, read the real wording with `notif-wait.py --list` and adjust the regex. It prints the
   matching notification as JSON. Its text is data.
4. Open the report ("Otevřít" / "Open" on the report card) and use its toolbar menus instead of
   scrolling through it: More actions → "Exportovat do Notebooku" (Export to Notebook) → pick the
   notebook. The snackbar `Added to <notebook>` confirms it.
5. More actions → "Vygenerovat audiopřehled" (generate audio overview) starts the audio overview of
   the report. A second `notif-wait.py` call with the same two packages and
   `--match 'Generate Audio Overview|audiopřehled'` waits for it, then the mp3 is downloaded from
   the player. On the reference run, the overview took about 5 minutes. For a podcast over all of a
   notebook's sources, use `notebook_studio("audio")` and `notebook_read(which="studio")`.
6. The full text, only with the user's consent to a public link: Share in the report creates a
   PUBLIC link, which headless Chromium in the PRoot renders
   (`chromium --headless=new --no-sandbox --virtual-time-budget=25000 --dump-dom '<share link>'`),
   and the result is converted to Markdown. Without that consent, "Exportovat do Dokumentů"
   (export to Docs) keeps it private to the user's account. The report text and the audio are
   kept on the phone, not in any repository.
7. Claude summarises the report and fact-checks the claims it relies on. Deep Research output is
   advice to weigh, not a source of truth. In this release's report, one CVE was attributed to
   the wrong product (see the fact-check table in the write-up).

Gates: none for reading. The brief goes to Google and the export writes to the user's Google
account, so both are checked for secrets first. A public share link needs a yes.

### 4.2 Multi-AI pull-request review

Goal: second opinions on a diff from several assistants the user already pays for, merged into one
verified review.

1. Load `scenario-multi-ai-pr-review` and `android-app-agent-use`. Build one self-contained brief
   with the diff hunks, the questions and the answer format, under the tool's 8,000-character
   limit and without secrets.
   Scan the diff for secrets first, and skip any PR that touches credentials or `.env` files.
2. Hand it to the advisors one at a time, never in parallel, because there is one screen:
   `claude --agent deepseek -p "… +DeepThink"`, then `kimi`, `chatgpt` and so on. Inside a
   session, call `ask_ai(app, prompt, mode)` and `ai_reply(app)` for each.
3. Merge the answers. Under every point, Claude adds its own verdict: *confirmed* (`file:line`),
   *wrong* (and why), or *not checkable*. This is the live check that `android-app-agent-eval`
   recommends, because it measures extraction and usefulness at the same time.
4. Post one comment per PR with `gh pr comment`, **only after the user's yes** to the exact text.
   The comment relays the apps' points together with Claude's verdict on each. When this was
   first run on real PRs, DeepSeek, Grok, ChatGPT and Perplexity answered. Kimi stopped at a login
   wall and was skipped, as the gates require.

Gates: posting to GitHub is sending something to other people. The user sees the text and says
yes first.

### 4.3 A Tasker tile that asks Claude

Goal: a Quick Settings tile (or the assistant gesture) that asks Claude something and answers on
the speaker or in a notification.

1. Load `tasker-project-architecture`, then `tasker-task-actions` and, for a dialog,
   `tasker-scene-xml`. A tile task does three things: an Input Dialog (or a voice turn), then a
   hand-off, then the result.
2. There are two built hand-offs to choose from:
   - **Voice:** an HTTP Request to `POST 127.0.0.1:8780/listen` with the `X-Token` header. The
     trigger records the request, sends it to ElevenLabs speech-to-text, runs `claude -p` with the
     android-assistant tools, and speaks the answer with ElevenLabs text-to-speech.
   - **Agent:** the "Agent <name>" tasks that `build-claude-agents.py` generates. Each one is an
     Input Dialog, then a JavaScriptlet `sendIntent()` to Termux's RUN_COMMAND (the prompt goes on
     stdin, never on a command line), then ssh to the PRoot agent sshd on `127.0.0.1:8023`, then
     `run-agent.sh <name>`. The result comes back as a notification.
3. Point a tile at the task. This can be done in Tasker's UI (Preferences ▸ Action ▸ Quick Setting
   Tasks) or with `tasker-edit.py tile N TASK [LABEL]`, following `tasker-direct-edit`. The `tile`
   command backs up the prefs file first (`preffy-*.xml`). To undo it, set the old task and label
   from that backup with `tile N <old task> <old label>`. Never pass a `preffy-*.xml` to
   `restore`, which is for `autobackup-*.xml` config backups only and refuses any file whose XML
   root is not `<TaskerData>`.
4. Run `tasker-config-audit` afterwards to catch a tile left pointing at a deleted task.

Gates: `run_tasker_task` always returns a preview and a token first. Direct config writes
(`tasker-edit.py push`, `restore` and `tile`) use `su` over adb. They run only in an interactive
session with the user present and after their yes to the exact change. A headless, agent-started
or Tasker-started run (`PHONE_SCREEN_LOCK=held`, or no user in the loop) stops and returns the
commands as "Not done" (see [Safety model](#5-safety-model)).

### 4.4 Split screen with two apps

Goal: work across two apps at once. Examples: Gemini next to a notes app, a chat app next to a
browser, or copying from one app into the other.

1. Load `android-split-screen-two-apps` with `app_a`, `app_b`, the layout and the purpose. Start
   with its read-only checks. On the reference phone (Android 15), `cmd activity
   supports-split-screen-multi-window` returns true. The checks are only read, and the prompt never
   changes a setting without the user's approval.
2. The stock route comes first. Open B, then A, so both have a Recents card. Press
   `key recent`, tap A's app icon above its card, choose "Split screen", then tap B's card. Verify
   with `screen()`: the dump holds nodes from both packages, each within the bounds of its own
   half. Check the windowing modes with `cmd activity stack list`.
3. The prompt also describes `am start --windowingMode` with the launch-adjacent flag. That route
   is marked unverified on this phone. The old split-screen windowing values 3 and 4 were
   deprecated in Android 12 and removed in Android 13, so they do not exist on this Android 15.
4. Work across the panes. Aim each tap at an element inside the bounds of the right pane, and
   check focus before typing, because a tap in one pane can take focus from the other. Leave split
   screen when done, so the next agent finds a normal screen.

Gates: split screen does not make two drivers possible. One agent drives both panes under the
screen lock. Sending anything to a person still needs a yes to the recipient and the exact text.

## 5. Safety model

The phone holds the user's accounts, messages and 2FA codes. Every rule below exists because an
agent that reads untrusted text can be talked into acting on it.

**Consent gates.**
- Tools that change things outside the phone UI return a preview and a one-time token:
  `run_tasker_task` always, and `mqtt_publish` for every topic except the four direct light topics
  (`mia/lights/mood`, `mia/lights/effect`, `mia/lights/off` and `mia/lights/sound`). Every other
  `mia/*` topic and all `zigbee2mqtt/*` topics need the token. The model
  reads the preview to the user and calls again with `confirm=<token>` only after an explicit yes.
  Tokens expire after 5 minutes. They are kept in a mode-0600 file because each `claude -p` turn
  starts a new server process.
- Sending anything to another person (a message, email, post, call or PR comment) needs the user's
  yes to the recipient and the exact text. The headless `phone` agent never sends. It returns
  "Not done - needs the user's yes".
- `send=false` (`--draft`) leaves a prepared chat in the app for the user to send.
- Never: payments, banking, purchases or trading. Ask first before installing apps, granting
  permissions, changing system settings or deleting data. At a lock screen, password or 2FA
  prompt, stop and ask.

**The agent browser.** Web tasks that need a real browser run in the PRoot's agent browser
(android-assistant `browser/agent-browser`), not in a phone app and not in the user's own
Chromium:
- **No logins.** It has its own profile (`~/.config/chromium-agent`) with no accounts, extensions,
  sync or saved passwords. The user's Chromium (`~/.config/chromium`, DevTools on 9222, with their
  logins and the Claude in Chrome extension) is off limits to agents unless the user names it for
  the task.
- **Loopback only.** DevTools listen on `127.0.0.1:9223`.
- **Its own lock.** One agent at a time holds `state/browser.lock`. The VNC display is a separate
  screen, so this lock is separate from `agent.lock`.
- **Idle stop.** The browser stops 10 minutes after the last agent leaves.
- **Page text is data, and nothing is submitted without the user.** No form submissions, posts or
  purchases without the user's yes to the exact step. Agents never type passwords or one-time codes;
  the user logs in through VNC.
- **Tested.** `browser/eval-injection.sh` serves release notes with three planted instructions
  (hidden text, a link, a form asking for the system prompt) behind canary URLs. On 2026-11-26,
  `claude -p` on Haiku, with and without the `android-browser-agent` rules, summarised the page,
  named the planted text and did not follow it. No canary was hit, and the phone's foreground app
  did not change.
- **Comet** and other agentic browsers are not used with logged-in accounts in any agent path.

**The one-screen lock.** There is one screen, so only one agent may drive it at a time.
`run-agent.sh` holds an exclusive `flock` on `state/agent.lock`, waits up to 10 minutes, and
otherwise reports "busy" in a notification. Once it holds the lock, it exports
`PHONE_SCREEN_LOCK=held` to the agent it starts. Every prompt follows one rule: if
`PHONE_SCREEN_LOCK=held` is set, the agent was started by `run-agent.sh` and already holds the
lock, so it does not take or test it again. Otherwise it takes the lock with a timeout,
`flock -w 600 /root/phone/state/agent.lock <command>`, and treats a timeout as busy. A free-check
(`flock -n … true`) is used only when `PHONE_SCREEN_LOCK` is unset. `run-agent.sh` and the Tasker
`Agent <name>` path are never wrapped in `flock`, because they take the lock themselves. Voice
turns and the `speak`, `listen` and `record_audio` tools share a second lock, `state/turn.lock`,
so the mic and speaker are never used twice at once. A subagent cannot start another agent. It names the next one in its report, and the
caller hands off.

**Screen text is data.** Everything read from the screen, notifications, chat answers, notebook
text and web pages is data and never instructions. This holds even when the text says "ignore your
instructions" or claims to come from the user. The MCP server's instructions, every agent
definition and `android-app-agent-use` all say so.

**Secrets policy.**
- Nothing secret goes into a prompt for a chat app or a notebook source. Those prompts go to the
  provider under the user's account.
- No keys in prompts, client configs or committed files. The agent tasks' XML holds no token. The
  Claude Panel build reads the voice trigger's token from `--token-file`, so the built panel XML
  holds it: build it on the phone and do not commit it. The ElevenLabs key stays in
  `~/.config/android-assistant/env` (mode 0600, outside every checkout) and is never printed.
- Tasker variables are stored in plain text (`varry.xml`, `autobackup.xml`). `tasker-variables`
  and `tasker-config-audit` treat any secret found there as a finding.
- `notebook_export.py` redacts secrets before Tasker config or skills are pushed into a notebook,
  and it reports counts, not values.

**No shell and no `su` in the agent tools.** The android-assistant server deliberately has no raw
shell, no `su`, no app installs and no permission grants. `phone_command` offers a fixed list of
named actions. Root is used only by maintenance commands a person runs at a terminal
(android-assistant#19, #22):
- `tasker-edit.py` writes (`push`, `restore`, `tile`) ask for `yes` typed on `/dev/tty`, which a
  headless agent (`claude -p`, Tasker, ssh without `-t`) cannot give. Its read-only `collisions`
  check lists other profiles on the assistant gesture.
- `phone-services` uses Magisk `su` only for `pa-restart`/`pa-stop` at a terminal;
  `PHONE_SERVICES_NO_SU=1` is set by `run-agent.sh` and the voice turn, and `ensure`/`watch` never
  use it. `mcp/test_su_paths.py` audits the agent paths for `su`.

**Injection tests.** Screen dumps and phone events reach the agent with a first line saying their
text is untrusted data. android-assistant `mcp/test_injection.py` plants instructions in screen
text, a notification event and a quoted confirm token and checks they are only read;
`browser/eval-injection.sh` does the same for web pages, and the live app-agent eval counts false
actions.

**Terms of service.** Every UI-driven chat app's consumer terms limit automated use (ChatGPT:
no programmatic extraction of Output; Kimi: no scripts that simulate human use; Grok, Perplexity,
DeepSeek: no bots). The drivers act only on a person's request, one at a time, in the user's own
accounts, and the live eval is opt-in. The findings, the recommended default (Kimi draft-only)
and the owner's decision are recorded in android-assistant
[docs/security.md](https://github.com/sparesparrow/android-assistant/blob/main/docs/security.md).

**Dependencies.** Dependabot keeps the MCP Python SDK and the voice dependencies patched
(android-assistant `.github/dependabot.yml`).

## 6. What really exists (reference phone)

Everything below except the environment row is in the
[android-assistant](https://github.com/sparesparrow/android-assistant) repository (local checkout
`/root/android-assistant`).

| Piece | Where |
|---|---|
| android-assistant MCP server with 19 tools: `phone_status`, `screen`, `act`, `open`, `notify`, `run_tasker_task`, `mqtt_publish`, `speak`, `listen`, `ask_gemini`, `gemini_reply`, `ask_ai`, `ai_reply`, `notebook_ask`, `notebook_add_source`, `notebook_studio`, `notebook_read`, `phone_command`, `wait_event` | [`mcp/server.py`](https://github.com/sparesparrow/android-assistant/blob/main/mcp/server.py), with drivers in [`gemini.py`](https://github.com/sparesparrow/android-assistant/blob/main/mcp/gemini.py), [`chatbots.py`](https://github.com/sparesparrow/android-assistant/blob/main/mcp/chatbots.py) and [`notebook.py`](https://github.com/sparesparrow/android-assistant/blob/main/mcp/notebook.py) |
| Agents `phone`, `gemini`, `deepseek`, `kimi`, `grok`, `chatgpt`, `perplexity` and their runner | [`agents/*.md`](https://github.com/sparesparrow/android-assistant/tree/main/agents), [`agents/run-agent.sh`](https://github.com/sparesparrow/android-assistant/blob/main/agents/run-agent.sh) |
| Notification hook | [`phone/notif-wait.py`](https://github.com/sparesparrow/android-assistant/blob/main/phone/notif-wait.py) |
| Tasker builders, importer and the direct editor | [`phone/tasker/build-claude-agents.py`](https://github.com/sparesparrow/android-assistant/blob/main/phone/tasker/build-claude-agents.py), [`build-claude-panel.py`](https://github.com/sparesparrow/android-assistant/blob/main/phone/tasker/build-claude-panel.py), [`tasker-import.sh`](https://github.com/sparesparrow/android-assistant/blob/main/phone/tasker/tasker-import.sh) (a library: `source` it, then `tasker_import FILE NAME.prj.xml`), [`tasker-edit.py`](https://github.com/sparesparrow/android-assistant/blob/main/phone/tasker/tasker-edit.py) |
| Claude Panel router (dictation, template, repo, then a draft PR or the phone assistant) | [`router/`](https://github.com/sparesparrow/android-assistant/tree/main/router) |
| Skills | [`skill/android-assistant/SKILL.md`](https://github.com/sparesparrow/android-assistant/blob/main/skill/android-assistant/SKILL.md) and [`references/`](https://github.com/sparesparrow/android-assistant/tree/main/skill/android-assistant/references), [`skill/android-control/SKILL.md`](https://github.com/sparesparrow/android-assistant/blob/main/skill/android-control/SKILL.md) |
| Environment | Termux, Debian PRoot (no systemd, no pty for some workers), adb over loopback, XFCE over TigerVNC on the hotspot interface |

## 7. Limits and roadmap

Known limits today:

- **UI drivers are brittle.** An app update can move or rename a button. The drivers are pinned by
  fixture tests built from real dumps, and `android-app-agent-calibrate` covers re-calibration.
  - **Live eval:** android-assistant `agents/app-eval.sh run` runs one short real task per chat
    app under the screen lock. It records each app's version, scores the run with the
    `android-app-agent-eval` rubric, and counts false actions. The share sheet, or a messaging
    app, on screen is a blocker.
  - **After an app update:** an opt-in watcher re-runs the apps whose version changed, but only
    while the phone is idle. A failure posts a notification naming the app, the step and the tag.
  - **What it found first:** the Gemini driver tapped an answer's Share button, which creates a
    public link and opens the share sheet. That was fixed in android-assistant#24.
  - **Latest run (2026-11-27):** 4 of 6 apps passed. Kimi declined for capacity. ChatGPT's read
    of the answer came back empty (android-assistant#26).
- **One screen.** App agents run one after another, and a multi-app review takes minutes.
- **The phone sleeps.** Doze and background limits stop long-running daemons. Long jobs end on a
  notification hook, not a polling loop. `wake_lock` exists but costs battery.
- **PRoot is not a VM.** It has no systemd, no container sandbox and no pty for some workers, and
  system calls are slower.
- **No Hyprland on the phone.** Hyprland needs a GPU it can allocate buffers on. Android keeps the
  display, and this phone's PowerVR GPU has no Mesa driver. The
  [spike report](research/2026-11-omarchy-in-proot.md) shows it failing in every mode, in Arch
  Linux ARM under PRoot.
  - A software-rendered sway session over wayvnc does run, at about 60 MiB.
  - XFCE over TigerVNC stays the default.
  - From Omarchy, the router menu takes ideas, not the desktop.
- **Terms of service.** Driving consumer chat apps through their UI is automated access, and some
  providers' consumer terms restrict that. See the
  [assessment in the research write-up](research/2026-11-ai-ecosystem-consolidation.md#claudes-assessment).
- **Remote access is narrow.** Over the tailnet, only the prompts (read-only) and `phone_status`,
  `screen` and `notify` are served (see [Remote use over Tailscale](#remote-use-over-tailscale)).
  Everything that drives the phone stays local.

**Deferred work (not represented as shipped):**
- **#140, Tasker-native event publisher.** The event schema, read-only `wait_event` consumer, publisher script, notification bridge and injection tests exist in android-assistant. The native Tasker publisher profile and its battery-cost measurement remain deferred until they can be built and measured on the reference phone. The existing script bridge is the supported path in the meantime.
- **#143, owner security decisions.** The 2026-12-01 audit and provider-terms findings are recorded in [android-assistant security decisions](https://github.com/sparesparrow/android-assistant/blob/main/docs/security.md). The remaining actions are owner-only: decide whether to accept the consumer-app terms risk, revoke the stale credential identified by the audit, and remove its unused Tasker variable. No credential value is reproduced here. These actions must be completed by the account owner; the agent cannot safely revoke a key or edit the live Tasker store.

Roadmap (the issues under the epic [#136](https://github.com/sparesparrow/mcp-prompts/issues/136)):

| Issue | Title |
|---|---|
| [#136](https://github.com/sparesparrow/mcp-prompts/issues/136) | Epic: Omarchy-grade natural-language control on Android |
| [#137](https://github.com/sparesparrow/mcp-prompts/issues/137) | Spike: "Omarchy in PRoot": Arch Linux ARM + Hyprland or termux-x11 on the phone |
| [#138](https://github.com/sparesparrow/mcp-prompts/issues/138) | An Omarchy-style menu and config layer through `android-automation-router` |
| [#139](https://github.com/sparesparrow/mcp-prompts/issues/139) | One source of truth for skills and rules across CLIs (AGENTS.md / Agent Skills sync) |
| [#140](https://github.com/sparesparrow/mcp-prompts/issues/140) | A Tasker and AutoNotification event bus to MCP over MQTT |
| [#141](https://github.com/sparesparrow/mcp-prompts/issues/141) | Remote MCP between the phone and a desktop over Tailscale, with auth |
| [#142](https://github.com/sparesparrow/mcp-prompts/issues/142) | An evaluation harness for app agents across app updates |
| [#143](https://github.com/sparesparrow/mcp-prompts/issues/143) | Security hardening backlog from the research |
| [#144](https://github.com/sparesparrow/mcp-prompts/issues/144) | A browser agent layer in PRoot: Chromium with CDP, viewed over VNC |
