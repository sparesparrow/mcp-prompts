// Which of the allowed profiles one prompt gets.

export type Profile = { name: string; description: string }

const ALWAYS = 'agent-workflow'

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
  const choices = allowed
    .filter(profile => profile.name !== ALWAYS)
    .map(profile => ({ name: profile.name, label: `${profile.name}: ${profile.description}` }))
  if (choices.length === 0) return previous
  let answer: string | undefined
  try {
    answer = await classify(text, [...choices.map(choice => choice.label), 'none'])
  } catch {
    return previous
  }
  return choices.find(choice => choice.label === answer)?.name ?? previous
}

/** The profiles to list: agent-workflow and the pick, or everything allowed while there is no pick. */
export function visibleProfiles(allowed: string[], pick: string | undefined): string[] {
  return pick === undefined ? allowed : [ALWAYS, pick]
}
