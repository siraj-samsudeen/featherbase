// The Changes page on the app's tables (#1467): the month's changes the signed-in person may read (the platform
// keeps every read to their places on the org chart: RB every store of their region, a Store Manager their store, a
// head their subcategories), each placed on the live org chart so the one rule can say whether they may ask about it,
// and the questions about them. On the made-up Run (a development instance) the made-up chain's feed, kept in memory.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Card, EmptyState, Skeleton } from '@featherbase/shop-floor'
import { listCopy, listReview, listWhere, rowPeople, saveRow, type RowPeople } from '../api'
import { officialRuns, orgsFor } from '../teamLeader/live'
import type { OrgChart } from '../orgChart'
import { rolesOn, type Person } from '../shared/can'
import { CHANGE_FIELDS, reasonsOf, type ChangeRow } from '../shared/chainWrites'
import { madeUpChain } from '../shared/madeUpChain'
import { monthOfRun } from '../shared/model'
import { personOf } from '../shared/seat'
import { useMe } from '../shared/useMe'
import { Changes } from './Changes'
import { feedFrom, feedKey, madeUpFeed, seenBy, type FeedChange, type FeedLine, type FeedQuestion } from './feed'

/** The review page a change's line opens on, for the role the viewer covers it in. */
export type LinePage = 'store-review' | 'category-review' | 'rb-review'
const PAGE_OF = (role: string | undefined): LinePage | null => (role === 'Chief Executive' ? 'rb-review' : role === 'Store Manager' ? 'store-review' : role?.endsWith('Head') ? 'category-review' : null)
const hrefOf = (actor: Person | null, lineHref: Props['lineHref']) => (c: FeedChange) => {
  const page = actor ? PAGE_OF(rolesOn(actor, c.line)[0]) : null
  return page && c.lineRowId ? lineHref(page, c.store, c.lineRowId) : undefined
}
interface Props { lineHref: (page: LinePage, store: string, lineRowId: string) => string }

/** The made-up chain's feed, with questions and answers kept in memory: the story's, and a development instance's. */
export function MadeUpChanges({ as, lineHref }: Props & { /** A made-up person's id (?as=): the page as they see it; none: everything, as an administrator. */ as: string | null }) {
  const chain = useMemo(() => madeUpChain(), [])
  const base = useMemo(() => madeUpFeed(chain), [chain])
  const viewed = chain.people.find(p => p.id === as) ?? null
  const actor = viewed ? personOf(viewed) : null
  const [questions, setQuestions] = useState(base.questions)
  const changes = seenBy(actor, base.changes), shown = new Set(changes.map(c => c.id))
  return <Changes month="December 2026" who={viewed ? `${viewed.name} · ${viewed.role} · ${viewed.place} · made-up data` : 'Administrator view · made-up data'}
    changes={changes} questions={questions.filter(q => shown.has(q.change))} actor={actor} me={viewed?.name ?? ''} hrefFor={hrefOf(actor, lineHref)}
    onAsk={(c, text) => setQuestions(qs => [...qs, { id: `Q-${qs.length + 1}`, change: c.id, text, askedBy: viewed?.name ?? '', askedOf: c.by, askedAt: new Date().toISOString(), answer: null }])}
    onAnswer={(q, text) => setQuestions(qs => qs.map(x => (x.id === q.id ? { ...x, answer: { text, by: viewed?.name ?? '' } } : x)))} />
}

/** A question about a change; who asked it (created_by), who it is put to and who answered are Person ids (#1498). */
interface QuestionRow { row_id: string; updated_at: string; forecast_change: string | null; question_text: string; created_by: string; asked_of: string | null; created_at: string; answered_by: string | null }
interface CommentRow { ref_name: string; content: string; created_at: string }
const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? html
const escaped = (text: string) => text.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!)
const chunks = <T,>(all: T[], n: number) => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, i * n + n))

interface Loaded { month: string; changes: FeedChange[]; questions: FeedQuestion[]; rows: Map<string, QuestionRow> }
async function questionsOf(runIds: string[]): Promise<{ questions: FeedQuestion[]; rows: Map<string, QuestionRow> }> {
  const asked = await listReview<QuestionRow>('forecasting.forecast_question', ['forecast_change', 'question_text', 'created_by', 'asked_of', 'created_at', 'answered_by'],
    [['run_id', 'in', runIds], ['about', '=', 'change']], 'created_at asc')
  // who asked, who it is put to and who answered, as the platform names them: one read for the Table
  const people: RowPeople = asked.length ? await rowPeople('forecasting.forecast_question', asked.map(q => q.row_id), ['created_by', 'asked_of', 'answered_by']) : {}
  // a reader who may not read Comments sees the questions unanswered rather than no page
  const comments = asked.length ? await listWhere<CommentRow>('Comment', ['ref_name', 'content', 'created_at'],
    [['ref_table', '=', 'forecasting.forecast_question'], ['ref_name', 'in', asked.map(q => q.row_id)]], 'created_at asc').catch(() => [] as CommentRow[]) : []
  return { rows: new Map(asked.map(q => [q.row_id, q])), questions: asked.filter(q => q.forecast_change && q.asked_of).map(q => {
    const last = comments.filter(c => c.ref_name === q.row_id).at(-1), p = people[q.row_id] ?? {}
    const answerer = q.answered_by ? p.answered_by : p.asked_of
    const named = (who: typeof answerer) => who?.name ?? 'Unknown person'
    return { id: q.row_id, change: q.forecast_change!, text: q.question_text, askedAt: q.created_at,
      askedBy: named(p.created_by), askedById: q.created_by, ...(p.created_by ? { askedByPerson: p.created_by } : {}),
      askedOf: named(p.asked_of), askedOfId: q.asked_of!, ...(p.asked_of ? { askedOfPerson: p.asked_of } : {}),
      answer: last ? { text: plain(last.content), by: named(answerer), byId: q.answered_by || q.asked_of!, ...(answerer ? { byPerson: answerer } : {}) } : null }
  }) }
}
async function load(): Promise<Loaded | 'made-up' | null> {
  const runs = await officialRuns()
  if (!runs.length) return null
  if (runs[0].model === 'made_up') return 'made-up'
  const runIds = runs.filter(r => r.horizon_from === runs[0].horizon_from).map(r => r.run_id)
  const rows = await listReview<ChangeRow & { category_name?: string | null; reasons?: { reason_code: string }[] }>('forecasting.forecast_change', [...CHANGE_FIELDS, 'category_name'],
    [['run_id', 'in', runIds], ['change_status', 'in', ['sent', 'approved', 'rejected', 'replaced']]], 'created_at desc', ['reasons'])
  if (!rows.every(r => Array.isArray(r.reasons))) { const got = await reasonsOf(rows.map(r => r.row_id)); for (const r of rows) r.reasons = (got.get(r.row_id) ?? []).map(reason_code => ({ reason_code })) }
  // the changed lines alone, from the Run's copy: their rows, store and code
  const names = [...new Set(rows.map(r => r.subcategory_name))]
  const lineRows = (await Promise.all(chunks(names, 150).map(part => listCopy<{ row_id: string; run_id: string; store_code: string; store_short_code: string; subcategory_code: string | null; category_name: string; subcategory_name: string }>(
    'forecasting.forecast_line_month', ['run_id', 'store_code', 'store_short_code', 'subcategory_code', 'category_name', 'subcategory_name'], [['run_id', 'in', runIds], ['subcategory_name', 'in', part]])))).flat()
  const wanted = new Set(rows.map(r => feedKey(r.run_id, r.store_code, r.subcategory_name)))
  const mine = lineRows.filter(l => wanted.has(feedKey(l.run_id, l.store_code, l.subcategory_name)))
  // each changed line's store on the org chart today; a store whose chart can't be read keeps its lines unplaced
  const orgs = new Map<string, OrgChart | null>()
  const stores = [...new Set(mine.map(l => l.store_short_code))]
  await Promise.all(orgsFor(stores.map(store => ({ store }))).map((o, i) => o.then(org => { orgs.set(stores[i], org) }, () => { orgs.set(stores[i], null) })))
  const lines = new Map<string, FeedLine>()
  for (const l of mine) {
    const org = orgs.get(l.store_short_code), sub = org && l.subcategory_code ? org.subcategories[l.subcategory_code] : undefined, section = org?.sections.find(s => s.id === sub?.section)
    lines.set(feedKey(l.run_id, l.store_code, l.subcategory_name), { rowId: l.row_id, store: l.store_short_code, storeName: org?.stores[l.store_short_code] ?? '', section: section?.name ?? '', category: l.category_name,
      at: { store: l.store_short_code, section: section?.id ?? null, head: sub?.categoryHeadId ?? null, ...(sub?.headRole ? { headRole: sub.headRole } : {}) } })
  }
  const m = monthOfRun(runs[0].horizon_from)
  // who made and who decided each change, as the platform names them (#1498): one read for the Table
  const people = await rowPeople('forecasting.forecast_change', rows.map(r => r.row_id), ['created_by', 'decided_by'])
  return { month: `${m.name} ${m.year}`, changes: feedFrom(rows, lines, people), ...(await questionsOf(runIds)) }
}

export function ChangesPage({ as, lineHref }: Props & { as: string | null }) {
  const me = useMe()
  const [loaded, setLoaded] = useState<Loaded | 'made-up' | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const reload = useCallback(() => load().then(l => { setLoaded(l); setFailed(false) }, () => setFailed(true)), [])
  useEffect(() => { void reload() }, [reload])
  if (failed) return <Card><EmptyState title="This page couldn't load" body="Check your connection and try again." action={<Button onClick={() => void reload()}>Try again</Button>} /></Card>
  if (loaded === undefined || me === undefined) return <Skeleton label="Opening the changes" lines={8} />
  if (!me) return <Card><EmptyState title="We couldn't tell who you are" body="Changes opens for your job on the org chart, and that couldn't be read just now. Try again in a moment." /></Card>
  if (!me.changes) return <Card><EmptyState title="Changes is for the people whose changes are final" body="A Store Manager, a category head and RB see each other's changes here. A change you send for approval shows on your own section's page." /></Card>
  if (loaded === null) return <Card><EmptyState title="No official Run is loaded yet" body="The month's changes show here once Feather Forecast's official Run is loaded." /></Card>
  if (loaded === 'made-up') return <MadeUpChanges as={as} lineHref={lineHref} />
  // an administrator reads the page and asks nothing: a question is its asker's own. The viewer is known by Person id (#1498)
  const actor = me.admin ? null : me.person, name = me.admin ? '' : me.names[0] ?? '', id = me.admin ? '' : me.id
  const saved = (work: () => Promise<unknown>) => work().then(() => { setProblem(null); return reload() }, e => setProblem(`Not saved: ${(e as Error).message}`))
  return <Changes month={loaded.month} who={me.admin ? 'Administrator view' : `${name} · ${[...new Set(me.person.jobs.map(j => j.role))].join(', ')}`}
    changes={loaded.changes} questions={loaded.questions} actor={actor} writes={!me.lookOnly} me={id} hrefFor={hrefOf(actor, lineHref)} problem={problem}
    onAsk={(c, text) => void saved(() => saveRow('forecasting.forecast_question', { run_id: c.runId, store_code: c.storeCode, category_name: c.category, subcategory_name: c.subcategory,
      question_text: text, question_status: 'open', about: 'change', forecast_change: c.id, asked_of: c.byId }))}
    onAnswer={(q, text) => void saved(async () => {
      // the answer is a Comment on the question, as every answer is; then the question is marked answered (the server names the answerer)
      await saveRow('Comment', { ref_table: 'forecasting.forecast_question', ref_name: q.id, content: escaped(text) })
      const [fresh] = await listWhere<{ row_id: string; updated_at: string }>('forecasting.forecast_question', [], [['row_id', '=', q.id]])
      await saveRow('forecasting.forecast_question', { row_id: q.id, updated_at: fresh?.updated_at ?? loaded.rows.get(q.id)?.updated_at, question_status: 'answered' })
    })} />
}
