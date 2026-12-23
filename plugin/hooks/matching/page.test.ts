import { test, expect } from 'claude-code/testing'
import { filteredPage } from './page'

const all = Array.from({ length: 120 }, (_, i) => ({ id: `p${i}` }))
const evens = new Set(all.filter((_, i) => i % 2 === 0).map(prompt => prompt.id))

/** A list_prompts over the 120 prompts that records the offsets it was asked for. */
function fake() {
  const offsets: number[] = []
  const fetch = async (limit: number, offset: number) => {
    offsets.push(offset)
    return { prompts: all.slice(offset, offset + limit), has_more: offset + limit < all.length }
  }
  return { offsets, fetch }
}

test('hidden prompts are left out before the first page is cut', async () => {
  const { offsets, fetch } = fake()
  const page = await filteredPage(fetch, evens)
  expect(page.total).toBe(60)
  expect(page.count).toBe(20)
  expect(page.offset).toBe(0)
  expect(page.limit).toBe(20)
  expect(page.prompts[0]).toEqual({ id: 'p1' })
  expect(page.has_more).toBe(true)
  expect(page.next_offset).toBe(20)
  expect(offsets).toEqual([0, 50, 100])
})

test('the last page says there is no more', async () => {
  const page = await filteredPage(fake().fetch, evens, 50, 50)
  expect(page.count).toBe(10)
  expect(page.prompts[0]).toEqual({ id: 'p101' })
  expect(page.has_more).toBe(false)
  expect('next_offset' in page).toBe(false)
})

test('an offset beyond the filtered total gives an empty page', async () => {
  const page = await filteredPage(fake().fetch, evens, 20, 200)
  expect(page.total).toBe(60)
  expect(page.count).toBe(0)
  expect(page.prompts).toEqual([])
  expect(page.has_more).toBe(false)
  expect('next_offset' in page).toBe(false)
})
