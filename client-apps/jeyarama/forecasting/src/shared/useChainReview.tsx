// What the managers' pages show besides the Run: the proposals and their decisions, the viewer's own changes, and the
// viewer's questions, keyed by the line's rowId (a manager sees many stores, where a name repeats). On a real Run each
// is saved through the server as the signed-in person (chainWrites.ts, #1442) and shown once it is saved; the made-up
// chain keeps them in memory. The same shapes as the Team Leader's (review.ts).
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Chip, StatusPill } from '@featherbase/shop-floor'
import type { Line } from './model'
import type { Answer, ProposalActions, ProposalItem, Question, ReviewActions, ReviewState } from './review'
import type { Chain } from './chainData'
import { proposalPills } from './Proposals'
import { chainWrites, loadViewerState, type ChangeRow } from './chainWrites'
import type { TreeTotals } from './ReviewTree'
import { parseBatch, totalWords, type TotalLevel } from './totals'
import { Hint } from '@featherbase/shop-floor'
import { keepDecision } from './decisions'

/** Who is acting on a real Run's page: the signed-in person's Person id (their own changes and questions are the rows
 *  they created, #1498) and the role the page is for. */
export interface Live { chain: Chain; person: string; role: string }

export function useChainReview(initial: ProposalItem[], live?: Live) {
  const real = Boolean(live?.chain.real && live.chain.runIds)
  const [proposals, setProposals] = useState(initial)
  const [state, setState] = useState<ReviewState>({ answers: {}, questions: [] })
  const [problem, setProblem] = useState<string | null>(live?.chain.problem ?? null)
  const own = useMemo(() => new Map<string, ChangeRow>(), [live?.person])
  const lineAt = useMemo(() => new Map((live?.chain.lines ?? []).map(l => [l.rowId, l])), [live?.chain.lines])
  const writes = useMemo(() => (real && live ? chainWrites(live.person, live.role, live.chain.changes ?? new Map(), own, id => lineAt.get(id)) : null), [real, live?.person, live?.role, live?.chain, own, lineAt])

  // the viewer's own saved changes and questions
  useEffect(() => {
    if (!real || !live) return
    let gone = false
    loadViewerState(live.chain.runIds!, live.chain.lines, live.person).then(v => {
      if (gone) return
      for (const [k, r] of v.own) own.set(k, r)
      setState(v.state)
    }).catch(e => { if (!gone) setProblem(`Your changes and questions could not be read: ${(e as Error).message}`) })
    return () => { gone = true }
  }, [real, live?.chain, live?.person, own])

  /** Saves, then shows: a refused save leaves the page as it was and says why. */
  const saved = async (work: () => Promise<unknown>, then: () => void) => {
    if (!writes) { then(); return }
    try { await work(); setProblem(null); then() } catch (e) { setProblem(`Not saved: ${(e as Error).message}`) }
  }
  /** A saved decision: on this page, and in the Run the next page opens from (#1515). */
  const set = (p: ProposalItem, patch: Partial<ProposalItem>) => {
    setProposals(ps => ps.map(x => (x.id === p.id ? { ...x, ...patch } : x)))
    if (live) keepDecision(live.chain, p.id, patch)
  }
  /** The page's own-change entry for a line, as the tables now hold it (the Store Manager's number in place of a proposal). */
  const ownFrom = (line: string) => setState(s => {
    const r = own.get(line), answers = { ...s.answers }
    if (r) answers[line] = { status: 'change_proposed', value: Number(r.changed_value_before_tax), reasons: [], note: r.explanation, ...(r.change_batch ? { batch: r.change_batch } : {}) }
    else delete answers[line]
    return { ...s, answers }
  })
  const proposalActions: ProposalActions = {
    approve: (p, value) => void saved(() => writes!.approve(p, value), () => { set(p, { state: 'approved', final: value ?? p.proposed }); if (writes) ownFrom(p.line) }),
    sendBack: (p, reason) => void saved(() => writes!.sendBack(p, reason), () => set(p, { state: 'sent_back', backReason: reason })),
    undo: p => void saved(() => writes!.undo(p), () => { set(p, { state: 'waiting', final: undefined, backReason: undefined }); if (writes) ownFrom(p.line) }),
  }
  const answer = (l: Line, a: Answer) => setState(s => ({ ...s, answers: { ...s.answers, [l.rowId]: a } }))
  const actions: ReviewActions = {
    accept: l => saved(() => writes!.accept(l), () => answer(l, { status: 'accepted', value: null, reasons: [], note: '' })),
    // #1500 C12: the viewer's own change taken back; the line is back to Feather Forecast, unanswered
    withdraw: l => saved(() => writes!.accept(l), () => setState(s => { const answers = { ...s.answers }; delete answers[l.rowId]; return { ...s, answers } })),
    propose: (l, p) => saved(() => writes!.propose(l, p), () => answer(l, { status: 'change_proposed', value: p.value, reasons: p.reasons, note: p.note, change: p.change })),
    // #1509: a change to a total; refused, it throws for the form to show (nothing is shown as saved)
    proposeTotal: async c => {
      if (writes) await writes.proposeTotal(c.items, c.reasons, c.note, c.batch)
      setProblem(null)
      setState(s => {
        const answers = { ...s.answers }
        for (const { l, value } of c.items) {
          if (Math.round(value) === Math.round(l.fc)) delete answers[l.rowId]
          else answers[l.rowId] = { status: 'change_proposed', value, reasons: c.reasons, note: c.note, batch: c.batch }
        }
        return { ...s, answers }
      })
    },
    withdrawBatch: async batch => {
      if (writes) await writes.withdrawBatch(batch)
      setProblem(null)
      setState(s => ({ ...s, answers: Object.fromEntries(Object.entries(s.answers).filter(([, a]) => a.batch !== batch)) }))
    },
    ask: async (l, text) => {
      let id = ''
      await saved(async () => { id = await writes!.ask(l, text) }, () => setState(s => ({ ...s,
        questions: [...s.questions, { id: id || `q${s.questions.length + 1}`, line: l.rowId, text, askedAt: new Date().toISOString(), answer: null, seen: false }] })))
    },
    seen: async rowId => {
      const fresh = state.questions.filter(q => q.line === rowId && q.answer && !q.seen)
      if (!fresh.length) return
      await saved(() => writes!.seen(fresh), () => setState(s => ({ ...s, questions: s.questions.map((q): Question => (q.line === rowId && q.answer ? { ...q, seen: true } : q)) })))
    },
  }
  const byLine = new Map(proposals.map(p => [p.line, p]))
  /** What the viewer's own change, else an approved one, adds to a line's Feather Forecast. */
  const deltaOf = (l: Line) => {
    const p = byLine.get(l.rowId), own = state.answers[l.rowId]
    if (own?.status === 'change_proposed' && own.value != null) return own.value - l.fc
    return p?.state === 'approved' && p.final != null ? p.final - l.fc : 0
  }
  const proposalOf = (l: Line) => byLine.get(l.rowId)
  /** #1509: changing totals on a tree: `may` is the page's rule (shared/can.ts mayChangeTotal for its person). */
  const totals = (may: (level: TotalLevel, lines: Line[]) => boolean, more: Pick<TreeTotals, 'prefix' | 'pagePath' | 'unfold'> = {}): TreeTotals => ({
    ...more, may, finalOf: (l: Line) => l.fc + deltaOf(l),
    batches: [...new Set(Object.values(state.answers).map(a => a.batch).filter((b): b is string => Boolean(b)))],
    onSave: c => actions.proposeTotal!(c), onWithdraw: b => actions.withdrawBatch!(b),
  })
  return {
    proposals, proposalOf, proposalActions, state, actions, totals,
    /** Why the last save, or reading the viewer's own rows, failed; null when all is saved. */
    problem,
    waiting: proposals.filter(p => p.state === 'waiting'),
    /** How many proposals wait among these lines. */
    waitingIn: (lines: Line[]) => lines.reduce((t, l) => t + (byLine.get(l.rowId)?.state === 'waiting' ? 1 : 0), 0),
    /** What approved changes and the viewer's own changes add to Feather Forecast among these lines. */
    approvedDelta: (lines: Line[]) => lines.reduce((t, l) => t + deltaOf(l), 0),
    /** #1500 D14: a line's agreed number: the viewer's own change, else an approved one, else Feather Forecast. */
    finalOf: (l: Line) => l.fc + deltaOf(l),
    /** A subcategory's pills: its proposal and an open question. A change shows in the Change column (#1500 D18).
     *  `proposal`: the one change a row stands for (an Approvals row, #1514); else the subcategory's newest. */
    linePills: (l: Line, approver: boolean, proposal?: ProposalItem): ReactNode[] => {
      const out = proposalPills(proposal ?? byLine.get(l.rowId), approver)
      // #1509: the line's change is one line of a change to a total
      const batch = parseBatch(state.answers[l.rowId]?.batch)
      if (batch) out.push(<Hint key="b" text={`Part of your change to ${totalWords(batch.path)}`}><Chip hue="blue" compact>batch</Chip></Hint>)
      if (state.questions.some(q => q.line === l.rowId && !q.answer)) out.push(<StatusPill key="q" tone="caution" className="fr-pill">Question open</StatusPill>)
      return out
    },
  }
}
export type ChainReview = ReturnType<typeof useChainReview>
