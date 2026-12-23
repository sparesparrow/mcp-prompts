import { test, expect } from 'claude-code/testing'
import { allowedProfiles, isNarrowed } from './allowed'

const known = ['software-dev', 'agent-workflow', 'embedded-iot', 'liberty-citations', 'learning-loop']
const none = { rootFiles: [], hasAndroidManifest: false, commandNames: [] }
const mcp = (servers: unknown) => ({ ...none, mcpJsons: [JSON.stringify({ mcpServers: servers })] })

test('a bare directory allows only agent-workflow', () => {
  expect(allowedProfiles(undefined, none, known)).toEqual(['agent-workflow'])
})

test('embedded files add software-dev and embedded-iot', () => {
  for (const file of ['platformio.ini', 'blink.ino', 'build.gradle', 'build.gradle.kts', 'AndroidManifest.xml']) {
    expect(allowedProfiles(undefined, { ...none, rootFiles: [file] }, known))
      .toEqual(['agent-workflow', 'software-dev', 'embedded-iot'])
  }
  expect(allowedProfiles(undefined, { ...none, hasAndroidManifest: true }, known))
    .toEqual(['agent-workflow', 'software-dev', 'embedded-iot'])
})

test('a manifest adds software-dev', () => {
  const manifests = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'CMakeLists.txt', 'pom.xml', 'Makefile', 'conanfile.py',
    'requirements.txt', 'setup.py', 'Gemfile', 'composer.json', 'deno.json', 'App.csproj', 'App.sln']
  for (const file of manifests) {
    expect(allowedProfiles(undefined, { ...none, rootFiles: [file] }, known))
      .toEqual(['agent-workflow', 'software-dev'])
  }
})

test('the liberty-citations skill adds its profile', () => {
  expect(allowedProfiles(undefined, { ...none, commandNames: ['liberty-citations:liberty-citations'] }, known))
    .toEqual(['agent-workflow', 'liberty-citations'])
})

test('the setting wins over .mcp.json and the files', () => {
  const facts = { ...mcp({ 'mcp-prompts': { args: ['--profile', 'software-dev'] } }), rootFiles: ['package.json'] }
  expect(allowedProfiles('learning-loop', facts, known)).toEqual(['agent-workflow', 'learning-loop'])
  expect(allowedProfiles(' embedded-iot, learning-loop,embedded-iot,agent-workflow ', none, known))
    .toEqual(['agent-workflow', 'embedded-iot', 'learning-loop'])
})

test('.mcp.json --profile is used when there is no setting', () => {
  const mcpJson = '{"mcpServers":{"mcp-prompts":{"command":"node","args":["dist/mcp-server-standalone.js","--profile","software-dev,learning-loop"]}}}'
  expect(allowedProfiles(undefined, { ...none, rootFiles: ['platformio.ini'], mcpJsons: [mcpJson] }, known))
    .toEqual(['agent-workflow', 'software-dev', 'learning-loop'])
})

test('a server is ours by its name, command or args', () => {
  const env = { MCP_PROMPTS_PROFILE: 'learning-loop' }
  for (const server of [
    { 'my-mcp-prompts': { command: 'node', env } },
    { prompts: { command: '/usr/bin/mcp-prompts', env } },
    { prompts: { command: 'npx', args: ['-y', '@sparesparrow/mcp-prompts'], env } },
  ]) {
    expect(allowedProfiles(undefined, mcp(server), known)).toEqual(['agent-workflow', 'learning-loop'])
  }
  expect(allowedProfiles(undefined, mcp({ other: { command: 'node', env } }), known)).toEqual(['agent-workflow'])
})

test('reads --profile=a,b, repeated flags and several servers, with flags over env', () => {
  const facts = mcp({
    'mcp-prompts': { args: ['--profile=software-dev', '--profile', 'embedded-iot'], env: { MCP_PROMPTS_PROFILE: 'liberty-citations' } },
    'mcp-prompts-2': { env: { MCP_PROMPTS_PROFILE: 'learning-loop, software-dev' } },
  })
  expect(allowedProfiles(undefined, facts, known))
    .toEqual(['agent-workflow', 'software-dev', 'embedded-iot', 'learning-loop'])
})

test('a source with no known name falls through to the next', () => {
  expect(allowedProfiles('typo', { ...none, mcpJsons: ['{not json'] }, known)).toEqual(['agent-workflow'])
  const facts = { ...mcp({ 'mcp-prompts': { args: ['--profile', 'nope'] } }), rootFiles: ['package.json'] }
  expect(allowedProfiles('typo', facts, known)).toEqual(['agent-workflow', 'software-dev'])
})

test('.mcp.json of an unexpected shape is ignored', () => {
  for (const mcpJson of ['null', '[]', '{"mcpServers":null}', '{"mcpServers":{"mcp-prompts":null}}',
    '{"mcpServers":{"mcp-prompts":{"args":"--profile","env":null}}}', '{"mcpServers":{"mcp-prompts":{"args":["--profile"]}}}']) {
    expect(allowedProfiles(undefined, { ...none, mcpJsons: [mcpJson] }, known)).toEqual(['agent-workflow'])
  }
})

test('rules add only profiles the library has', () => {
  expect(allowedProfiles(undefined, { ...none, rootFiles: ['platformio.ini'] }, ['agent-workflow', 'embedded-iot']))
    .toEqual(['agent-workflow', 'embedded-iot'])
})

test('a server reached by url is ours and its profile query is read', () => {
  const url = 'https://mcp-prompts.vercel.app/mcp?profile=mia-vehicle,agent-workflow&profile=learning-loop'
  expect(allowedProfiles(undefined, mcp({ prompts: { type: 'http', url } }), [...known, 'mia-vehicle']))
    .toEqual(['agent-workflow', 'mia-vehicle', 'learning-loop'])
  expect(allowedProfiles(undefined, mcp({ other: { url: 'https://example.com/mcp?profile=learning-loop' } }), known))
    .toEqual(['agent-workflow'])
  expect(allowedProfiles(undefined, mcp({ 'mcp-prompts': { url: 'not a url' } }), known)).toEqual(['agent-workflow'])
})

test('several .mcp.json files are merged, the nearer one winning by server name', () => {
  const file = (servers: unknown) => JSON.stringify({ mcpServers: servers })
  const facts = {
    ...none,
    mcpJsons: [
      file({ 'mcp-prompts': { args: ['--profile', 'software-dev'] }, 'mcp-prompts-2': { args: ['--profile', 'embedded-iot'] } }),
      file({ 'mcp-prompts': { args: ['--profile', 'learning-loop'] } }),
    ],
  }
  expect(allowedProfiles(undefined, facts, known)).toEqual(['agent-workflow', 'learning-loop', 'embedded-iot'])
})

test('a server of ours narrowed by prompts or templates is noticed', () => {
  const url = 'https://mcp-prompts.vercel.app/mcp'
  for (const server of [
    { args: ['--prompts', 'handoff'] },
    { args: ['--templates=tag:voice'] },
    { env: { MCP_PROMPTS_PROMPTS: 'handoff' } },
    { env: { MCP_PROMPTS_TEMPLATES: 'none' } },
    { url: `${url}?prompts=handoff` },
    { url: `${url}?profile=software-dev&templates=none` },
  ]) {
    expect(isNarrowed(mcp({ 'mcp-prompts': server }).mcpJsons)).toBe(true)
  }
})

test('all, an empty value, another server or no .mcp.json is not narrowing', () => {
  for (const server of [
    { args: ['--profile', 'software-dev', '--exclude', 'handoff'] },
    { args: ['--prompts', 'all'], env: { MCP_PROMPTS_PROMPTS: 'handoff' } },
    { env: { MCP_PROMPTS_PROMPTS: '', MCP_PROMPTS_TEMPLATES: 'all' } },
  ]) {
    expect(isNarrowed(mcp({ 'mcp-prompts': server }).mcpJsons)).toBe(false)
  }
  expect(isNarrowed(mcp({ other: { args: ['--prompts', 'handoff'] } }).mcpJsons)).toBe(false)
  expect(isNarrowed([])).toBe(false)
  expect(isNarrowed(['{not json'])).toBe(false)
})
