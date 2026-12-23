import { test, expect } from 'claude-code/testing'
import { knownProfiles, membership } from './membership'

const library = (id: string) => ({ id, source: 'library' })
const served: Record<string, { id: string; source: string }[]> = {
  '': [library('checkpoint-review'), library('analyst'), library('gpio'), { id: 'mine', source: 'user' }],
  'agent-workflow': [library('checkpoint-review'), { id: 'mine', source: 'user' }],
  // 'gpio' here is the person's own prompt under a library id.
  'software-dev': [library('analyst'), { id: 'gpio', source: 'user' }],
}

/** An mcp-prompts over the lists above that records the arguments of each run. */
function fake() {
  const runs: string[][] = []
  const run = async (args: string[]) => {
    runs.push(args)
    const at = args.indexOf('--profile')
    return JSON.stringify({ served: served[at < 0 ? '' : args[at + 1] ?? ''] })
  }
  return { runs, run }
}

test('the profiles come with their names and descriptions', async () => {
  const runs: string[][] = []
  const profiles = await knownProfiles(async args => {
    runs.push(args)
    return JSON.stringify({ library: '/x', profiles: [{ name: 'software-dev', description: 'Code.', prompts: 13 }] })
  })
  expect(profiles).toEqual([{ name: 'software-dev', description: 'Code.' }])
  expect(runs).toEqual([['profiles', '--json']])
})

test('only library prompts belong to the library or to a profile', async () => {
  const { library: ids, byProfile } = await membership(fake().run, ['agent-workflow', 'software-dev'])
  expect([...ids]).toEqual(['checkpoint-review', 'analyst', 'gpio'])
  expect([...byProfile.keys()]).toEqual(['agent-workflow', 'software-dev'])
  expect([...(byProfile.get('agent-workflow') ?? [])]).toEqual(['checkpoint-review'])
  expect([...(byProfile.get('software-dev') ?? [])]).toEqual(['analyst'])
})

test('two allowed profiles make three catalog runs', async () => {
  const { runs, run } = fake()
  await membership(run, ['agent-workflow', 'software-dev'])
  expect(runs).toEqual([
    ['catalog', '--json'],
    ['catalog', '--profile', 'agent-workflow', '--json'],
    ['catalog', '--profile', 'software-dev', '--json'],
  ])
})

test('a failed run fails the membership', async () => {
  const { run } = fake()
  const failing = async (args: string[]) => {
    if (args.includes('software-dev')) throw new Error('exit 2')
    return run(args)
  }
  await expect(membership(failing, ['agent-workflow', 'software-dev'])).rejects.toThrow('exit 2')
})
