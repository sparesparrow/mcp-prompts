// Which of the allowed profiles one prompt gets.

export type Profile = { name: string; description: string }

const ALWAYS = 'agent-workflow'

/** How much of a request the classifier is given. */
const MAX_REQUEST = 4_000

/**
 * The profile the request is about, as judged by `classify`. The previous pick stays when the
 * classifier answers none, gives no answer or fails, as on a short follow-up.
 */
export async function pickProfile(
  text: string,
  allowed: Profile[],
  previous: string | undefined,
  classify: (text: string, labels: string[]) => Promise<string | undefined>,
): Promise<string | undefined> {
  const choices = allowed.filter(profile => profile.name !== ALWAYS)
  if (choices.length === 0) return previous
  // Labels are bare names: the model named none when `name: description` labels carried the
  // library's long descriptions.
  const question = [
    'Which profile fits the request below? Answer none if none does.',
    '',
    'Profiles:',
    ...choices.map(profile => `- ${profile.name}: ${profile.description}`),
    '',
    'Request:',
    text.slice(0, MAX_REQUEST),
  ].join('\n')
  let answer: string | undefined
  try {
    answer = await classify(question, [...choices.map(profile => profile.name), 'none'])
  } catch {
    return previous
  }
  return choices.find(profile => profile.name === answer)?.name ?? previous
}

/** The profiles to list: agent-workflow and the pick, or everything allowed while there is no pick. */
export function visibleProfiles(allowed: string[], pick: string | undefined): string[] {
  return pick === undefined ? allowed : [ALWAYS, pick]
}
