// Writes the plugin's hook texts (plugin/hooks/*.md) from the bundled library: pnpm run sync:plugin.
// src/plugin.test.ts fails when the committed files differ from what this writes.
import * as fs from 'fs';
import * as path from 'path';
import { PromptStore } from '../src/prompt-store';
import { pluginHookTexts } from '../src/plugin-hooks';

const root = path.join(__dirname, '..');
const store = new PromptStore();
store.load({ promptsDir: path.join(root, 'data', 'prompts') });
for (const [name, text] of Object.entries(pluginHookTexts(store))) {
  const file = path.join(root, 'plugin', 'hooks', name);
  fs.writeFileSync(file, text);
  process.stdout.write(`wrote ${path.relative(root, file)}\n`);
}
