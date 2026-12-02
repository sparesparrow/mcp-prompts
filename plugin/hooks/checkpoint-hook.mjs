#!/usr/bin/env node
// Prints the text of one of the mcp-prompts plugin's hooks:
//   pre-compact    PreCompact: Claude Code uses stdout as instructions for the compaction summary,
//                  so the summary ends with a checkpoint (the checkpoint-review template).
//   after-compact  SessionStart with matcher compact: stdout is added to Claude's context.
// The texts are generated from the library (pnpm run sync:plugin). Set
// MCP_PROMPTS_CHECKPOINT_HOOKS=off to turn both off. Any failure prints nothing and exits 0, so a
// hook never blocks compaction or a session.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const which = process.argv[2];
const off = /^(off|0|false|no)$/i.test((process.env.MCP_PROMPTS_CHECKPOINT_HOOKS ?? '').trim());

if (!off && (which === 'pre-compact' || which === 'after-compact')) {
  try {
    const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), `${which}.md`), 'utf8');
    process.stdout.write(text.replace(/^<!--[^\n]*-->\n/, ''));
  } catch {
    // Nothing to add; compaction and the session go on as usual.
  }
}
