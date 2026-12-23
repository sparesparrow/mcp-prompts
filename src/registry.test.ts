import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '..', file), 'utf8'));

// The MCP Registry rejects a listing whose names or versions disagree, and a
// published version cannot be changed, so these are checked before a release.
describe('MCP Registry listing', () => {
  const pkg = read('package.json');
  const server = read('server.json');

  it('names the server in both files', () => {
    expect(pkg.mcpName).toBe('io.github.sparesparrow/mcp-prompts');
    expect(server.name).toBe(pkg.mcpName);
  });

  it('lists the version and package being released', () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toEqual([
      expect.objectContaining({
        registryType: 'npm',
        identifier: pkg.name,
        version: pkg.version,
        transport: { type: 'stdio' },
      }),
    ]);
  });

  it('keeps the description within the registry limit and lists the public endpoint', () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.remotes).toEqual([
      { type: 'streamable-http', url: 'https://mcp-prompts.vercel.app/mcp' },
    ]);
  });
});
