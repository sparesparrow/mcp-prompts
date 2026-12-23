import { expect, test } from 'claude-code/testing'
import type { CommandRunInput, FsEntry, On } from 'claude-code'

import { installCommand, urlCommand } from '../hooks/library'

// The pane reads data/prompts through $.fs; these hooks stand in for the disk with a small
// library: two plain prompts and a template, a profile, and files the server skips.

const ROOT = '/work/data/prompts'
const LIBRARY: Record<string, unknown> = {
  'profiles.json': {
    profiles: { greetings: { description: 'Greeting templates', prompts: 'none', templates: ['alpha'] } },
  },
  'alpha/a-greet.json': {
    id: 'a-greet',
    name: 'Greeting',
    description: 'Greets someone',
    content: 'Hello {{who}}',
    isTemplate: true,
    variables: ['who'],
    tags: ['y'],
  },
  'alpha/a-plain.json': { id: 'a-plain', name: 'Plain A', content: 'plain a', tags: ['x'] },
  'beta/b-plain.json': { id: 'b-plain', name: 'Plain B', content: 'plain b', tags: ['voice'] },
  'beta/broken.json': { id: 'broken', content: 'no name' },
  '.hidden/secret.json': { id: 'secret', name: 'Hidden', content: 'never served' },
  'index.json': { ignored: true },
}

function fakeDisk(on: On, files: Record<string, unknown>) {
  const paths = Object.keys(files)
  on('fs.exists', (_, e) => ({ value: paths.length > 0 && e.path === `${ROOT}/profiles.json` }))
  on('fs.list', (_, e) => {
    const relative = e.path === ROOT ? '' : e.path.slice(ROOT.length + 1)
    const prefix = relative ? `${relative}/` : ''
    const names = new Map<string, FsEntry['kind']>()
    for (const path of paths.filter(one => one.startsWith(prefix))) {
      const [name, ...rest] = path.slice(prefix.length).split('/')
      if (name) names.set(name, rest.length > 0 ? 'dir' : 'file')
    }
    return { value: [...names].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.read', (_, e) => {
    const file = files[e.path.slice(ROOT.length + 1)]
    if (file === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: JSON.stringify(file) }
  })
}

function fakeEngine(on: On) {
  on('command.register', () => ({ value: { command: 'prompt-library' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

// The person typing /prompt-library at the prompt.
const RUN: CommandRunInput = {
  command: 'prompt-library',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
}

const PANE = {
  plugin: 'prompt-library',
  component: 'Pane',
  requestId: 'prompt-library',
  props: {
    title: 'Prompt library',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('lists the library, narrows by profile and search, and copies', async ($, on) => {
  fakeEngine(on)
  fakeDisk(on, LIBRARY)
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run(RUN)
  expect(ran.text).toBe(`Prompt library: 3 prompts and 1 profile from ${ROOT}.`)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /prompts:/ }))?.text).toBe('3 prompts: 2 plain, 1 template')
  expect(await ui.find({ type: 'Button', key: 'row:a-greet' })).toBeDefined()
  // A hidden directory, index.json and a file without a name are not prompts.
  expect(await ui.find({ type: 'Button', key: 'row:secret' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'row:broken' })).toBeUndefined()

  await $.ui.select({ plugin: 'prompt-library', key: 'profile', value: 'greetings' })
  expect((await ui.find({ type: 'Text', text: /prompts?:/ }))?.text).toBe('1 prompt: 0 plain, 1 template')
  expect((await ui.find({ type: 'Text', text: /claude mcp add/ }))?.text).toBe(installCommand('greetings'))
  expect(await ui.find({ type: 'Button', key: 'row:a-plain' })).toBeUndefined()

  await $.ui.select({ plugin: 'prompt-library', key: 'profile', value: 'all' })
  await $.ui.input({ plugin: 'prompt-library', key: 'query', text: 'voice', kind: 'change' })
  expect(await ui.find({ type: 'Button', key: 'row:b-plain' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'row:a-greet' })).toBeUndefined()

  await $.ui.input({ plugin: 'prompt-library', key: 'query', text: '', kind: 'change' })
  await $.ui.press({ plugin: 'prompt-library', key: 'row:a-greet' })
  expect((await ui.find({ type: 'Text', text: /variables/ }))?.text).toBe('variables: who')
  await $.ui.press({ plugin: 'prompt-library', key: 'copy-text:a-greet' })
  await $.ui.press({ plugin: 'prompt-library', key: 'copy-url' })
  expect(copied).toEqual(['Hello {{who}}', urlCommand('all')])
  await ui.unmount()
})

test('says how to point it at a library when none is found', async ($, on) => {
  fakeEngine(on)
  fakeDisk(on, {})

  await $.session.start({ cwd: '/elsewhere', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run(RUN)
  expect(ran.text).toContain('/prompt-library <path>')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /No mcp-prompts library/ }))?.text).toContain('/elsewhere')
  await ui.unmount()
})

test('install commands match the README forms', async () => {
  expect(installCommand('all')).toBe('claude mcp add -s user mcp-prompts -- mcp-prompts')
  expect(installCommand('software-dev')).toBe('claude mcp add -s user mcp-prompts -- mcp-prompts --profile software-dev')
  expect(urlCommand('software-dev')).toBe(
    "claude mcp add -s user --transport http mcp-prompts 'https://mcp-prompts.vercel.app/mcp?profile=software-dev'",
  )
})
