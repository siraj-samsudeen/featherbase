import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { ChoiceCards } from './ChoiceCards'

type Reach = 'all' | 'own' | 'places'
const REACHES: { value: Reach; title: string; detail: string }[] = [
  { value: 'all', title: 'Every row', detail: 'Whoever reaches it' },
  { value: 'own', title: 'Their own', detail: 'Created by or named in' },
  { value: 'places', title: 'Their places', detail: 'From the org chart' },
]

function Reaches({ initial = null, disabled = false }: { initial?: Reach | null; disabled?: boolean }) {
  const [value, setValue] = useState<Reach | null>(initial)
  return <ChoiceCards label="Which rows they read" options={REACHES} value={value} onChange={setValue} disabled={disabled} />
}

/**
 * A few mutually exclusive choices that each take a line to explain. The chosen card is `aria-pressed`; `value`
 * may be `null` while nothing is chosen, and `disabled` shows the choice without offering a change. The caller holds `value`. For choices one word says, use `Segmented`.
 */
const meta = {
  title: 'Shop floor/ChoiceCards',
  component: ChoiceCards,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  render: () => <Reaches />,
} satisfies Meta<typeof ChoiceCards>
export default meta
// Generic over its values; each story renders its own.
type Story = StoryObj

export const NothingChosen: Story = {
  play: async ({ canvasElement }) => {
    const group = within(within(canvasElement).getByRole('group', { name: 'Which rows they read' }))
    for (const card of group.getAllByRole('button')) await expect(card).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(group.getByRole('button', { name: 'Their own' }))
    await expect(group.getByRole('button', { name: 'Their own' })).toHaveAttribute('aria-pressed', 'true')
    await expect(group.getByRole('button', { name: 'Their own' })).toHaveAccessibleDescription('Created by or named in')
    await expect(group.getByRole('button', { name: 'Every row' })).toHaveAttribute('aria-pressed', 'false')
  },
}

/** Reached by keyboard, a card draws the ring a Select draws: 1.5px, on its edge. */
export const FocusRing: Story = {
  name: 'Focus ring',
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    const card = within(canvasElement).getByRole('button', { name: 'Every row' })
    await expect(card).toHaveFocus()
    // 1.5px, which a screen of one pixel per point draws as 1px: never the 2px ring it had
    await expect(['1px', '1.5px']).toContain(getComputedStyle(card).outlineWidth)
    await expect(getComputedStyle(card).outlineStyle).toBe('solid')
    await expect(getComputedStyle(card).outlineOffset).toBe('0px')
  },
}

export const OneChosen: Story = {
  render: () => <Reaches initial="places" />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Their places' })).toHaveAttribute('aria-pressed', 'true')
  },
}

export const ShownNotOffered: Story = {
  name: 'Shown, not offered',
  render: () => <Reaches initial="own" disabled />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Their own' })).toHaveAttribute('aria-pressed', 'true')
    for (const card of canvas.getAllByRole('button')) {
      await expect(card).toBeDisabled()
      // faded as a disabled Button is, the chosen card included
      await expect(getComputedStyle(card).opacity).toBe('0.5')
    }
  },
}
