import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from './Button'
import { LookOnly, Writes } from './LookOnly'

/**
 * The View as guard (#1539). While a tester views as someone, the page is for looking only: `LookOnly` draws the
 * line above the page and, when a control inside a `Writes` part is pressed, explains instead of letting it work.
 * It reads `/api/view_as` itself; a story passes its own `viewing`. Made-up people.
 */
const meta = {
  title: 'Shop floor/LookOnly',
  component: LookOnly,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: { viewing: { lookOnly: true, mayAct: true, person: 'P-ASHA', name: 'Asha Made-Up' }, act: async () => {} },
  render: args => (
    <div className="flex flex-col gap-3">
      <LookOnly {...args} />
      <p className="text-sm">Order O-1, 12 boxes.</p>
      <Writes><Button>Approve the order</Button></Writes>
    </div>
  ),
} satisfies Meta<typeof LookOnly>
export default meta
type Story = StoryObj<typeof meta>

/** A tester who may act as the person: the line offers Act as, and a write control explains. */
export const ViewingOnly: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(page.getByText(/Viewing only/)).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Approve the order' }))
    await expect(within(document.body).getByRole('dialog')).toBeVisible()
  },
}

/** A tester who may only view: no Act as is offered. */
export const MayOnlyView: Story = { args: { viewing: { lookOnly: true, mayAct: false, person: 'P-ASHA', name: 'Asha Made-Up' } } }

/** Nobody is viewed: no line, and the button works. */
export const NotViewing: Story = {
  args: { viewing: { lookOnly: false, mayAct: false } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByText(/Viewing only/)).toBeNull()
  },
}
