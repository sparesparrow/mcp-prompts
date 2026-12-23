// list_prompts without the hidden prompts, paged the way the server pages it.

export type Summary = { id: string } & Record<string, unknown>

/** The most summaries the server returns in one call. */
const FETCH_LIMIT = 50

/**
 * One page of the prompts that are not hidden. `fetch` is list_prompts with the caller's own
 * filters; all of its pages are read, so that total, has_more and next_offset count what is left.
 */
export async function filteredPage(
  fetch: (limit: number, offset: number) => Promise<{ prompts: Summary[]; has_more: boolean }>,
  hidden: Set<string>,
  limit = 20,
  offset = 0,
): Promise<{
  total: number
  count: number
  offset: number
  limit: number
  has_more: boolean
  next_offset?: number
  prompts: Summary[]
}> {
  const matches: Summary[] = []
  for (let start = 0, more = true; more; start += FETCH_LIMIT) {
    const page = await fetch(FETCH_LIMIT, start)
    matches.push(...page.prompts.filter(prompt => !hidden.has(prompt.id)))
    more = page.has_more
  }
  const prompts = matches.slice(offset, offset + limit)
  const hasMore = offset + prompts.length < matches.length
  return {
    total: matches.length,
    count: prompts.length,
    offset,
    limit,
    has_more: hasMore,
    ...(hasMore ? { next_offset: offset + prompts.length } : {}),
    prompts,
  }
}
