# AGENTS.md

Agent guidance for this repository that is not tied to one tool. Commands, architecture and security rules are in `CLAUDE.md`.

## Prompts for work in this repo

`.mcp.json` installs the `mcp-prompts` server with profiles `software-dev,agent-workflow,learning-loop`. The server is the global `@sparesparrow/mcp-prompts` package (>= 4.5.0, where the `sdlc` templates are in `software-dev`, `agent-workflow` and the retro also in `learning-loop`). `mcp-prompts profiles` lists the profiles; `mcp-prompts catalog --profile <a,b>` shows exactly what an install serves. Profiles are views: a profile only hides prompts, it never copies them.

| When | Prompt | Notes |
|---|---|---|
| Starting a change | `sdlc-slice-brief` | one slice, with its acceptance checks |
| Before opening or updating a PR | `checkpoint-review` (trigger `pull-request`), `pr-description` | |
| Reviewing a PR | `sdlc-review-brief`, `code-review-checklist` | for a subagent reviewer |
| Before merging | `sdlc-local-gate` | |
| After every merged PR | `sdlc-retro` | apply at most three edits; "nothing to change" is a valid result |
| Looking back over a cycle | `learning-cycle-report` | |

Library prompts are never written from an agent session: a new or changed prompt in `data/prompts` goes through a pull request. To try one first, `add_prompt` on a server started without `--read-only` keeps it in memory only.

## Choosing a profile for another project

| Kind of work | `--profile` |
|---|---|
| Any code project | `software-dev,agent-workflow` |
| Firmware, Raspberry Pi, Android build/test, MIA repo | `embedded-iot,agent-workflow` |
| The MIA car at run time | `mia-vehicle` |
| Phone control, Tasker, Claude Panel | `android-phone,agent-workflow` (+ `claude-panel`) |
| Voice commands, home automation | `voice-home` |
| Czech libertarian writing | `liberty-citations` |
| The self-improvement loop | `learning-loop` |
