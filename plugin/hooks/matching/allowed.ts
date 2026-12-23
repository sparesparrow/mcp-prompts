// Which profiles of the library this session is about. A relevance filter for what gets listed.

export type RepoFacts = {
  /** Names of the files in the session's directory and the repository's root. */
  rootFiles: string[]
  /** Whether there is an AndroidManifest.xml, wherever it lies. */
  hasAndroidManifest: boolean
  /** Texts of the .mcp.json files found, the nearest to the session last. */
  mcpJsons?: string[]
  /** Names of the session's commands and skills. */
  commandNames: string[]
}

const ALWAYS = 'agent-workflow'

const MANIFESTS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'CMakeLists.txt', 'pom.xml', 'Makefile', 'conanfile.py',
  'requirements.txt', 'setup.py', 'Gemfile', 'composer.json', 'deno.json']
const MANIFEST_SUFFIXES = ['.csproj', '.sln']
const EMBEDDED = ['platformio.ini', 'build.gradle', 'build.gradle.kts', 'AndroidManifest.xml']

/**
 * The profiles allowed in this session, agent-workflow first. The first source that names a known
 * profile decides: the setting, then the repository's .mcp.json, then what the repository holds.
 */
export function allowedProfiles(setting: string | undefined, facts: RepoFacts, known: string[]): string[] {
  const sources = [() => splitNames(setting), () => declaredProfiles(facts.mcpJsons ?? []), () => ruleProfiles(facts)]
  for (const source of sources) {
    const names = source().filter(name => known.includes(name))
    if (names.length > 0) return Array.from(new Set([ALWAYS, ...names]))
  }
  return [ALWAYS]
}

function splitNames(list: unknown): string[] {
  if (typeof list !== 'string') return []
  return list.split(',').map(name => name.trim()).filter(name => name !== '')
}

/** What one mcp-prompts server of a .mcp.json says for an option, by where it is said. */
type Declared = (flag: string, variable: string) => string[]

/**
 * The mcp-prompts servers of the .mcp.json files; a later file wins by server name. As in the server,
 * every flag counts and flags override the environment. A server reached by url has only its query.
 */
function ourServers(mcpJsons: string[]): Declared[] {
  const servers = new Map<string, unknown>()
  for (const mcpJson of mcpJsons) {
    let config: unknown
    try {
      config = JSON.parse(mcpJson)
    } catch {
      continue
    }
    for (const [name, server] of Object.entries(asRecord(asRecord(config).mcpServers))) servers.set(name, server)
  }
  return Array.from(servers).flatMap(([name, value]) => {
    const server = asRecord(value)
    const args = Array.isArray(server.args) ? server.args.filter((arg): arg is string => typeof arg === 'string') : []
    const texts = [name, server.command, server.url, ...args]
    if (!texts.some(text => typeof text === 'string' && text.includes('mcp-prompts'))) return []
    const declared: Declared = (flag, variable) => {
      const flags = args.flatMap((arg, i) => {
        if (arg === `--${flag}`) return splitNames(args[i + 1])
        return arg.startsWith(`--${flag}=`) ? splitNames(arg.slice(flag.length + 3)) : []
      })
      if (flags.length > 0) return flags
      const fromEnv = splitNames(asRecord(server.env)[variable])
      return fromEnv.length > 0 ? fromEnv : queryValues(server.url, flag).flatMap(splitNames)
    }
    return [declared]
  })
}

function queryValues(url: unknown, key: string): string[] {
  if (typeof url !== 'string') return []
  try {
    return new URL(url).searchParams.getAll(key)
  } catch {
    return []
  }
}

/** The profiles that the mcp-prompts servers of the .mcp.json files are started with. */
function declaredProfiles(mcpJsons: string[]): string[] {
  return ourServers(mcpJsons).flatMap(declared => declared('profile', 'MCP_PROMPTS_PROFILE'))
}

/** Whether such a server serves chosen prompts or templates, a selection profiles cannot express. */
export function isNarrowed(mcpJsons: string[]): boolean {
  const options = [['prompts', 'MCP_PROMPTS_PROMPTS'], ['templates', 'MCP_PROMPTS_TEMPLATES']] as const
  return ourServers(mcpJsons).some(declared =>
    options.some(([flag, variable]) => declared(flag, variable).some(entry => entry !== 'all')))
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function ruleProfiles({ rootFiles, hasAndroidManifest, commandNames }: RepoFacts): string[] {
  const isEmbedded = hasAndroidManifest || rootFiles.some(file => EMBEDDED.includes(file) || file.endsWith('.ino'))
  const names: string[] = []
  if (isEmbedded || rootFiles.some(file => MANIFESTS.includes(file) || MANIFEST_SUFFIXES.some(end => file.endsWith(end)))) names.push('software-dev')
  if (isEmbedded) names.push('embedded-iot')
  if (commandNames.some(name => name.endsWith('liberty-citations'))) names.push('liberty-citations')
  return names
}
