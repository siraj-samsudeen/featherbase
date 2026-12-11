// #1555: the report engines, beyond the spec's scenarios (apps/server/test/scenarios/embedded-reports.test.ts):
// each way a Dive can fail to open, and what is kept of the engine's answer. Made-up ids and tokens.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { REPORT_ANSWER_CHARS, REPORT_ENGINES, REPORT_OPEN_TIMEOUT_MS, reportsFor } from '../src/index'

const ASK = { engine: 'motherduck_dive', id: 'made up/dive', account: 'svc-made-up', token: 'token-made-up', state: {} }
const answering = (respond: () => Response | Promise<Response>) => reportsFor([], { fetch: async () => respond() })

describe('opening a report through its engine', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('names the engine it does not have, and asks nothing', async () => {
    expect(await reportsFor().open({ ...ASK, engine: 'crystal_ball' })).toEqual({ failed: 'no report engine "crystal_ball"', tooLarge: false, bytes: 0 })
  })

  it('reaches the engine by the platform\'s own fetch when the read gives none, with the Dive\'s id made safe for an address', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return new Response(JSON.stringify({ session: 's' })) })
    expect(await reportsFor().open(ASK)).toMatchObject({ frame: 'https://embed-motherduck.com/sandbox/#session=s' })
    expect(asked).toEqual(['https://api.motherduck.com/v1/dives/made%20up%2Fdive/embed-session'])
  })

  it('says an ask was too large when the engine answers 413', async () => {
    expect(await answering(() => new Response('too big', { status: 413 })).open(ASK)).toMatchObject({ failed: 'embed API answered HTTP 413', answer: 'too big', tooLarge: true })
  })

  it('does not open on an answer that is not JSON, holds no session, or cannot be read', async () => {
    expect(await answering(() => new Response('<html>', { status: 200 })).open(ASK)).toMatchObject({ failed: 'embed API answered HTTP 200', answer: '<html>' })
    expect(await answering(() => new Response('null', { status: 200 })).open(ASK)).toMatchObject({ failed: 'embed API answered HTTP 200' })
    expect(await answering(() => new Response(JSON.stringify({ session: 7 }), { status: 200 })).open(ASK)).toMatchObject({ failed: 'embed API answered HTTP 200' })
    const unreadable = { ok: true, status: 200, text: () => Promise.reject(new Error('cut off')) } as unknown as Response
    expect(await answering(() => unreadable).open(ASK)).toMatchObject({ failed: 'embed API answered HTTP 200', answer: '' })
  })

  it('says the engine was unreachable, by the kind of error and nothing of its text', async () => {
    expect(await reportsFor([], { fetch: () => Promise.reject(new TypeError('fetch failed: token-made-up')) }).open(ASK))
      .toEqual({ failed: 'embed API unreachable: TypeError', tooLarge: false, bytes: 45 })
    expect(await reportsFor([], { fetch: () => Promise.reject(null) }).open(ASK)).toMatchObject({ failed: 'embed API unreachable: error' })
  })

  it('gives up after the time allowed, and says the engine gave no answer', async () => {
    vi.useFakeTimers()
    try {
      const opening = reportsFor([], { fetch: (_url, init) => new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) }).open(ASK)
      await vi.advanceTimersByTimeAsync(REPORT_OPEN_TIMEOUT_MS)
      expect(await opening).toMatchObject({ failed: `embed API gave no answer in ${REPORT_OPEN_TIMEOUT_MS} ms`, tooLarge: false })
    } finally { vi.useRealTimers() }
  })

  it('blanks every secret in what it keeps of the answer, the longer first, and cuts it short', async () => {
    const reports = reportsFor([], { secrets: { A: 'abc', B: 'abc-long', EMPTY: '' }, fetch: async () => new Response(`abc-long then abc ${'x'.repeat(600)}`, { status: 500 }) })
    const answer = await reports.open(ASK) as { answer: string }
    expect(answer.answer.startsWith('[secret] then [secret] xxx')).toBe(true)
    expect(answer.answer).toHaveLength(REPORT_ANSWER_CHARS)
  })

  it('names where each engine\'s frames are served', () => {
    expect(REPORT_ENGINES.motherduck_dive.frameOrigin).toBe('https://embed-motherduck.com')
  })
})
