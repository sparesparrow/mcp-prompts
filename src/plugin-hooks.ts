import type { PromptStore } from './prompt-store.js';

// The texts the Claude Code plugin's hooks print (plugin/hooks/*.md). They are generated from the
// library, so the checkpoint the plugin asks for at compaction is the checkpoint-review template the
// server serves: `pnpm run sync:plugin` writes them, and a test fails when the committed files differ.

export const CHECKPOINT_REVIEW_ID = 'checkpoint-review';

/** First line of each generated file; the hook script leaves it out of what it prints. */
export const GENERATED_MARKER =
  '<!-- Generated from data/prompts by `pnpm run sync:plugin` (src/plugin-hooks.ts); edit the template, not this file. -->';

const AFTER_COMPACT = [
  'This conversation was just compacted. Its summary should end with a "## Checkpoint" section, written',
  'with the mcp-prompts template checkpoint-review (trigger pre-compact). Resume from its next action,',
  'and trust the exact names it keeps (paths, branches, pull request numbers, commands) over recollection.',
  'If the summary has no such section, check the working tree, the open pull request and the task list',
  'before you continue.',
  '',
  'Before you open or update a pull request, or hand work to another agent or a later session, apply',
  'checkpoint-review again with trigger pull-request or handoff (or run /mcp-prompts:checkpoint).',
  '',
].join('\n');

/**
 * The files of plugin/hooks that come from the library, by name. Throws when the template cannot be
 * filled completely, so a broken template never reaches the plugin.
 */
export function pluginHookTexts(store: PromptStore): Record<string, string> {
  const review = store.render(CHECKPOINT_REVIEW_ID, { trigger: 'pre-compact' });
  if (review.missing.length > 0 || review.warnings) {
    throw new Error(`${CHECKPOINT_REVIEW_ID} does not render for pre-compact: ${[...review.missing, ...(review.warnings ?? [])].join('; ')}`);
  }
  const preCompact = [
    GENERATED_MARKER,
    'When you write the summary of this conversation, end it with a section headed "## Checkpoint",',
    'written as the instructions below ask. Write the rest of the summary as you otherwise would.',
    '',
    review.text.trimEnd(),
    '',
  ].join('\n');
  return {
    'pre-compact.md': preCompact,
    'after-compact.md': `${GENERATED_MARKER}\n${AFTER_COMPACT}`,
  };
}
