// Wires the matching to Claude Code's events. It filters what is listed for relevance only: on any
// failure the call or prompt goes on as it was. A failure is reported once; a load that keeps
// failing shows two notices, one when it first fails and one when it is given up for the session.
// A slow load passes calls and prompts through with no notice, and a slow classifier keeps the
// previous pick.

import type { EngineInterface, PluginOptions, Register } from 'claude-code'
import { allowedProfiles, isNarrowed, type RepoFacts } from './allowed'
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
    // --prefix: npx in a checkout of this package would take it for the package and find no binary.
    const argv = ['npx', '-y', '--prefix', `${$.plugin.root}/npmrc`, '--package', PACKAGE, 'mcp-prompts', ...args]
    const { exitCode, stdout, stderr } = await $.process.run(argv, { env, timeoutMs: 30_000 })
    if (exitCode !== 0) {
      throw new Error(`mcp-prompts ${args.join(' ')} exited ${exitCode}: ${stderr.trim().split('\n').pop() ?? ''}`)
    }
    return stdout
  }
}

/** The repository's root, when there is one, then the session's directory when it is another. */
async function roots($: EngineInterface): Promise<string[]> {
  const repoRoot = (await $.session.repo())?.root
  const sessionRoot = await $.session.root()
  return Array.from(new Set([...(typeof repoRoot === 'string' && repoRoot !== '' ? [repoRoot] : []), sessionRoot]))
}

async function factsAt($: EngineInterface, root: string) {
  const rootFiles = (await $.fs.list(root)).filter(entry => entry.kind !== 'dir').map(entry => entry.name)
  const manifests = await Promise.all(MANIFEST_PATHS.map(path => $.fs.exists(`${root}/${path}`)))
  const mcpJson = rootFiles.includes('.mcp.json') ? String(await $.fs.read(`${root}/.mcp.json`)) : undefined
  return { rootFiles, hasAndroidManifest: manifests.includes(true), mcpJson }
}

async function repoFacts($: EngineInterface): Promise<RepoFacts> {
  const found = await Promise.all((await roots($)).map(root => factsAt($, root)))
  return {
    rootFiles: found.flatMap(facts => facts.rootFiles),
    hasAndroidManifest: found.some(facts => facts.hasAndroidManifest),
    mcpJsons: found.flatMap(facts => (facts.mcpJson === undefined ? [] : [facts.mcpJson])),
    commandNames: (await $.command.list()).map(command => command.name),
  }
}

/** null: this repository is left unfiltered. */
async function readSession($: EngineInterface, options: PluginOptions): Promise<Session | null> {
  const run = runner($, options)
  const [profiles, facts] = await Promise.all([knownProfiles(run), repoFacts($)])
  // Working out what such a selection holds is the server's job; filtering by profile could refuse
  // ids the project asked for.
  if (isNarrowed(facts.mcpJsons ?? [])) return null
  const setting = typeof options.profiles === 'string' ? options.profiles : undefined
  const names = allowedProfiles(setting, facts, profiles.map(profile => profile.name))
  const allowed = names.map(name => profiles.find(profile => profile.name === name) ?? { name, description: '' })
  return { allowed, names, ...(await membership(run, names)) }
}

const idsOf = (session: Session, profiles: string[]) =>
  new Set(profiles.flatMap(name => [...(session.byProfile.get(name) ?? [])]))

/** The longest a call or a prompt is held for the load: under the 10 s a hook is given. */
const WAIT_MS = 5_000

/** The longest a prompt is held for the classifier; with the load's wait, still under 10 s. */
const CLASSIFY_MS = 3_000

/** What one load of the module remembers. */
type State = { loading?: Promise<Session | null | undefined>; failures: number; pick?: string; isReported?: boolean }

const reasonOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

async function report($: EngineInterface, state: State, reason: unknown) {
  if (state.isReported) return
  state.isReported = true
  await $.ui.toast(`Prompt matching is off for this call: ${reasonOf(reason)}`)
}

/**
 * The one load under way or done; undefined is a failed one. A first failure is retried by a later
 * call, a second is kept, so an offline session does not wait for npx at every prompt.
 */
function load($: EngineInterface, options: PluginOptions, state: State): Promise<Session | null | undefined> {
  return (state.loading ??= readSession($, options).catch(async error => {
    state.failures++
    if (state.failures === 1) {
      state.loading = undefined
      await report($, state, error)
    } else {
      await $.ui.toast(`Prompt matching is off for this session: ${reasonOf(error)}`)
    }
    return undefined
  }))
}

/** What `work` resolves to, or undefined once `ms` have passed; `work` goes on either way. */
async function within<T>($: EngineInterface, ms: number, work: Promise<T>): Promise<T | undefined> {
  let stop = () => {}
  const late = new Promise<undefined>(resolve => {
    stop = $.clock.after(ms, () => resolve(undefined)).cancel
  })
  try {
    return await Promise.race([work, late])
  } finally {
    stop()
  }
}

/** The load, waited for a short while: a slow one goes on and serves a later call. */
const loadSoon = ($: EngineInterface, options: PluginOptions, state: State) => within($, WAIT_MS, load($, options, state))

const EVAL = 'match-eval'

/** How one sample was classified: a profile, `none`, or why there was neither. */
async function classified($: EngineInterface, text: string, profiles: Profile[]): Promise<string> {
  let raw: string | undefined
  let failure: string | undefined
  const pick = await pickProfile(text, profiles, undefined, async (prompt, labels) => {
    try {
      raw = await $.model.classify(prompt, labels)
    } catch (error) {
      failure = reasonOf(error)
      throw error
    }
    return raw
  })
  // In a session no answer leaves the pick alone, as none does; here only a real none counts.
  if (failure !== undefined) return `error: ${failure}`
  return pick ?? (raw === 'none' ? 'none' : 'no answer')
}

/** Classifies samples.json against every profile of the library: the score, then the misses. */
async function matchEval($: EngineInterface, options: PluginOptions): Promise<string> {
  try {
    const profiles = await knownProfiles(runner($, options))
    const file = String(await $.fs.read(`${$.plugin.root}/hooks/matching/samples.json`))
    const samples = JSON.parse(file) as { text: string; expect: string }[]
    const misses: string[] = []
    for (const sample of samples) {
      const got = await classified($, sample.text, profiles)
      if (got !== sample.expect) misses.push(`miss: "${sample.text}" expected ${sample.expect}, got ${got}`)
    }
    return [`${samples.length - misses.length}/${samples.length}`, ...misses].join('\n')
  } catch (error) {
    return `${EVAL} could not run: ${reasonOf(error)}`
  }
}

export const register: Register = (on, options) => {
  if (options.matching === 'off') return

  const state: State = { failures: 0 }

  on('session.start', async ($, e, next) => {
    // Not waited for: the session starts while npx runs. A failure is reported by load.
    load($, options, state).catch(() => {})
    await $.command.register({
      name: EVAL,
      description: 'Score prompt matching on the sample requests (calls the model once per sample)',
      isHidden: true,
    })
    return next(e)
  }).catch(async ($, e, next) => {
    await report($, state, next.error.message)
    return next(e)
  })

  on('command.run', { command: EVAL }, async $ => ({ text: await matchEval($, options) }))

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    const session = await loadSoon($, options, state)
    if (!session) return next(e)
    const previous = state.pick
    state.pick = await pickProfile(e.text, session.allowed, previous, async (text, labels) => {
      try {
        return await within($, CLASSIFY_MS, $.model.classify(text, labels))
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
    const session = await loadSoon($, options, state)
    if (!session) return next(e)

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
          throw new Error('list_prompts answered with no page of prompts')
        },
        hidden,
        limit as number | undefined,
        offset as number | undefined,
      )
      return { result: JSON.stringify(page) }
    } catch (error) {
      if (!unread) throw error
      // A refusal or an error of the server's comes back as it came.
      if (unread.deny !== undefined || unread.isError) return unread
      // Anything else is not filtered: the caller's own query is asked, not the one made for filtering.
      await report($, state, error)
      return next(e)
    }
  }).catch(async ($, e, next) => {
    await report($, state, next.error.message)
    return next(e)
  })
}

/** The page a list_prompts answer holds, in its result or its text, unless it is an error or has none. */
function pageOf(answer: { result?: unknown; text?: string; isError?: boolean }): { prompts: Summary[]; has_more: boolean } | undefined {
  if (answer.isError) return undefined
  for (const source of [answer.result, answer.text]) {
    if (typeof source !== 'string') continue
    try {
      const page = JSON.parse(source) as { prompts?: unknown; has_more?: unknown }
      if (Array.isArray(page?.prompts)) return { prompts: page.prompts as Summary[], has_more: page.has_more === true }
    } catch {
      // Not JSON; the other source may be.
    }
  }
  return undefined
}
