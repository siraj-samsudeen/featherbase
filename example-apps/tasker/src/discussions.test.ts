import { describe, expect, it, vi } from 'vitest'
vi.mock('./api', () => ({ api: {}, listAllResources: vi.fn() }))
const { hasUnreadActivity, replyLabel } = await import('./discussions')
import type { Message } from './discussions'

const message = (row: Partial<Message>): Message => ({
  row_id: 'DISC-1', task: 'TASK-1', kind: 'Question', body: 'Which billing type?', parent_message: null,
  reply_needed_from: null, reply_cycle: 0, resolved: false, created_by: 'siraj',
  created_at: '2026-11-04T07:00:00Z', updated_at: '2026-11-04T07:00:00Z', ...row,
})

describe('unread discussion activity', () => {
  it('does not mark your own question unread for you', () => {
    const question = message({})
    expect(hasUnreadActivity(question, [question], 'siraj', 0)).toBe(false)
    expect(hasUnreadActivity(question, [question], 'shahul', 0)).toBe(true)
  })

  it('marks a reply from someone else unread until it has been seen', () => {
    const question = message({})
    const reply = message({ row_id: 'DISC-2', kind: 'Reply', parent_message: 'DISC-1', created_by: 'shahul', created_at: '2026-11-04T07:05:00Z', updated_at: '2026-11-04T07:05:00Z' })
    expect(hasUnreadActivity(question, [question, reply], 'siraj', 0)).toBe(true)
    expect(hasUnreadActivity(question, [question, reply], 'siraj', Date.parse('2026-11-04T07:05:00Z'))).toBe(false)
  })

  it('does not mark a question unread when only you changed it, such as resolving it', () => {
    const question = message({ resolved: true, updated_at: '2026-11-04T07:10:00Z' })
    const reply = message({ row_id: 'DISC-2', kind: 'Reply', parent_message: 'DISC-1', created_by: 'shahul', created_at: '2026-11-04T07:05:00Z', updated_at: '2026-11-04T07:05:00Z' })
    expect(hasUnreadActivity(question, [question, reply], 'siraj', Date.parse('2026-11-04T07:05:00Z'))).toBe(false)
  })
})

describe('reply box label (#1475)', () => {
  it('keeps a short one-line message whole', () => {
    expect(replyLabel('Which bay should receive the load?')).toBe('Reply to Which bay should receive the load?')
  })

  it('names a long multi-line message by its first line only', () => {
    expect(replyLabel('\nRollout log:\n1. Opened the store.\n2. Counted the till.')).toBe('Reply to Rollout log:')
  })

  it('cuts a first line longer than 60 characters', () => {
    const line = 'Counted every shelf in the back store and found two cartons short of the delivery note'
    expect(replyLabel(line)).toBe(`Reply to ${line.slice(0, 60).trimEnd()}…`)
  })
})
