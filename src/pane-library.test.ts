import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { PromptStore } from './prompt-store';

// The prompt library pane (pane/, a Claude Code mod) reads data/prompts itself, inside Claude Code
// and without this server. Its hooks/library.ts repeats the server's loading and profile rules; this
// test fails when the two would serve different prompts, so a change to the rules changes both.
// The module is loaded at run time: pane/ is outside this project's tsconfig (rootDir src).

interface PanePrompt {
  id: string;
}
interface PaneProfile {
  name: string;
}
interface PaneLibrary {
  buildPrompts(files: Array<{ path: string; data: unknown }>): { prompts: PanePrompt[]; skipped: Array<{ path: string }> };
  parseProfiles(raw: unknown): PaneProfile[];
  servedBy(library: { prompts: PanePrompt[]; profiles: PaneProfile[] }, profileName: string): PanePrompt[];
}

const repo = path.join(__dirname, '..');
const libraryDir = path.join(repo, 'data', 'prompts');

// Every file under the library, as the pane lists it through $.fs: hidden entries left out.
function listFiles(dir: string, relative = ''): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.')) return [];
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), child) : [child];
  });
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

describe('the prompt library pane', () => {
  it('serves what the server serves, for the whole library and every profile', async () => {
    const pane = (await import(path.join(repo, 'pane', 'hooks', 'library.ts'))) as PaneLibrary;
    const files = listFiles(libraryDir)
      .filter(file => file.endsWith('.json'))
      .map(file => ({ path: file, data: readJson(path.join(libraryDir, file)) }));
    const { prompts } = pane.buildPrompts(files);
    const library = { prompts, profiles: pane.parseProfiles(readJson(path.join(libraryDir, 'profiles.json'))) };

    const store = new PromptStore();
    store.load({ promptsDir: libraryDir });
    const profileNames = store.profiles().map(profile => profile.name);
    expect(library.profiles.map(profile => profile.name)).toEqual(profileNames);

    const servedByServer = (view: PromptStore) =>
      view.catalog().served.filter(item => item.source === 'library').map(item => item.id);
    expect(pane.servedBy(library, 'all').map(prompt => prompt.id)).toEqual(servedByServer(store));
    for (const name of profileNames) {
      expect({ name, ids: pane.servedBy(library, name).map(prompt => prompt.id) }).toEqual({
        name,
        ids: servedByServer(store.selectProfiles([name])),
      });
    }
  });
});
