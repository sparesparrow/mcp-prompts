// Wires the matching to Claude Code's events. It filters what is listed for relevance only: on any
// failure the call or prompt goes on as it was, with one notice per session.

import type { EngineInterface, PluginOptions, Register } from 'claude-code'
import { allowedProfiles, type RepoFacts } from './allowed'
import { knownProfiles, membership, PACKAGE, type Run } from './membership'
import { filteredPage, type Summary } from './page'
import { pickProfile, visibleProfiles, type Profile } from './pick'

const TOOLS = /^mcp__(plugin_mcp-prompts_prompts|mcp-prompts)__(list_prompts|get_prompt|apply_template)$/

/** Listed and allowed whatever the catalog says. */
const CHECKPOINT = 'checkpoint-review'

const MANIFEST_PATHS = [
  'AndroidManifest.xml',
  'src/main/AndroidManifest.xml',
  'app/src/main/AndroidManifest.xml',
  'android/app/src/main/AndroidManifest.xml',
]

/** What is worked out once per session. */
type Session = {
  allowed: Profile[]
  names: string[]
  library: Set<string>
  byProfile: Map<string, Set<string>>
}

/** The mcp-prompts that plugin/.mcp.json starts, but serving the whole library. */
function runner($: EngineInterface, options: PluginOptions): Run {
  const setting = (name: string, fallback = '') => {
    const value = options[name]
    return typeof value === 'string' && value !== '' ? value : fallback
  }
  const env = {
    NPM_CONFIG_USERCONFIG: `${$.plugin.root}/npmrc/${setting('registry', 'github')}.npmrc`,
    NODE_AUTH_TOKEN: setting('github_token'),
    PROMPTS_EXTRA_DIRS: setting('prompts_dir'),
    PROMPTS_CATALOG_URL: setting('catalog_url'),
    // An inherited selection would narrow the library; the server takes an empty value as unset.
    MCP_PROMPTS_PROFILE: '',
    MCP_PROMPTS_PROMPTS: '',
    MCP_PROMPTS_TEMPLATES: '',
    MCP_PROMPTS_EXCLUDE: '',
  }
  return async args => {
    const argv = ['npx', '-y', '--package', PACKAGE, 'mcp-prompts', ...args]
    const { exitCode, stdout, stderr } = await $.process.run(argv, { env, timeoutMs: 30_000 })
    if (exitCode !== 0) {
      throw new Error(`mcp-prompts ${args.join(' ')} exited ${exitCode}: ${stderr.trim().split('\n').pop() ?? ''}`)
    }
    return stdout
  }
}

async function repoFacts($: EngineInterface): Promise<RepoFacts> {
  const root = await $.session.root()
  const rootFiles = (await $.fs.list(root)).filter(entry => entry.kind !== 'dir').map(entry => entry.name)
  const manifests = await Promise.all(MANIFEST_PATHS.map(path => $.fs.exists(`${root}/${path}`)))
  const mcpJson = rootFiles.includes('.mcp.json') ? String(await $.fs.read(`${root}/.mcp.json`)) : undefined
  const commandNames = (await $.command.list()).map(command => command.name)
  return { rootFiles, hasAndroidManifest: manifests.includes(true), mcpJson, commandNames }
}

async function readSession($: EngineInterface, options: PluginOptions): Promise<Session> {
  const run = runner($, options)
  const [profiles, facts] = await Promise.all([knownProfiles(run), repoFacts($)])
  const setting = typeof options.profiles === 'string' ? options.profiles : undefined
  const names = allowedProfiles(setting, facts, profiles.map(profile => profile.name))
  const allowed = names.map(name => profiles.find(profile => profile.name === name) ?? { name, description: '' })
  return { allowed, names, ...(await membership(run, names)) }
}

const idsOf = (session: Session, profiles: string[]) =>
  new Set(profiles.flatMap(name => [...(session.byProfile.get(name) ?? [])]))

/** What one load of the module remembers. */
type State = { loading?: Promise<Session>; pick?: string; isReported?: boolean }

// A failed load is kept too, so an offline session does not wait for npx at every prompt.
function load($: EngineInterface, options: PluginOptions, state: State): Promise<Session> {
  return (state.loading ??= readSession($, options))
}

async function report($: EngineInterface, state: State, reason: unknown) {
  if (state.isReported) return
  state.isReported = true
  await $.ui.toast(`Prompt matching is off for this call: ${reason instanceof Error ? reason.message : String(reason)}`)
}

export const register: Register = (on, options) => {
  if (options.matching === 'off') return

  const state: State = {}

  on('session.start', async ($, e, next) => {
    await load($, options, state)
    return next(e)
  }).catch(async ($, e, next) => {
    await report($, state, next.error.message)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    const session = await load($, options, state)
    const previous = state.pick
    state.pick = await pickProfile(e.text, session.allowed, previous, async (text, labels) => {
      try {
        return await $.model.classify(text, labels)
      } catch (error) {
        await report($, state, error)
        throw error
      }
    })
    const { pick } = state
    if (pick === undefined || pick === previous) return next(e)
    const ids = [...idsOf(session, [pick])]
    if (ids.length === 0) return next(e)
    const line = `Stored prompts that fit this request (profile ${pick}): ${ids.join(', ')}. Use get_prompt or apply_template.`
    return next({ ...e, context: [...(e.context ?? []), line] })
  }).catch(async ($, e, next) => {
    await report($, state, next.error.message)
    return next(e)
  })

  on('tool.call', { tool: TOOLS }, async ($, e, next) => {
    // Everything that can fail comes before the first next(), so .catch passes the caller's own call on.
    const session = await load($, options, state)

    if (!String(e.tool).endsWith('__list_prompts')) {
      const { id } = e as { id?: unknown }
      const isOutside = typeof id === 'string' && id !== CHECKPOINT && session.library.has(id) && !idsOf(session, session.names).has(id)
      if (!isOutside) return next(e)
      return {
        deny: `"${id}" is outside the prompts this repository allows (${session.names.join(', ')}). Set the plugin's "profiles" setting to include its profile.`,
      }
    }

    // Arguments the server refuses are left for it to refuse.
    const { limit, offset } = e as { limit?: unknown; offset?: unknown }
    const isWhole = (value: unknown, min: number, max: number) =>
      value === undefined || (Number.isInteger(value) && (value as number) >= min && (value as number) <= max)
    if (!isWhole(limit, 1, 50) || !isWhole(offset, 0, Number.MAX_SAFE_INTEGER)) return next(e)

    const visible = idsOf(session, e.agentId ? session.names : visibleProfiles(session.names, state.pick))
    const hidden = new Set([...session.library].filter(id => id !== CHECKPOINT && !visible.has(id)))

    let unread: Awaited<ReturnType<typeof next>> | undefined
    try {
      const page = await filteredPage(
        async (pageLimit, pageOffset) => {
          const answer = await next({ ...e, limit: pageLimit, offset: pageOffset } as typeof e)
          const body = pageOf(answer)
          if (body) return body
          unread = answer
          throw new Error('not a page of prompts')
        },
        hidden,
        limit as number | undefined,
        offset as number | undefined,
      )
      return { result: JSON.stringify(page) }
    } catch (error) {
      // An error or other text from the server comes back as it came.
      if (unread) return unread
      throw error
    }
  }).catch(async ($, e, next) => {
    await report($, state, next.error.message)
    return next(e)
  })
}

/** The page a list_prompts answer holds, unless it is a refusal, an error or other text. */
function pageOf(answer: { result?: unknown; isError?: boolean }): { prompts: Summary[]; has_more: boolean } | undefined {
  if (answer.isError || typeof answer.result !== 'string') return undefined
  try {
    const page = JSON.parse(answer.result) as { prompts?: unknown; has_more?: unknown }
    return Array.isArray(page?.prompts) ? { prompts: page.prompts as Summary[], has_more: page.has_more === true } : undefined
  } catch {
    return undefined
  }
}
