<!-- Generated from data/prompts by `pnpm run sync:plugin` (src/plugin-hooks.ts); edit the template, not this file. -->
This conversation was just compacted. Its summary should end with a "## Checkpoint" section, written
with the mcp-prompts template checkpoint-review (trigger pre-compact). Resume from its next action,
and trust the exact names it keeps (paths, branches, pull request numbers, commands) over recollection.
If the summary has no such section, check the working tree, the open pull request and the task list
before you continue.

Before you open or update a pull request, or hand work to another agent or a later session, apply
checkpoint-review again with trigger pull-request or handoff (or run /mcp-prompts:checkpoint).
