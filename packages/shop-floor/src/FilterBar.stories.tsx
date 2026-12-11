import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { FilterBar, useFilterBar, type FilterLevel } from './FilterBar'

type Line = { store: string; section: string; item: string }
// Made-up stores and sections.
const LINES: Line[] = [
  { store: 'Bayside', section: 'Footwear', item: 'Sandals' },
  { store: 'Bayside', section: 'Kids', item: 'School bags' },
  { store: 'Hilltop', section: 'Footwear', item: 'Boots' },
  { store: 'Hilltop', section: 'Watches', item: 'Straps' },
]
const LEVELS: FilterLevel<Line, 'store' | 'section'>[] = [
  { key: 'store', name: 'Store', all: 'All stores', value: line => line.store },
  { key: 'section', name: 'Section', all: 'All sections', value: line => line.section },
]

function Lines() {
  const bar = useFilterBar(LINES, LEVELS)
  return (
    <div className="flex flex-col gap-3">
      <FilterBar state={bar} />
      <ul className="text-sm">{bar.rows.map(line => <li key={line.item}>{line.store} · {line.section} · {line.item}</li>)}</ul>
    </div>
  )
}

/**
 * The filter bar over a page's rows (#1545): one dropdown per level, each listing only the values the rows still
 * have, with the choice kept in the address so a link opens the same view. `useFilterBar` gives the bar its state
 * and the page the rows that are left. A level with one value draws no dropdown.
 */
const meta = {
  title: 'Shop floor/FilterBar',
  component: Lines,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
} satisfies Meta<typeof Lines>
export default meta
type Story = StoryObj<typeof meta>

/** Choosing a store narrows the rows, and the sections offered. */
export const Narrowing: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(page.getAllByRole('listitem')).toHaveLength(4)
    await userEvent.selectOptions(page.getAllByRole('combobox')[0], 'Hilltop')
    await expect(page.getAllByRole('listitem')).toHaveLength(2)
    await userEvent.selectOptions(page.getAllByRole('combobox')[0], '')
  },
}
