import { test, expect } from 'claude-code/testing'
import { pickProfile, visibleProfiles } from './pick'

const allowed = [
  { name: 'agent-workflow', description: 'checkpoints and hand-offs' },
  { name: 'software-dev', description: 'code projects' },
  { name: 'embedded-iot', description: 'firmware and devices' },
]

/** A classifier that gives one answer and records what it was asked. */
function fake(answer: string | undefined) {
  const calls: { text: string; labels: string[] }[] = []
  const classify = async (text: string, labels: string[]) => {
    calls.push({ text, labels })
    return answer
  }
  return { calls, classify }
}

// The real classifier named no label when labels carried the library's long descriptions, so the
// labels are bare names and the descriptions go with the request.
test('the labels are bare names, and the text holds each name, its description and the request', async () => {
  const { calls, classify } = fake('embedded-iot')
  expect(await pickProfile('flash the board', allowed, 'software-dev', classify)).toBe('embedded-iot')
  expect(calls).toEqual([{
    text: [
      'Which profile fits the request below? Answer none if none does.',
      '',
      'Profiles:',
      '- software-dev: code projects',
      '- embedded-iot: firmware and devices',
      '',
      'Request:',
      'flash the board',
    ].join('\n'),
    labels: ['software-dev', 'embedded-iot', 'none'],
  }])
})

test('none, no answer or an unknown answer keeps the previous pick', async () => {
  for (const answer of ['none', undefined, 'something else']) {
    expect(await pickProfile('yes, do it', allowed, 'software-dev', fake(answer).classify)).toBe('software-dev')
  }
})

test('a failing classifier keeps the previous pick', async () => {
  const classify = () => Promise.reject(new Error('no model'))
  expect(await pickProfile('fix it', allowed, undefined, classify)).toBe(undefined)
  expect(await pickProfile('fix it', allowed, 'software-dev', classify)).toBe('software-dev')
})

test('with only agent-workflow allowed the classifier is not asked', async () => {
  const { calls, classify } = fake('none')
  expect(await pickProfile('fix it', allowed.slice(0, 1), undefined, classify)).toBe(undefined)
  expect(calls).toEqual([])
})

test('a pick is visible with agent-workflow, and no pick shows all that is allowed', () => {
  expect(visibleProfiles(['agent-workflow', 'software-dev', 'embedded-iot'], 'embedded-iot'))
    .toEqual(['agent-workflow', 'embedded-iot'])
  expect(visibleProfiles(['agent-workflow', 'software-dev'], undefined)).toEqual(['agent-workflow', 'software-dev'])
})

test('at most the first 4000 characters of the request are sent', async () => {
  const { calls, classify } = fake('none')
  await pickProfile(`${'a'.repeat(4000)}TAIL`, allowed, undefined, classify)
  expect(calls[0]!.text.endsWith(`Request:\n${'a'.repeat(4000)}`)).toBe(true)
})
