import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ActorName } from '../lib/people'
import { cardClasses, fmtInstant } from '@featherbase/shop-floor'
import { activityQuery, AuthorInitials, type VersionRow } from './Comments'
import { useChangeFormat } from '../lib/change-format'
import { AgentMark } from './AgentMark'
import { ActingBy, type ActingMark } from './ActAs'

type Entry =
  | { kind: 'comment'; at: string; who: string; whoName?: string; content: string; acting?: ActingMark }
  | { kind: 'version'; at: string; who: string; whoName?: string; changes: [string, unknown, unknown][]; created?: boolean; importRun?: string; resolution?: NonNullable<VersionRow['data']>['resolution']; retirement?: NonNullable<VersionRow['data']>['retirement']; agent?: string; acting?: ActingMark; undo?: boolean }

// UI-019: activity timeline interleaving comments and versions (edits with
// their column diff) chronologically. Workflow actions join here once WF
// lands — they are recorded as versions/comments too.
export function ActivityTimeline({ table, name, bare = false, latest }: {
  table: string
  name: string
  /** #1259: inside the record panel, no frame of its own (minimal lines). */
  bare?: boolean
  /** #1267: a glance: only the newest this many events, newest first. */
  latest?: number
}) {
  const activity = useQuery(activityQuery(table, name))

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = []
    for (const c of activity.data?.comments ?? [])
      out.push({ kind: 'comment', at: c.created_at, who: c.created_by, whoName: c.author_name, content: c.content, acting: c.acting })
    for (const v of activity.data?.versions ?? []) {
      // #1101: a row an agent created gets a created entry with no changes,
      // only to carry the mark; it reads in the "created this" line instead.
      if (isBareCreation(v)) continue
      out.push({
        kind: 'version',
        at: v.created_at,
        who: v.created_by,
        whoName: v.author_name,
        changes: v.data?.changed ?? [],
        created: v.data?.created,
        importRun: v.data?.import_run,
        resolution: v.data?.resolution,
        retirement: v.data?.retirement,
        agent: v.data?.agent?.token_label,
        acting: v.data?.acting,
        undo: Boolean(v.data?.undo),
      })
    }
    return out.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
  }, [activity.data])

  // #421: a changed value reads the way the rest of the Admin shows it.
  const format = useChangeFormat(table, '∅')
  const columnLabel = format.label
  const columnType = format.type
  const fmt = format.value
  const createdVia = activity.data?.versions.find(isBareCreation)?.data?.agent?.token_label
  // #1469: a row made by a tester acting as its creator says so on its creation line.
  const createdActing = activity.data?.versions.find(isBareCreation)?.data?.acting
  const shown = latest ? entries.slice(-latest).reverse() : entries
  // The creation line is the oldest event: a glance shows it only while there is room.
  const showCreated = Boolean(activity.data?.created?.created_at) && (!latest || entries.length < latest)

  const createdLine = showCreated && activity.data?.created?.created_at ? (
    <li className="flex gap-2 text-sm" data-testid="activity-created">
      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-ink-subtle" />
      <div className="min-w-0 flex-1 text-xs text-ink-muted">
        <span className="font-medium text-ink"><ActorName id={String(activity.data.created.created_by)} name={activity.data.created.author_name} /></span>
        <ActingBy mark={createdActing} beside={String(activity.data.created.created_by)} />{' '}
        created this<AgentMark label={createdVia} /> ·{' '}
        <span className="whitespace-nowrap" data-testid="activity-created-time">{fmtInstant(activity.data.created.created_at)}</span>
      </div>
    </li>
  ) : null

  return (
    <div className={bare ? '' : cardClasses('p-4')} data-testid={latest ? 'activity-glance' : 'activity-timeline'}>
      {latest ? (
        <h2 className="mb-2 text-[15px] font-semibold text-ink">Activity</h2>
      ) : (
        <div className="mb-3 text-[15px] font-semibold text-ink">
          Activity
        </div>
      )}
      {activity.isError && <p role="alert" className="text-sm text-negative">Activity could not be read.</p>}
      {activity.isSuccess && entries.length === 0 && !activity.data?.created?.created_at && (
        <p className="text-xs text-ink-subtle">No activity yet</p>
      )}
      <ol className="space-y-3">
        {!latest && createdLine}
        {shown.map((e, i) => (
          <li key={i} className="flex gap-2 text-sm" data-testid={`activity-${e.kind}`}>
            {e.kind === 'comment' ? <AuthorInitials id={e.who} name={e.whoName} /> : <span
              className="mt-1 h-2 w-2 shrink-0 rounded-full bg-ink-subtle"
            />}
            <div className="min-w-0 flex-1">
              <div className="text-xs text-ink-muted">
                <span className="font-medium text-ink" data-testid={e.kind === 'comment' ? 'comment-author' : undefined}><ActorName id={e.who} name={e.whoName} /></span>
                <ActingBy mark={e.acting} beside={e.who} />{' '}
                {e.kind === 'comment' ? 'commented' : e.undo ? 'undid what was changed while acting' : e.retirement ? (e.retirement.action === 'retired' ? 'retired this' : 'reactivated this') : e.resolution ? (e.resolution.decision === 'keep' ? 'kept their correction' : 'adopted the import value') : e.importRun ? 'imported' : e.created ? 'created' : 'edited'}
                {e.kind === 'version' && <AgentMark label={e.agent} />} ·{' '}
                <span className="whitespace-nowrap" data-testid="activity-time">{fmtInstant(e.at)}</span>
              </div>
              {e.kind === 'comment' ? (
                <div className="whitespace-pre-wrap break-words text-ink" data-testid="comment-content">
                  {e.content.split(/((?<![\w.@-])@\[[^\]\n]{1,140}\]|(?<![\w.@-])@[\w.-]+)/g).map((part, i) => (
                    <span key={i} className={part.startsWith('@') ? 'font-medium text-action' : undefined}>{part}</span>
                  ))}
                </div>
              ) : (
                <ul className="text-xs text-ink-muted" data-testid="activity-diff">
                  {e.importRun && <li className="break-all">Import: {e.importRun}</li>}
                  {e.resolution && <li className="break-words">{columnLabel(e.resolution.field)}: {e.resolution.decision === 'keep' ? `kept the current value instead of ${fmt(e.resolution.field, e.resolution.incoming)}` : 'accepted the source; future imports can update this field'}</li>}
                  {e.retirement?.reason && <li className="whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="activity-retired-reason">Reason: {e.retirement.reason}</li>}
                  {e.changes.length === 0 && !e.importRun && !e.resolution && !e.retirement && <li>{e.undo ? 'row put back' : 'row updated'}</li>}
                  {e.changes.map(([column, from, to], j) => (
                    <li key={j} className="[overflow-wrap:anywhere]">
                      <span className="font-medium text-ink">{columnLabel(column)}</span>:{' '}
                      <span className={columnType(column) === 'JSON' ? 'break-all' : 'whitespace-pre-wrap [overflow-wrap:anywhere]'}>{fmt(column, from)}</span> →{' '}
                      <span className={columnType(column) === 'JSON' ? 'break-all' : 'whitespace-pre-wrap [overflow-wrap:anywhere]'}>{fmt(column, to)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        ))}
        {latest ? createdLine : null}
      </ol>
    </div>
  )
}

const isBareCreation = (v: VersionRow) => Boolean(v.data?.created && !v.data.changed?.length)
