# CLAUDE.md

Guidance for Claude Code in this repository. The rules shared with other agents are in `AGENTS.md`, imported at the end of this file.

## Session setup

`.mcp.json` runs `dist/mcp-server-standalone.js`, so run `pnpm run build` before starting a session.

## Checkpoints

Before compacting or when the context is nearly full, before opening or updating a pull request, and before handing work to another agent or session, apply the mcp-prompts template `checkpoint-review` with `trigger` set to `pre-compact`, `pull-request` or `handoff`. After a milestone, use `trigger=milestone`. From a shell: `mcp-prompts render checkpoint-review --var trigger=<value>`. With the plugin: `/mcp-prompts:checkpoint`.

## Plugin hooks

The plugin in `plugin/` (marketplace in `.claude-plugin/`) provides the skills `find-prompt`, `use-prompt`, `save-prompt` and `checkpoint`, and two hooks. The PreCompact hook adds the `checkpoint-review` text to the compaction instructions. The SessionStart hook, matching `compact`, reminds the model after compaction. Hooks enforce; this file only advises.

<!-- Keep the import as the last line: contrib/agent-rules/sync.sh expects "@AGENTS.md" in this file. -->

## Agent prompts

@AGENTS.md
