# Context-Matched Prompts Mod Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code mod in `plugin/` that lists only the prompts fitting the repository and the request.

**Architecture:** A hooks module works out an allowed set of profiles once per session, picks one of them per prompt with `$.model.classify`, and rewrites `list_prompts` results. Logic lives in small pure files; `register.ts` only wires them to events.

**Tech Stack:** TypeScript, Claude Code mod API (2.1.356), `claude plugin test`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-context-matched-prompts-mod-design.md`

## Global Constraints

- No changes to the server, its tools or the library (`src/*.ts` other than tests, `data/prompts`).
- `agent-workflow` is always allowed and always visible; `checkpoint-review` is never hidden.
- Deny `get_prompt` / `apply_template` only for library ids outside the **allowed** set.
- The person's own prompts are never filtered.
- Any failure passes the call through unfiltered and is reported once. It never blocks a prompt.
- Setting `matching: off` turns the mod off.
- It is a relevance filter; no wording may call it a security control.

## Verified on 2026-12-23 (scratch plugin)

- One `hooks/hooks.json` holds the command hooks and `modules`; `claude plugin validate` passes.
- A `tool.call` hook can call `next` twice with different `offset`, and answer with `{ result: <JSON string> }`, which the model reads.
- `catalog --json` returns `served: [{ id, source, group? }]`; `source` separates library prompts from others.
- `claude plugin test` runs `*.test.ts`; engine calls are mocked with `on('<noun>.<method>', () => ({ value }))`; extensionless relative imports load.
- Installed plugins' hooks modules sit behind a Claude Code rollout switch. Where it is off, nothing is filtered.

## Review Focus

- A directory with no manifest and no setting: only `agent-workflow` is listed, not an empty list.
- A short follow-up ("yes, do it"): the previous pick stays.
- `npx` cannot fetch the catalog (offline, missing token): lists come through unfiltered, one notice.
- The person's own prompt reuses a library id: it stays listed.
- A caller's `offset` beyond the filtered total: empty page, `has_more` false, no error.

## Files

All new files are in `plugin/hooks/matching/`.

| File | Responsibility |
|---|---|
| `allowed.ts` | Which profiles this session allows |
| `pick.ts` | Which of them a prompt gets |
| `page.ts` | Filtering and re-paging `list_prompts` |
| `membership.ts` | Prompt ids per profile, from the catalog command |
| `register.ts` | Events, state, failure handling, eval command |
| `*.test.ts`, `samples.json` | Tests and classifier samples |

Tests stay here because `tsconfig.json` has `rootDir: ./src`, so vitest tests cannot import these files. CI has no `claude` binary, so `pnpm run test:mod` runs locally only.

---

### Task 1: Allowed set

**Files:** Create `plugin/hooks/matching/allowed.ts`, `allowed.test.ts`. Modify `package.json` (script `"test:mod": "claude plugin test plugin"`).

**Produces:**
- `type RepoFacts = { rootFiles: string[]; hasAndroidManifest: boolean; mcpJson?: string; commandNames: string[] }`
- `allowedProfiles(setting: string | undefined, facts: RepoFacts, known: string[]): string[]`: unique, `agent-workflow` first.

Order: `setting` (comma-separated); else profiles declared by any `.mcp.json` server whose command or args mention `mcp-prompts` (`--profile a,b`, `--profile=a,b`, `env.MCP_PROMPTS_PROFILE`); else rules. Names not in `known` are dropped; a source left empty falls through.

Rules: a manifest (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `CMakeLists.txt`, `pom.xml`, `Makefile`, `conanfile.py`, or an embedded file) adds `software-dev`. Embedded files (`platformio.ini`, `*.ino`, `build.gradle`, `build.gradle.kts`, `AndroidManifest.xml`) add `embedded-iot`. A command name ending `liberty-citations` adds `liberty-citations`.

- [ ] **Step 1: Write the failing tests**

```ts
const known = ['software-dev','agent-workflow','embedded-iot','liberty-citations','learning-loop']
const none = { rootFiles: [], hasAndroidManifest: false, commandNames: [] }
expect(allowedProfiles(undefined, none, known)).toEqual(['agent-workflow'])
expect(allowedProfiles(undefined, { ...none, rootFiles: ['platformio.ini'] }, known))
  .toEqual(['agent-workflow','software-dev','embedded-iot'])
expect(allowedProfiles('learning-loop', { ...none, rootFiles: ['package.json'] }, known))
  .toEqual(['agent-workflow','learning-loop'])
const mcpJson = '{"mcpServers":{"mcp-prompts":{"command":"node","args":["dist/mcp-server-standalone.js","--profile","software-dev,learning-loop"]}}}'
expect(allowedProfiles(undefined, { ...none, mcpJson }, known))
  .toEqual(['agent-workflow','software-dev','learning-loop'])
expect(allowedProfiles('typo', { ...none, mcpJson: '{not json' }, known)).toEqual(['agent-workflow'])
expect(allowedProfiles(undefined, { ...none, commandNames: ['liberty-citations:liberty-citations'] }, known))
  .toEqual(['agent-workflow','liberty-citations'])
```

- [ ] **Step 2:** `pnpm run test:mod` — FAIL, `./allowed` not found.
- [ ] **Step 3:** Implement `allowedProfiles`.
- [ ] **Step 4:** `pnpm run test:mod` — PASS.
- [ ] **Step 5:** Commit `feat(plugin): work out the profiles a repository allows`.

### Task 2: Pick per prompt

**Files:** Create `pick.ts`, `pick.test.ts`.

**Produces:**
- `type Profile = { name: string; description: string }`
- `pickProfile(text: string, allowed: Profile[], previous: string | undefined, classify: (text: string, labels: string[]) => Promise<string | undefined>): Promise<string | undefined>`
- `visibleProfiles(allowed: string[], pick: string | undefined): string[]`: `['agent-workflow', pick]`, or all of `allowed` when `pick` is undefined.

Labels are `"<name>: <description>"` for each allowed profile except `agent-workflow`, plus `"none"`. No such profile: do not call `classify`. `none`, `undefined` or a rejection returns `previous`.

- [ ] **Step 1: Write the failing tests**, with `allowed` = agent-workflow, software-dev, embedded-iot and a fake `classify`:
  - answers the `embedded-iot: …` label → `'embedded-iot'`
  - answers `'none'`, previous `'software-dev'` → `'software-dev'`
  - rejects, previous `undefined` → `undefined`
  - only agent-workflow allowed → `classify` not called
  - `visibleProfiles(['agent-workflow','software-dev'], undefined)` equals the input
- [ ] **Step 2:** `pnpm run test:mod` — FAIL.
- [ ] **Step 3:** Implement both.
- [ ] **Step 4:** `pnpm run test:mod` — PASS.
- [ ] **Step 5:** Commit `feat(plugin): pick a profile for each prompt`.

### Task 3: Filtered pages

**Files:** Create `page.ts`, `page.test.ts`.

**Produces:**
- `type Summary = { id: string } & Record<string, unknown>`
- `filteredPage(fetch: (limit: number, offset: number) => Promise<{ prompts: Summary[]; has_more: boolean }>, hidden: Set<string>, limit = 20, offset = 0): Promise<{ total: number; count: number; offset: number; limit: number; has_more: boolean; next_offset?: number; prompts: Summary[] }>`

`fetch` is called with limit 50 until `has_more` is false.

- [ ] **Step 1: Write the failing tests** over 120 fake ids `p0`…`p119`, even ones hidden:
  - default call: `total` 60, `count` 20, first id `p1`, `next_offset` 20; `fetch` offsets `[0,50,100]`
  - `limit` 50, `offset` 50: `count` 10, `has_more` false, no `next_offset`
  - `offset` 200: `prompts` `[]`, `has_more` false
- [ ] **Step 2:** `pnpm run test:mod` — FAIL.
- [ ] **Step 3:** Implement `filteredPage`.
- [ ] **Step 4:** `pnpm run test:mod` — PASS.
- [ ] **Step 5:** Commit `feat(plugin): filter and re-page list_prompts`.

### Task 4: Membership

**Files:** Create `membership.ts`, `membership.test.ts`. Modify `src/plugin.test.ts`.

**Produces:**
- `const PACKAGE = '@sparesparrow/mcp-prompts@4.5.1'`
- `type Run = (args: string[]) => Promise<string>` (stdout of `mcp-prompts <args>`; rejects on non-zero exit)
- `knownProfiles(run: Run): Promise<Profile[]>` from `profiles --json` (`profiles[].name`, `.description`)
- `membership(run: Run, allowed: string[]): Promise<{ library: Set<string>; byProfile: Map<string, Set<string>> }>`

`library` is the `served` ids with `source === 'library'` from `catalog --json`; `byProfile` the same from `catalog --profile <name> --json`. So an own prompt that reuses a library id is in neither.

- [ ] **Step 1: Write the failing tests** with a fake `run`: a served entry with `source: 'dir'` is in no set; two allowed profiles make exactly three `catalog` runs; a rejecting `run` rejects `membership`. In `src/plugin.test.ts`, add `pins the same package in the matching mod as in .mcp.json`: the text of `membership.ts` contains the `@sparesparrow/mcp-prompts@…` argument of `plugin/.mcp.json`.
- [ ] **Step 2:** `pnpm run test:mod` and `pnpm test src/plugin.test.ts` — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Both commands PASS.
- [ ] **Step 5:** Commit `feat(plugin): read profile membership from the catalog command`.

### Task 5: Wire the mod

**Files:** Create `register.ts`, `register.test.ts`. Modify `plugin/hooks/hooks.json` (`"modules": ["./matching/register.ts"]`), `plugin/.claude-plugin/plugin.json` (`userConfig.profiles`: string, default `""`; `userConfig.matching`: options `on`, `off`, default `on`).

**Consumes:** everything above. **Produces:** `register: Register`.

- `run`: `$.process.run(['npx','-y','--package',PACKAGE,'mcp-prompts',...args], …)` with a 30 s timeout and the same environment `plugin/.mcp.json` gives the server (npmrc under `$.plugin.root`, token, extra dirs, catalog URL).
- Session facts load once, on first use (`session.start`, `prompt.submit` or `tool.call`), because a hooks module can load after the session starts. `RepoFacts` comes from `$.session.root()`, `$.fs` and `$.command.list()`.
- `prompt.submit`: skip when `e.command` or `e.isMeta`. When the pick changes, append to `e.context`: `Stored prompts that fit this request (profile <pick>): <ids>. Use get_prompt or apply_template.`
- `tool.call`, tools matching `^mcp__(plugin_mcp-prompts_prompts|mcp-prompts)__(list_prompts|get_prompt|apply_template)$`. `list_prompts`: `filteredPage` over `next({ ...e, limit, offset })`, answered as `{ result: JSON.stringify(page) }`; a result that is an error or not JSON is returned as it came. Hidden = `library` minus visible ids, minus `checkpoint-review`. With `e.agentId`, visible = all allowed.
- Deny text: `"<id>" is outside the prompts this repository allows (<profiles>). Set the plugin's "profiles" setting to include its profile.`
- Every hook has a `.catch` that passes through (`next(e)`); the first failure calls `$.ui.toast('Prompt matching is off for this call: <reason>')`, once per session.

- [ ] **Step 1: Write the failing tests** (mock `session.root`, `fs.list`, `fs.exists`, `fs.read`, `command.list`, `process.run`, `model.classify`, `ui.toast`, and the `tool.call` beneath):
  - `list_prompts` returns only agent-workflow and picked-profile ids
  - `get_prompt` of an allowed but unpicked id passes; of a disallowed id returns `deny`
  - `checkpoint-review` is listed even when the catalog omits it from agent-workflow
  - with `agentId`, every allowed id is listed
  - `process.run` exits 1: result unchanged, one toast across two calls
  - option `matching: 'off'`: result unchanged, `process.run` never called
  - `prompt.submit` adds one context line on a changed pick and none on the same pick
- [ ] **Step 2:** `pnpm run test:mod` — FAIL.
- [ ] **Step 3:** Implement `register`.
- [ ] **Step 4:** `pnpm run test:mod`, `claude plugin validate plugin`, `pnpm test` — all pass; validate lists no "gating hook without .catch".
- [ ] **Step 5:** Commit `feat(plugin): list prompts that fit the repository and request`.

### Task 6: Prove it on a real model

**Files:** Create `samples.json`. Modify `register.ts`, `register.test.ts`, `README.md` (plugin section).

`samples.json`: at least 20 `{ "text", "expect" }`, at least 8 in Czech, covering every profile and `none`. Command `match-eval` classifies each against all profiles and returns `<hits>/<total>` and the misses.

- [ ] **Step 1: Write the failing test:** with `classify` always answering `none`, `match-eval` reports as hits exactly the samples that expect `none`.
- [ ] **Step 2:** `pnpm run test:mod` — FAIL.
- [ ] **Step 3:** Implement the command and write the samples.
- [ ] **Step 4:** `pnpm run test:mod` — PASS.
- [ ] **Step 5:** Run `claude -p "/match-eval" --plugin-dir plugin`. Expected: at least 16 of 20 (80 %). Below that, report the misses to the person and stop.
- [ ] **Step 6:** In a session in this repository, call `list_prompts` with `matching` on and off; record both totals in the pull request. Expected: the first is smaller.
- [ ] **Step 7:** Document the two settings and the limits (Claude Code only, relevance filter, one extra profile per request) in `README.md`.
- [ ] **Step 8:** Commit `docs(plugin): context-matched prompts`.
