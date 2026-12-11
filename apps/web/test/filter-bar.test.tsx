// #1545 (from Forecasting's #1465; owner, 28-Nov-2026: "Only when they have a choice do they see the dropdown"). One
// filter bar for a page over rows the person may see: the choices come from the rows, each level narrows the next, a
// level with one value is not drawn, and the chosen values live in the address. The rows here are made-up tasks.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { FilterBar, choiceWords, choicesIn, filterRows, useFilterBar, withChoice, withChoices, type FilterLevel } from '@featherbase/shop-floor'

interface Task { id: string; team: string; project: string; projectName: string; owner: string }
const task = (id: string, team: string, project: string, projectName: string, owner: string): Task => ({ id, team, project, projectName, owner })
const TASKS = [
  task('T1', 'North', 'P1', 'Shelving', 'Asha'),
  task('T2', 'North', 'P1', 'Shelving', 'Farid'),
  task('T3', 'North', 'P2', 'Lighting', 'Asha'),
  task('T4', 'South', 'P3', 'Signage', 'Bina'),
  task('T5', 'South', 'P3', 'Signage', ''),
]
type Key = 'team' | 'project' | 'owner'
const LEVELS: FilterLevel<Task, Key>[] = [
  { key: 'team', name: 'Team', all: 'All teams', value: t => t.team },
  { key: 'project', name: 'Project', all: 'All projects', value: t => t.project, label: t => `${t.project} ${t.projectName}` },
  { key: 'owner', name: 'Owner', all: 'All owners', value: t => t.owner },
]
const keys = (r: { dropdowns: { key: string }[] }) => r.dropdowns.map(d => d.key)

describe('the rule', () => {
  test('offers every value the rows have, labelled, in order', () => {
    const r = filterRows(TASKS, {}, LEVELS)
    expect(keys(r)).toEqual(['team', 'project', 'owner'])
    expect(r.dropdowns[1].options).toEqual([{ value: 'P1', label: 'P1 Shelving', count: 2 }, { value: 'P2', label: 'P2 Lighting', count: 1 }, { value: 'P3', label: 'P3 Signage', count: 2 }])
    expect(r.rows).toHaveLength(5)
  })
  test('draws no dropdown for a level with one value; a row with no value at a level is not a choice there', () => {
    expect(keys(filterRows(TASKS.filter(t => t.project === 'P3'), {}, LEVELS))).toEqual([])
    expect(keys(filterRows(TASKS.filter(t => t.team === 'North'), {}, LEVELS))).toEqual(['project', 'owner'])
  })
  test('narrows each level by the ones above it', () => {
    const r = filterRows(TASKS, { team: 'North' }, LEVELS)
    expect(r.dropdowns[1].options.map(o => o.value)).toEqual(['P1', 'P2'])
    expect(r.rows.map(t => t.id)).toEqual(['T1', 'T2', 'T3'])
  })
  test('shows what a choice implies above it, without holding it as a choice', () => {
    const r = filterRows(TASKS, { project: 'P1' }, LEVELS)
    expect(r.dropdowns[0].value).toBe('North')
    expect(r.chosen).toEqual({ project: 'P1' })
    expect(r.dropdowns[2].value).toBeNull()
  })
  test('lets go of a value the rows no longer have, or one the level above has left out', () => {
    expect(filterRows(TASKS, { project: 'P9' }, LEVELS).chosen).toEqual({})
    const r = filterRows(TASKS, { team: 'South', project: 'P1' }, LEVELS)
    expect(r.chosen).toEqual({ team: 'South' })
    expect(r.rows.map(t => t.id)).toEqual(['T4', 'T5'])
  })
  test('takes no value for a level it does not draw', () => {
    expect(filterRows(TASKS.filter(t => t.team === 'North'), { team: 'North' }, LEVELS).chosen).toEqual({})
  })
  test('says in a few words what is chosen', () => {
    expect(choiceWords(filterRows(TASKS, { team: 'North', project: 'P1' }, LEVELS))).toBe('North · P1 Shelving')
    expect(choiceWords(filterRows(TASKS, {}, LEVELS))).toBe('')
  })
})

describe('the address', () => {
  test("reads the choices and writes them back, with the page's own words kept", () => {
    expect(choicesIn('?view=board&team=North&owner=Asha&tab=list', LEVELS)).toEqual({ team: 'North', owner: 'Asha' })
    // a new team lets go of the project chosen within the old one, not of the page's own words
    expect(withChoice('view=board&team=North&project=P1&tab=list', LEVELS, 'team', 'South')).toBe('view=board&team=South&tab=list')
    expect(withChoice('view=board&team=North', LEVELS, 'team', null)).toBe('view=board')
    expect(withChoices('view=x&team=Gone&owner=Asha', LEVELS, { owner: 'Asha' })).toBe('view=x&owner=Asha')
  })
})

function Page({ rows, onChoose }: { rows: Task[]; onChoose?: () => void }) {
  const state = useFilterBar(rows, LEVELS, onChoose)
  return <><FilterBar state={state} /><ul>{state.rows.map(t => <li key={t.id}>{t.id}</li>)}</ul></>
}
describe('the bar on a page', () => {
  beforeEach(() => history.replaceState(null, '', '/tasks?view=board'))
  afterEach(cleanup)

  test('draws a dropdown per level with a choice, and choosing narrows the rows and the address', () => {
    const onChoose = vi.fn()
    render(<Page rows={TASKS} onChoose={onChoose} />)
    expect(screen.getAllByRole('combobox').map(s => s.getAttribute('data-testid'))).toEqual(['filter-team', 'filter-project', 'filter-owner'])
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'South' } })
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['T4', 'T5'])
    expect(window.location.search).toBe('?view=board&team=South')
    expect(onChoose).toHaveBeenCalledTimes(1)
    // one project left in South: its dropdown is gone
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: '' } })
    expect(window.location.search).toBe('?view=board')
  })
  test('opens on what the address names, and takes a value the rows do not have out of it', () => {
    history.replaceState(null, '', '/tasks?view=board&team=North&project=P9')
    render(<Page rows={TASKS} />)
    expect(screen.getByLabelText('Team')).toHaveValue('North')
    expect(window.location.search).toBe('?view=board&team=North')
  })
  test('follows Back and Forward', () => {
    render(<Page rows={TASKS} />)
    history.replaceState(null, '', '/tasks?view=board&team=South')
    fireEvent(window, new PopStateEvent('popstate'))
    expect(screen.getByLabelText('Team')).toHaveValue('South')
  })
  test('draws nothing at all for someone with no choice to make', () => {
    render(<Page rows={TASKS.slice(3, 4)} />)
    expect(screen.queryByTestId('filter-bar')).not.toBeInTheDocument()
  })
  test('a level whose "all" is empty has no "every value" entry', () => {
    const levels = LEVELS.map(l => (l.key === 'team' ? { ...l, all: '' } : l))
    render(<FilterBar state={{ ...filterRows(TASKS, { team: 'North' }, levels), choose: () => {} }} />)
    expect([...screen.getByLabelText('Team').querySelectorAll('option')].map(o => o.textContent)).toEqual(['North', 'South'])
  })
})
