// Which profiles of the library this session is about. A relevance filter for what gets listed.

export type RepoFacts = {
  /** Names of the files in the repository root. */
  rootFiles: string[]
  /** Whether there is an AndroidManifest.xml, wherever it lies. */
  hasAndroidManifest: boolean
  /** Text of the repository's .mcp.json, when it has one. */
  mcpJson?: string
  /** Names of the session's commands and skills. */
  commandNames: string[]
}

const ALWAYS = 'agent-workflow'

const MANIFESTS = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'CMakeLists.txt', 'pom.xml', 'Makefile', 'conanfile.py']
const EMBEDDED = ['platformio.ini', 'build.gradle', 'build.gradle.kts', 'AndroidManifest.xml']

/**
 * The profiles allowed in this session, agent-workflow first. The first source that names a known
 * profile decides: the setting, then the repository's .mcp.json, then what the repository holds.
 */
export function allowedProfiles(setting: string | undefined, facts: RepoFacts, known: string[]): string[] {
  const sources = [() => splitNames(setting), () => declaredProfiles(facts.mcpJson), () => ruleProfiles(facts)]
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

/** The profiles that the mcp-prompts servers of a .mcp.json are started with. */
function declaredProfiles(mcpJson: string | undefined): string[] {
  let config: unknown
  try {
    config = JSON.parse(mcpJson ?? '')
  } catch {
    return []
  }
  return Object.entries(asRecord(asRecord(config).mcpServers)).flatMap(([name, value]) => {
    const server = asRecord(value)
    const args = Array.isArray(server.args) ? server.args.filter((arg): arg is string => typeof arg === 'string') : []
    const isOurs = [name, server.command, ...args].some(text => typeof text === 'string' && text.includes('mcp-prompts'))
    if (!isOurs) return []
    // As in the server: every --profile counts, and flags override the environment.
    const flags = args.flatMap((arg, i) => {
      if (arg === '--profile') return splitNames(args[i + 1])
      return arg.startsWith('--profile=') ? splitNames(arg.slice('--profile='.length)) : []
    })
    return flags.length > 0 ? flags : splitNames(asRecord(server.env).MCP_PROMPTS_PROFILE)
  })
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function ruleProfiles({ rootFiles, hasAndroidManifest, commandNames }: RepoFacts): string[] {
  const isEmbedded = hasAndroidManifest || rootFiles.some(file => EMBEDDED.includes(file) || file.endsWith('.ino'))
  const names: string[] = []
  if (isEmbedded || rootFiles.some(file => MANIFESTS.includes(file))) names.push('software-dev')
  if (isEmbedded) names.push('embedded-iot')
  if (commandNames.some(name => name.endsWith('liberty-citations'))) names.push('liberty-citations')
  return names
}
