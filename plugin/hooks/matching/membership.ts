// Which prompt ids each profile holds, as the server's own catalog command lists them.

import type { Profile } from './pick'

/** The published server that is asked: the one plugin/.mcp.json starts. */
export const PACKAGE = '@sparesparrow/mcp-prompts@4.5.1'

/** Resolves to the stdout of `mcp-prompts <args>` and rejects on a non-zero exit. */
export type Run = (args: string[]) => Promise<string>

/** Every profile the library defines. */
export async function knownProfiles(run: Run): Promise<Profile[]> {
  const { profiles } = JSON.parse(await run(['profiles', '--json'])) as { profiles: Profile[] }
  return profiles.map(({ name, description }) => ({ name, description }))
}

/**
 * The library's ids, and those of each allowed profile. The person's own prompts are in neither,
 * even one that reuses a library id, so filtering never touches them.
 */
export async function membership(
  run: Run,
  allowed: string[],
): Promise<{ library: Set<string>; byProfile: Map<string, Set<string>> }> {
  const [library, ...perProfile] = await Promise.all([
    libraryIds(run, []),
    ...allowed.map(async name => [name, await libraryIds(run, ['--profile', name])] as const),
  ])
  return { library, byProfile: new Map(perProfile) }
}

async function libraryIds(run: Run, selection: string[]): Promise<Set<string>> {
  const { served } = JSON.parse(await run(['catalog', ...selection, '--json'])) as { served: { id: string; source: string }[] }
  return new Set(served.filter(prompt => prompt.source === 'library').map(prompt => prompt.id))
}
