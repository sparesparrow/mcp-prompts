import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The samples `/match-eval` in the Claude Code plugin runs against a real model.
const root = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));

describe('plugin matching samples', () => {
  const samples: { text: string; expect: string }[] = read('plugin/hooks/matching/samples.json');
  const profiles = Object.keys(read('data/prompts/profiles.json').profiles);
  // agent-workflow is always listed, so it is never something to pick.
  const choices = [...profiles.filter(name => name !== 'agent-workflow'), 'none'];

  it('holds at least 20 requests, at least 8 of them in Czech', () => {
    expect(samples.length).toBeGreaterThanOrEqual(20);
    const czech = samples.filter(sample => /[áčďéěíňóřšťúůýž]/i.test(sample.text));
    expect(czech.length).toBeGreaterThanOrEqual(8);
  });

  it('expects every pickable profile and none, and nothing else', () => {
    expect([...new Set(samples.map(sample => sample.expect))].sort()).toEqual([...choices].sort());
  });
});
