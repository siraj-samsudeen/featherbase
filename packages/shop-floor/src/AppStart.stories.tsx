import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { AppStart } from './AppStart'

const Orders = () => <p className="p-6 text-sm">Orders: 3 waiting for you.</p>
const refused = (status: number) => async () => { throw Object.assign(new Error('refused'), { status }) }

/**
 * How an app's page opens (#1557). The app makes its first reads in `ready`; then its screen opens, or the page
 * says one thing plainly: you have no access, nothing is loaded yet, or it couldn't load (try again). A lapsed
 * sign-in goes to sign-in and comes back to the same address. A made-up app, Orders.
 */
const meta = {
  title: 'Shop floor/AppStart',
  component: AppStart,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    ready: (async () => 'open') as () => Promise<'open' | 'no-data' | 'no-access'>,
    app: async () => Orders,
    opening: 'Opening your orders…',
    noAccess: { title: "You don't have access to Orders", body: 'Orders opens for people who buy for a store. Ask your manager to add you.' },
    noData: { title: 'No orders are loaded yet', body: 'They appear here once the first order list is loaded.' },
  },
} satisfies Meta<typeof AppStart>
export default meta
type Story = StoryObj<typeof meta>

export const Opens: Story = {
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Orders: 3 waiting for you.')).toBeVisible()
  },
}

/** The first reads found nothing to show yet. */
export const NothingLoadedYet: Story = { args: { ready: async () => 'no-data' } }

/** The app is not open to this person: its own reads said so, or the platform refused (403). */
export const NoAccess: Story = {
  args: { ready: refused(403) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText("You don't have access to Orders")).toBeVisible()
  },
}

/** Anything else that goes wrong: say so, and offer to try again. */
export const CouldNotLoad: Story = { args: { ready: refused(500) } }
