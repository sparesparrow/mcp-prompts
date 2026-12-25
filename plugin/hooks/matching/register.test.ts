import { test, expect, mock } from 'claude-code/testing'

const LIST = 'mcp__plugin_mcp-prompts_prompts__list_prompts'
const GET = 'mcp__plugin_mcp-prompts_prompts__get_prompt'
const APPLY = 'mcp__mcp-prompts__apply_template'

const PROFILES: Record<string, string[]> = {
  // checkpoint-review is left out on purpose: it must be listed and allowed all the same.
  'agent-workflow': ['handoff'],
  'software-dev': ['code-review'],
  'embedded-iot': ['gpio'],
  'mia-vehicle': ['mia'],
}
const LIBRARY = ['checkpoint-review', ...Object.values(PROFILES).flat()]
const SERVED = [...LIBRARY, 'mine']

type Options = { exit?: number; pick?: () => string | undefined; files?: string[]; served?: string[]; answer?: (e: any) => unknown; samples?: { text: string; expect: string }[]
  /** Root and repository root of the session, and the files of directories by path. */
  root?: string; repo?: string | null; tree?: Record<string, Record<string, string>> }

/** The engine beneath the mod: an embedded repository, a catalog of the profiles above and a server. */
function world(on: any, { exit = 0, pick, files = ['platformio.ini'], served = SERVED, answer, samples = [], root = '/repo', repo = '/repo', tree }: Options = {}) {
  const dirs = tree ?? { [root]: Object.fromEntries(files.map(name => [name, '{}'])) }
  // exit and gate can be changed while a test runs; the gate holds every catalog run back.
  const seen = { exit, gate: Promise.resolve() as Promise<void>, model: Promise.resolve() as Promise<void>, asked: [] as string[], clock: mock.clock(on), runs: [] as { argv: string[]; init: any }[], toasts: [] as string[], lists: [] as any[], classified: 0, context: [] as (readonly string[])[], commands: [] as any[] }
  on('session.start', (_$: any, e: any) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: root }))
  on('session.repo', () => ({ value: repo === null ? null : { root: repo, remote: null, internal: false } }))
  on('fs.list', (_$: any, e: any) => ({ value: Object.keys(dirs[e.path] ?? {}).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 0 })) }))
  on('fs.exists', () => ({ value: false }))
  on('fs.read', (_$: any, e: any) => ({ value: e.path.endsWith('/hooks/matching/samples.json')
    ? JSON.stringify(samples)
    : dirs[e.path.slice(0, e.path.lastIndexOf('/'))]?.[e.path.slice(e.path.lastIndexOf('/') + 1)] ?? '{}' }))
  on('command.list', () => ({ value: [] }))
  on('command.register', (_$: any, e: any) => {
    seen.commands.push(e)
    return { value: { command: e.name } }
  })
  on('ui.toast', (_$: any, e: any) => {
    seen.toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('model.classify', async (_$: any, e: any) => {
    seen.classified++
    seen.asked.push(e.text)
    await seen.model
    const wanted = pick === undefined ? 'embedded-iot' : pick()
    return { value: e.labels.find((label: string) => label === wanted) }
  })
  on('process.run', async (_$: any, e: any) => {
    seen.runs.push({ argv: [...e.argv], init: e.init })
    await seen.gate
    const exit = seen.exit
    const args = e.argv.slice(e.argv.indexOf('mcp-prompts') + 1)
    const at = args.indexOf('--profile')
    const ids = at < 0 ? LIBRARY : PROFILES[args[at + 1]] ?? []
    const out = args[0] === 'profiles'
      ? { profiles: Object.keys(PROFILES).map(name => ({ name, description: `${name} work` })) }
      : { served: ids.map(id => ({ id, source: 'library' })) }
    return { value: { exitCode: exit, stdout: exit === 0 ? JSON.stringify(out) : '', stderr: exit === 0 ? '' : 'npm error offline\n', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', (_$: any, e: any) => {
    seen.lists.push(e)
    if (answer) return answer(e)
    if (!e.tool.endsWith('list_prompts')) return { result: `served ${e.id}` }
    const offset = e.offset ?? 0
    const limit = e.limit ?? 20
    const prompts = served.slice(offset, offset + limit).map(id => ({ id }))
    return { result: JSON.stringify({ total: served.length, count: prompts.length, offset, limit, has_more: offset + limit < served.length, prompts }) }
  })
  on('prompt.submit', (_$: any, e: any) => {
    seen.context.push(e.context ?? [])
    return { text: e.text, context: e.context }
  })
  return seen
}

/** Holds every catalog run until the returned function is called. */
function hold(seen: { gate: Promise<void> }) {
  let release = () => {}
  seen.gate = new Promise<void>(resolve => { release = resolve })
  return release
}

const submit = ($: any, text: string, more: object = {}) =>
  $.prompt.submit({ text, wait: false, origin: { kind: 'human' }, ...more })

const listed = async ($: any, more: object = {}): Promise<string[]> => {
  const { result } = await $.tool.call({ tool: LIST, ...more })
  return JSON.parse(result).prompts.map((prompt: { id: string }) => prompt.id)
}

test('list_prompts returns only agent-workflow, the picked profile and own prompts', async ($, on) => {
  const seen = world(on)
  await submit($, 'flash the board')
  const { result } = await $.tool.call({ tool: LIST } as any)
  expect(JSON.parse(result as string)).toEqual({
    total: 4, count: 4, offset: 0, limit: 20, has_more: false,
    prompts: [{ id: 'checkpoint-review' }, { id: 'handoff' }, { id: 'gpio' }, { id: 'mine' }],
  })
  expect(seen.toasts).toEqual([])
})

test('the catalog is read once, from the pinned package, with the plugin settings and no inherited selection', { options: { registry: 'npm', prompts_dir: '/mine' } }, async ($, on) => {
  const seen = world(on)
  await listed($)
  await listed($)
  // profiles, the library, and each of the three allowed profiles
  expect(seen.runs.length).toBe(5)
  const { argv, init } = seen.runs[0]!
  // Without the prefix, npx inside a checkout of the package itself takes the checkout for it and
  // finds no binary.
  const prefix = argv[3]!
  expect(prefix.endsWith('/npmrc')).toBe(true)
  expect(argv).toEqual(['npx', '-y', '--prefix', prefix, '--package', '@sparesparrow/mcp-prompts@4.6.0', 'mcp-prompts', 'profiles', '--json'])
  expect(init.timeoutMs).toBe(30000)
  expect(init.env.NPM_CONFIG_USERCONFIG.endsWith('/npmrc/npm.npmrc')).toBe(true)
  expect(init.env).toEqual({
    NPM_CONFIG_USERCONFIG: init.env.NPM_CONFIG_USERCONFIG,
    NODE_AUTH_TOKEN: '',
    PROMPTS_EXTRA_DIRS: '/mine',
    PROMPTS_CATALOG_URL: '',
    MCP_PROMPTS_PROFILE: '',
    MCP_PROMPTS_PROMPTS: '',
    MCP_PROMPTS_TEMPLATES: '',
    MCP_PROMPTS_EXCLUDE: '',
  })
})

test('get_prompt passes for an allowed id that was not picked and is denied outside the allowed set', async ($, on) => {
  const seen = world(on)
  await submit($, 'flash the board')
  expect(await $.tool.call({ tool: GET, id: 'code-review' } as any)).toMatchObject({ result: 'served code-review' })
  expect(await $.tool.call({ tool: GET, id: 'checkpoint-review' } as any)).toMatchObject({ result: 'served checkpoint-review' })
  expect(await $.tool.call({ tool: GET, id: 'mine' } as any)).toMatchObject({ result: 'served mine' })
  const before = seen.lists.length
  const denied = await $.tool.call({ tool: APPLY, id: 'mia' } as any)
  expect(denied.deny).toBe('"mia" is outside the prompts this repository allows (agent-workflow, software-dev, embedded-iot). Set the plugin\'s "profiles" setting to include its profile.')
  expect(seen.lists.length).toBe(before)
})

test('the profiles setting decides what is allowed', { options: { profiles: 'mia-vehicle' } }, async ($, on) => {
  world(on)
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'mia', 'mine'])
})

test('a subagent is listed every allowed prompt', async ($, on) => {
  world(on)
  await submit($, 'flash the board')
  expect(await listed($, { agentId: 'a1' })).toEqual(['checkpoint-review', 'handoff', 'code-review', 'gpio', 'mine'])
})

test('a directory with no manifest lists agent-workflow, not nothing', async ($, on) => {
  const seen = world(on, { files: [] })
  await submit($, 'hello')
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'mine'])
  expect(seen.classified).toBe(0)
})

test('paging counts what is left, and an offset beyond it gives an empty page', async ($, on) => {
  world(on)
  await submit($, 'flash the board')
  expect(await listed($, { limit: 2, offset: 1 })).toEqual(['handoff', 'gpio'])
  const { result } = await $.tool.call({ tool: LIST, offset: 9 } as any)
  expect(JSON.parse(result as string)).toEqual({ total: 4, count: 0, offset: 9, limit: 20, has_more: false, prompts: [] })
})

test('arguments the server would refuse reach it as they are', async ($, on) => {
  const seen = world(on)
  await listed($, { limit: 0 })
  await listed($, { limit: 51 })
  await listed($, { offset: -1 })
  expect(seen.lists.map(e => [e.limit, e.offset])).toEqual([[0, undefined], [51, undefined], [undefined, -1]])
})

test('a list_prompts error comes back as it came', async ($, on) => {
  const seen = world(on, { answer: () => ({ result: 'no such category', isError: true }) })
  expect(await $.tool.call({ tool: LIST } as any)).toMatchObject({ result: 'no such category' })
  expect(seen.toasts).toEqual([])
})

test('an answer that holds no page is reported once and the caller gets their own query', async ($, on) => {
  const seen = world(on, { answer: e => ({ result: `saved to a file (${e.category} ${e.limit} ${e.offset})` }) })
  const query = { tool: LIST, category: 'embedded', limit: 5, offset: 2 } as any
  expect(await $.tool.call(query)).toMatchObject({ result: 'saved to a file (embedded 5 2)' })
  expect(await $.tool.call(query)).toMatchObject({ result: 'saved to a file (embedded 5 2)' })
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('Prompt matching is off for this call: list_prompts answered with no page of prompts')
})

test('a page given as text is filtered when the result is not JSON', async ($, on) => {
  const page = JSON.stringify({ has_more: false, prompts: [{ id: 'mia' }, { id: 'handoff' }] })
  const seen = world(on, { answer: () => ({ result: [{ type: 'text', text: page }], text: page }) })
  expect(await listed($)).toEqual(['handoff'])
  expect(seen.toasts).toEqual([])
})

test('the filters of the caller reach every page that is read', async ($, on) => {
  const served = Array.from({ length: 120 }, (_, i) => `own${i}`)
  const seen = world(on, { served })
  const filters = { category: 'embedded', tags: ['gpio'], search: 'pin', isTemplate: true }
  const { result } = await $.tool.call({ tool: LIST, ...filters, limit: 10, offset: 100 } as any)
  expect(JSON.parse(result as string)).toMatchObject({ total: 120, count: 10, offset: 100, has_more: true })
  expect(seen.lists.map(e => e.offset)).toEqual([0, 50, 100])
  for (const e of seen.lists) expect(e).toMatchObject(filters)
})

test('session.start starts the load and does not wait for it', async ($, on) => {
  const seen = world(on)
  const release = hold(seen)
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await seen.clock.settle()
  expect(seen.runs.length).toBe(1)
  release()
  await seen.clock.settle()
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'gpio', 'mine'])
  expect(seen.runs.length).toBe(5)
  expect(seen.toasts).toEqual([])
})

test('a call and a prompt wait 5 s for the load, then go on as they are', async ($, on) => {
  const seen = world(on)
  const release = hold(seen)
  let list: string[] | undefined
  const call = listed($).then(ids => { list = ids })
  await seen.clock.settle()
  await seen.clock.advance(4_999)
  expect(list).toBe(undefined)
  await seen.clock.advance(1)
  await call
  expect(list).toEqual(SERVED)

  const prompt = submit($, 'flash the board')
  await seen.clock.settle()
  await seen.clock.advance(5_000)
  await prompt
  expect(seen.context).toEqual([[]])
  expect(seen.classified).toBe(0)

  // The same load finishes and serves later calls; nothing was reported.
  release()
  await seen.clock.settle()
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'gpio', 'mine'])
  expect(seen.runs.length).toBe(5)
  expect(seen.toasts).toEqual([])
})

test('a failed load is retried on a later call', async ($, on) => {
  const seen = world(on, { exit: 1 })
  expect(await listed($)).toEqual(SERVED)
  seen.exit = 0
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'gpio', 'mine'])
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('for this call')
})

test('a catalog that fails twice passes calls and prompts through for the session', async ($, on) => {
  const seen = world(on, { exit: 1 })
  await submit($, 'flash the board')
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('Prompt matching is off for this call: ')
  expect(seen.toasts[0]).toContain('npm error offline')
  expect(await listed($)).toEqual(SERVED)
  expect(seen.toasts.length).toBe(2)
  expect(seen.toasts[1]).toContain('Prompt matching is off for this session: ')
  expect(await listed($, { limit: 2, offset: 1 })).toEqual(['handoff', 'code-review'])
  expect(await $.tool.call({ tool: GET, id: 'mia' } as any)).toMatchObject({ result: 'served mia' })
  expect(seen.context).toEqual([[]])
  expect(seen.runs.length).toBe(2)
  expect(seen.toasts.length).toBe(2)
})

test('a failing classifier is reported once and blocks nothing', async ($, on) => {
  const seen = world(on, { pick: () => { throw new Error('no model') } })
  await submit($, 'flash the board')
  await submit($, 'fix the test')
  expect(seen.context).toEqual([[], []])
  expect(seen.toasts.length).toBe(1)
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'gpio', 'mine'])
})

test('matching off leaves results alone and runs nothing', { options: { matching: 'off' } }, async ($, on) => {
  const seen = world(on)
  await submit($, 'flash the board')
  expect(await listed($)).toEqual(SERVED)
  expect(await $.tool.call({ tool: GET, id: 'mia' } as any)).toMatchObject({ result: 'served mia' })
  expect(seen.runs).toEqual([])
  expect(seen.classified).toBe(0)
})

test('one context line is added when the pick changes, none when it stays', async ($, on) => {
  let pick = 'embedded-iot'
  const seen = world(on, { pick: () => pick })
  await submit($, 'flash the board', { context: ['other'] })
  await submit($, 'yes, do it')
  pick = 'software-dev'
  await submit($, 'review the diff')
  expect(seen.context).toEqual([
    ['other', 'Stored prompts that fit this request (profile embedded-iot): gpio. Use get_prompt or apply_template.'],
    [],
    ['Stored prompts that fit this request (profile software-dev): code-review. Use get_prompt or apply_template.'],
  ])
})

test('slash commands and hidden prompts are not classified', async ($, on) => {
  const seen = world(on)
  await submit($, '/compact', { command: { name: 'compact', args: '' } })
  await submit($, 'a notification', { isMeta: true })
  expect(seen.classified).toBe(0)
  expect(seen.runs).toEqual([])
})

const SAMPLES = [
  { text: 'thanks', expect: 'none' },
  { text: 'flash the board', expect: 'embedded-iot' },
  { text: 'turn on the heating in the car', expect: 'mia-vehicle' },
  { text: 'ahoj', expect: 'none' },
]

const evaluate = async ($: any): Promise<string> =>
  (await $.command.run({ command: 'match-eval' })).text

test('match-eval hits exactly the samples that expect none when the classifier always says none', async ($, on) => {
  const seen = world(on, { samples: SAMPLES, pick: () => 'none' })
  expect(await evaluate($)).toBe([
    '2/4',
    'miss: "flash the board" expected embedded-iot, got none',
    'miss: "turn on the heating in the car" expected mia-vehicle, got none',
  ].join('\n'))
  expect(seen.classified).toBe(4)
})

test('match-eval offers every profile of the library, whatever the repository allows', async ($, on) => {
  world(on, { samples: SAMPLES, pick: () => 'mia-vehicle', files: [] })
  expect((await evaluate($)).split('\n')[0]).toBe('1/4')
})

test('match-eval counts no answer and a failing classifier as misses, not as none', async ($, on) => {
  let calls = 0
  world(on, {
    samples: SAMPLES,
    pick: () => {
      if (++calls === 4) throw new Error('no model')
      return 'something else'
    },
  })
  const [score, ...misses] = (await evaluate($)).split('\n')
  expect(score).toBe('0/4')
  expect(misses[0]).toBe('miss: "thanks" expected none, got no answer')
  expect(misses[3]).toContain('miss: "ahoj" expected none, got error: ')
})

test('match-eval says why when the samples cannot be run', async ($, on) => {
  world(on, { samples: SAMPLES, exit: 1 })
  const text = await evaluate($)
  expect(text).toContain('match-eval could not run: ')
  expect(text).toContain('npm error offline')
})

test('session.start declares match-eval, hidden from the menu', async ($, on) => {
  const seen = world(on)
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  expect(seen.commands.map(e => [e.name, e.isHidden])).toEqual([['match-eval', true]])
})

test('in a subdirectory the manifests and .mcp.json of the repository root count too', async ($, on) => {
  const mcpJson = JSON.stringify({ mcpServers: { 'mcp-prompts': { args: ['--profile', 'mia-vehicle'] } } })
  world(on, { root: '/repo/sub', repo: '/repo', tree: { '/repo': { '.mcp.json': mcpJson }, '/repo/sub': {} } })
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'mia', 'mine'])
})

test('in a subdirectory a manifest of the repository root counts', async ($, on) => {
  world(on, { root: '/repo/sub', repo: '/repo', tree: { '/repo': { 'requirements.txt': '' }, '/repo/sub': {} } })
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'mine'])
})

test('outside a repository the session root alone is read', async ($, on) => {
  const seen = world(on, { repo: null, files: ['App.csproj'] })
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'code-review', 'mine'])
  expect(seen.toasts).toEqual([])
})

test('a repository whose server narrows with prompts is left unfiltered, silently', async ($, on) => {
  const mcpJson = JSON.stringify({ mcpServers: { 'mcp-prompts': { args: ['--prompts', 'mia'] } } })
  const seen = world(on, { tree: { '/repo': { '.mcp.json': mcpJson, 'platformio.ini': '' } } })
  await submit($, 'flash the board')
  expect(await listed($)).toEqual(SERVED)
  expect(await $.tool.call({ tool: GET, id: 'mia' } as any)).toMatchObject({ result: 'served mia' })
  expect(seen.context).toEqual([[]])
  expect(seen.classified).toBe(0)
  expect(seen.toasts).toEqual([])
  expect(seen.runs.length).toBe(1)
})

test('a classifier that takes over 3 s keeps the previous pick and is not a failure', async ($, on) => {
  let pick = 'embedded-iot'
  const seen = world(on, { pick: () => pick })
  await submit($, 'flash the board')
  pick = 'software-dev'
  let release = () => {}
  seen.model = new Promise<void>(resolve => { release = resolve })
  let isDone = false
  const prompt = submit($, 'review the diff').then(() => { isDone = true })
  await seen.clock.settle()
  await seen.clock.advance(2_999)
  expect(isDone).toBe(false)
  await seen.clock.advance(1)
  await prompt
  expect(seen.context[1]).toEqual([])
  release()
  await seen.clock.settle()
  expect(await listed($)).toEqual(['checkpoint-review', 'handoff', 'gpio', 'mine'])
  expect(seen.toasts).toEqual([])
})
