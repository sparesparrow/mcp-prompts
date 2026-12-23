import { describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PromptStore } from './prompt-store';
import { GENERATED_MARKER, pluginHookTexts } from './plugin-hooks';

// The Claude Code plugin in plugin/: its hooks print text generated from the library, and its
// skills are found by their descriptions, so both are checked against the library here.

const root = path.join(__dirname, '..');
const plugin = path.join(root, 'plugin');
const hookScript = path.join(plugin, 'hooks', 'checkpoint-hook.mjs');

const store = new PromptStore();
store.load({ promptsDir: path.join(root, 'data', 'prompts') });

function runHook(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [hookScript, ...args], {
    input: JSON.stringify({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: null }),
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('plugin hooks', () => {
  it('commit the texts the library generates (run pnpm run sync:plugin after changing checkpoint-review)', () => {
    for (const [name, text] of Object.entries(pluginHookTexts(store))) {
      expect(fs.readFileSync(path.join(plugin, 'hooks', name), 'utf8'), name).toBe(text);
    }
  });

  it('declare a PreCompact hook and a SessionStart hook for compaction, both through the script', () => {
    const config = JSON.parse(fs.readFileSync(path.join(plugin, 'hooks', 'hooks.json'), 'utf8'));
    const preCompact = config.hooks.PreCompact[0].hooks[0];
    expect(preCompact).toMatchObject({ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/checkpoint-hook.mjs', 'pre-compact'] });
    const sessionStart = config.hooks.SessionStart[0];
    expect(sessionStart.matcher).toBe('compact');
    expect(sessionStart.hooks[0].args).toEqual(['${CLAUDE_PLUGIN_ROOT}/hooks/checkpoint-hook.mjs', 'after-compact']);
  });

  it('print the compaction instructions without the generated marker, and stay under the 10,000-character cap', () => {
    const { status, stdout } = runHook(['pre-compact']);
    expect(status).toBe(0);
    expect(stdout).not.toContain(GENERATED_MARKER);
    expect(stdout).toContain('## Checkpoint');
    expect(stdout).toContain('Before compaction');
    expect(stdout).not.toContain('{{');
    expect(stdout.length).toBeLessThan(10_000);
    expect(runHook(['after-compact']).stdout).toContain('checkpoint-review again with trigger pull-request or handoff');
  });

  it('print nothing and exit 0 when turned off or asked for something unknown', () => {
    for (const value of ['off', 'OFF', '0', 'false', 'no']) {
      expect(runHook(['pre-compact'], { MCP_PROMPTS_CHECKPOINT_HOOKS: value })).toMatchObject({ status: 0, stdout: '' });
    }
    expect(runHook(['something-else'])).toMatchObject({ status: 0, stdout: '' });
    expect(runHook([])).toMatchObject({ status: 0, stdout: '' });
  });
});

describe('plugin matching mod', () => {
  it('pins the same package in the matching mod as in .mcp.json', () => {
    const config = JSON.parse(fs.readFileSync(path.join(plugin, '.mcp.json'), 'utf8'));
    const pinned = (config.mcpServers.prompts.args as string[]).find((arg) => arg.startsWith('@sparesparrow/mcp-prompts@'));
    expect(pinned).toBeDefined();
    expect(fs.readFileSync(path.join(plugin, 'hooks', 'matching', 'membership.ts'), 'utf8')).toContain(`'${pinned}'`);
  });
});

describe('plugin skills', () => {
  const skills = fs.readdirSync(path.join(plugin, 'skills'));

  it('each have a SKILL.md with a name matching its folder and a description that says when to use it', () => {
    expect(skills).toEqual(expect.arrayContaining(['checkpoint', 'find-prompt', 'save-prompt', 'use-prompt']));
    for (const skill of skills) {
      const text = fs.readFileSync(path.join(plugin, 'skills', skill, 'SKILL.md'), 'utf8');
      const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
      expect(front, skill).toMatch(new RegExp(`^name: ${skill}$`, 'm'));
      const description = /^description: (.*)$/m.exec(front)?.[1] ?? '';
      expect(description, skill).toMatch(/Use (when|before)/);
      expect(description.length, skill).toBeLessThanOrEqual(1024);
    }
  });

  it('checkpoint names the template and every moment the template knows', () => {
    const text = fs.readFileSync(path.join(plugin, 'skills', 'checkpoint', 'SKILL.md'), 'utf8');
    const template = store.get('checkpoint-review');
    expect(text).toContain('checkpoint-review');
    for (const moment of (template.metadata as { triggers: string[] }).triggers) expect(text).toContain(`\`${moment}\``);
  });
});
