# Context-matched prompts: a Claude Code mod

Status: approved. Date: 2026-12-23.

## Intent

Today an install picks its profiles once, so every conversation sees the same prompts. The install
should instead hold the whole library, and each conversation should see the prompts that fit the
repository and the request.

This is the first of three pieces. The others get their own designs, in this order: per-agent
limits, then an agent that evaluates and improves stored prompts.

## Goals

- `list_prompts` returns only prompts that fit the current repository and request.
- Nothing outside the repository's allowed set can be fetched or applied.
- The model is told which stored prompts fit, without being asked.
- `checkpoint-review` stays reachable in every session.

## Non-goals

- Changes to the server, its tools or the library.
- Other MCP clients. They keep install-time profiles.
- Per-agent allowlists. Subagents get the session's allowed set.
- Usage logging, evaluation and prompt editing.

## Anti-goals

- A wrong guess hides `checkpoint-review`, or leaves a session with no prompts.
- A failure in the mod blocks the person's prompt.
- This is presented as a security boundary. It filters for relevance only.

## Approaches

| Approach | How it decides | Trade-off |
|---|---|---|
| A. Rules only | Repository files and keywords map to profiles | Free and testable; misses other wording |
| B. Classifier only | A small model call labels each prompt | Handles paraphrase; costs a call, can drift |
| C. Hybrid | The repository sets an allowed set; the classifier picks within it | More to build; a wrong guess stays inside the allowed set |

Chosen: **C** (the person's pick).

## Design

The mod lives in `plugin/`, beside the existing command hooks.

### 1. Allowed set, once per session

The first source that yields anything wins:

1. A new plugin setting, `profiles`, set by the person.
2. Profiles the repository declares: `--profile` or `MCP_PROMPTS_PROFILE` in its `.mcp.json`.
3. Rules on the repository: any code project gives `software-dev` and `agent-workflow`;
   PlatformIO, Arduino or Android build files add `embedded-iot`; an available `liberty-citations`
   skill adds `liberty-citations`.

`agent-workflow` is always added. Domains the rules cannot see (MIA car, voice and home, phone,
Tasker, panel) need source 1 or 2.

### 2. Match, on each prompt

- Core: `agent-workflow`, always visible.
- The classifier (`$.model.classify`, the small default model) picks one label from the other
  allowed profiles plus `none`. It gets each profile's name and description.
- Visible = core plus the pick.
- `none`, no answer or an error: keep the previous pick. With no previous pick, show the whole
  allowed set.
- Slash commands and prompts the person does not see are not classified.
- When the pick changes, the mod adds one line of context naming the profile and its prompt ids.

One label means a request spanning two domains gets only one of them. Accepted for now.

### 3. Apply, on tool calls

- `list_prompts`: return the visible prompts only, with `total`, `has_more` and `next_offset`
  computed after filtering. The caller's own filters still apply.
- `get_prompt` and `apply_template`: deny ids outside the **allowed** set (not merely outside the
  current pick), saying how to widen it.
- `list_categories` and `get_stats` are unchanged, so their counts can exceed what is listed.
- The person's own prompts (extra folders, added at run time) are never filtered, as with server
  profiles.

The mod acts on the plugin's own server and on a server named `mcp-prompts`. If that server was
started with `--profile`, the mod can only narrow what it serves.

### Failure and off switch

If membership cannot be read or the mod errors, calls pass through unfiltered and the mod says so
once. A setting, `matching: off`, turns it off.

## Success

- A set of at least 20 sample requests, English and Czech, each with its expected profile. At
  least 16 are classified as expected, run by hand against the real model.
- Automated tests cover the allowed-set rules, pagination after filtering, denial outside the
  allowed set, `checkpoint-review` always visible, and pass-through on failure.
- One real session in this repository shows a shorter `list_prompts` than the unfiltered one.

## Left to the builder

- How to learn each profile's prompt ids. `mcp-prompts catalog --profile <name> --json` exists.
  Reuse it rather than re-implementing selection rules.
- Exact file detection rules and the wording of the context line and denial.

## To verify first

- That one `hooks/hooks.json` can hold both the current command hooks and `modules`.
- That a mod can answer an MCP tool call with its own result in the shape clients expect.
- How an added-at-run-time prompt can be told apart from a library prompt.

If any of these fails, stop and revise this design.

## Changes made while building (not yet approved)

- Source 2 also reads `?profile=` from a server's `url`. A repository whose server narrows with
  `prompts` or `templates` is left unfiltered, so ids it asked for are never refused.
- The classifier call is limited to 3 seconds and the first 4,000 characters. A call during the
  catalog load waits at most 5 seconds, then passes through.
- A failed load is retried once. A persistent failure gives two notices, and a slow load none.
- Project rules look at both the repository root and the session root, with more marker files.
