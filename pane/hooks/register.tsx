import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, UiPressArgument } from 'claude-code'

import {
  buildPrompts,
  installCommand,
  parseProfiles,
  searchPrompts,
  servedBy,
  urlCommand,
  type Library,
  type LibraryPrompt,
} from './library'

// A pane for browsing the mcp-prompts library beside the chat: pick a profile, search,
// open a prompt to see it, and copy its text or the command that installs the profile.
// It reads data/prompts itself, with the server's rules (see library.ts).

const PANE = 'prompt-library'
const TITLE = 'Prompt library'

const dir = atom({ plugin: 'prompt-library', key: 'dir' } as const, '')
const profile = atom({ plugin: 'prompt-library', key: 'profile' } as const, 'all')
const query = atom({ plugin: 'prompt-library', key: 'query' } as const, '')
const open = atom({ plugin: 'prompt-library', key: 'open' } as const, '')
const loads = atom({ plugin: 'prompt-library', key: 'loads' } as const, 0)
const problem = atom({ plugin: 'prompt-library', key: 'problem' } as const, '')

// The library as last read. A module variable, so a reload reads the files again
// (session.start runs again then); drawings read it again whenever `loads` changes.
let library: (Library & { dir: string }) | undefined
let cwd = '.'

/** Where a session usually has the library: this repository, a checkout beside it, or the npm package. */
const candidates = (base: string) => [
  `${base}/data/prompts`,
  `${base}/mcp-prompts/data/prompts`,
  `${base}/node_modules/@sparesparrow/mcp-prompts/data/prompts`,
]

async function isLibrary($: Engine, path: string): Promise<boolean> {
  try {
    return await $.fs.exists(`${path}/profiles.json`)
  } catch {
    return false
  }
}

/** A path the person gave: the library itself, or a checkout or package holding it. */
async function resolveLibrary($: Engine, given: string): Promise<string | undefined> {
  const path = (given.startsWith('/') ? given : `${cwd}/${given}`).replace(/\/+$/, '')
  for (const candidate of [path, ...candidates(path).slice(0, 1)]) {
    if (await isLibrary($, candidate)) return candidate
  }
  return undefined
}

// Every .json file under root, as the server walks it: hidden entries left out, links
// followed (to a bounded depth, so a link back up the tree ends).
async function listJson($: Engine, root: string, relative = '', depth = 0): Promise<string[]> {
  if (depth > 8) return []
  const found: string[] = []
  for (const entry of await $.fs.list(relative ? `${root}/${relative}` : root)) {
    if (entry.name.startsWith('.')) continue
    const path = relative ? `${relative}/${entry.name}` : entry.name
    let kind = entry.kind
    if (entry.isLink) {
      try {
        kind = (await $.fs.stat(`${root}/${path}`)).kind
      } catch {
        continue
      }
    }
    if (kind === 'dir') found.push(...(await listJson($, root, path, depth + 1)))
    else if (kind === 'file' && entry.name.endsWith('.json')) found.push(path)
  }
  return found
}

async function readJson($: Engine, path: string): Promise<unknown> {
  try {
    return JSON.parse(await $.fs.read(path))
  } catch {
    return undefined
  }
}

async function readLibrary($: Engine, root: string): Promise<Library> {
  const paths = await listJson($, root)
  const files = await Promise.all(paths.map(async path => ({ path, data: await readJson($, `${root}/${path}`) })))
  const { prompts, skipped } = buildPrompts(files)
  const raw = await readJson($, `${root}/profiles.json`)
  return { prompts, skipped, profiles: raw === undefined ? [] : parseProfiles(raw) }
}

/** Reads the library again: the chosen directory, else the first one found from the working directory. */
async function refresh($: Engine): Promise<void> {
  let root = await read($, dir)
  if (!root) {
    for (const candidate of candidates(cwd)) {
      if (await isLibrary($, candidate)) {
        root = candidate
        break
      }
    }
  }
  if (!root) {
    library = undefined
    await update($, problem, () => `No mcp-prompts library under ${cwd}. Run /prompt-library <path> with the repository or its data/prompts.`)
  } else {
    try {
      const read = await readLibrary($, root)
      library = { ...read, dir: root }
      await update($, problem, () => (read.prompts.length === 0 ? `No prompt files in ${root}.` : ''))
    } catch (error) {
      library = undefined
      await update($, problem, () => `Could not read ${root}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  await update($, loads, n => (n ?? 0) + 1)
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The first lines of a prompt, enough to recognise it. */
function preview(content: string): string {
  const lines = content.split('\n').filter(line => line.trim() !== '')
  const head = lines.slice(0, 6).join('\n')
  const cut = head.length > 480 ? `${head.slice(0, 480)}…` : head
  return lines.length > 6 && !cut.endsWith('…') ? `${cut}\n…` : cut
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    await $.command.register({
      name: 'prompt-library',
      description: 'Browse the mcp-prompts library in a pane',
      argumentHint: '[path to the repository or its data/prompts]',
    })
    // Reading ~100 files should not hold up the first prompt.
    $.clock.after(0, () => void refresh($))
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'prompt-library' }, async ($, e) => {
    const given = e.args.trim()
    if (given) {
      const root = await resolveLibrary($, given)
      if (!root) return { text: `No mcp-prompts library at ${given}: give the repository or its data/prompts directory.` }
      await update($, dir, () => root)
    }
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    await refresh($)

    return {
      text: library
        ? `Prompt library: ${count(library.prompts.length, 'prompt')} and ${count(library.profiles.length, 'profile')} from ${library.dir}.`
        : await read($, problem),
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const [loaded, why, chosen, search, opened] = await Promise.all([
      read($, loads),
      read($, problem),
      read($, profile),
      read($, query),
      read($, open),
    ])

    if (!library) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text dimColor>{loaded === 0 ? 'Reading the prompt library…' : why || 'No library loaded.'}</Text>
          {loaded > 0 && (
            <Box flexDirection="row">
              <Button key="reload" onPress={() => refresh($)}>
                Try again
              </Button>
            </Box>
          )}
        </Box>
      )
    }

    const lib = library
    const name = lib.profiles.some(one => one.name === chosen) ? chosen : 'all'
    const inProfile = servedBy(lib, name)
    const shown = searchPrompts(inProfile, search)
    const templates = inProfile.filter(prompt => prompt.isTemplate).length
    const described = lib.profiles.find(one => one.name === name)?.description
    const options = [
      { value: 'all', label: `Whole library (${lib.prompts.length})` },
      ...lib.profiles.map(one => ({ value: one.name, label: `${one.name} (${servedBy(lib, one.name).length})` })),
    ]

    const copy = async (press: UiPressArgument, text: string, what: string) => {
      const result = await $.ui.copy({ text, surface: press.surface })
      $.ui.toast(result.isCopied ? `Copied ${what}` : `Could not copy ${what} (${result.reason}); select it in the pane instead`)
    }

    const details = (prompt: LibraryPrompt) => (
      <Box flexDirection="column" paddingLeft={2} paddingBottom={1} gap={0}>
        <Text bold>{prompt.name}</Text>
        {prompt.description ? <Text dimColor>{prompt.description}</Text> : null}
        {prompt.tags.length > 0 ? <Text dimColor>tags: {prompt.tags.join(', ')}</Text> : null}
        {prompt.isTemplate && prompt.variables.length > 0 ? (
          <Text dimColor>variables: {prompt.variables.join(', ')}</Text>
        ) : null}
        <Box mono paddingY={1}>
          <Text dimColor>{preview(prompt.content)}</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button key={`copy-text:${prompt.id}`} onPress={press => copy(press, prompt.content, `the text of ${prompt.id}`)}>
            Copy text
          </Button>
          <Button key={`copy-id:${prompt.id}`} onPress={press => copy(press, prompt.id, prompt.id)}>
            Copy id
          </Button>
        </Box>
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          <Box flexGrow={1}>
            <Select key="profile" label="Profile" options={options} value={name} onSelect={value => update($, profile, () => value)} />
          </Box>
          <Button key="reload" onPress={() => refresh($)}>
            Reload
          </Button>
        </Box>
        {described ? <Text dimColor>{described}</Text> : null}
        <Box flexDirection="column">
          <Text>
            {count(inProfile.length, 'prompt')}: {inProfile.length - templates} plain, {count(templates, 'template')}
          </Text>
          <Box mono>
            <Text dimColor>{installCommand(name)}</Text>
          </Box>
          <Box flexDirection="row" gap={1}>
            <Button key="copy-install" onPress={press => copy(press, installCommand(name), 'the install command')}>
              Copy install
            </Button>
            <Button key="copy-url" onPress={press => copy(press, urlCommand(name), 'the hosted install command')}>
              Copy hosted install
            </Button>
          </Box>
        </Box>
        <Input
          key="query"
          placeholder="Search id, name, tag or group"
          value={search}
          onInput={value => update($, query, () => value)}
          onSubmit={value => update($, query, () => value)}
        />
        {shown.length === 0 ? <Text dimColor>Nothing here matches "{search}".</Text> : null}
        <Box flexDirection="column" overflowY="scroll">
          {shown.map(prompt => (
            <Box key={`item:${prompt.id}`} flexDirection="column">
              <Button
                key={`row:${prompt.id}`}
                plain
                onPress={() => update($, open, current => (current === prompt.id ? '' : prompt.id))}
              >
                {prompt.id} <Text dimColor>{prompt.isTemplate ? 'template' : 'prompt'} · {prompt.group || 'root'}</Text>
              </Button>
              {opened === prompt.id ? details(prompt) : null}
            </Box>
          ))}
        </Box>
        <Text dimColor>
          {lib.dir}
          {lib.skipped.length > 0 ? ` · ${lib.skipped.length} files the server skips` : ''}
        </Text>
      </Box>
    )
  })
}
