import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { PickMany } from './PickMany'
import { RecordLink } from './RecordLink'

const ROLES = ['Store Manager', 'Store Staff', 'Head Office'].map((role) => ({ value: role, label: role }))

function Roles({ initial = ['Store Manager'], links = false }: { initial?: string[]; links?: boolean }) {
  const [value, setValue] = useState<string[]>(initial)
  return <PickMany label="These roles read every row" addLabel="Add a role" options={ROLES} value={value} onChange={setValue}
    renderPicked={links ? (role) => <RecordLink table="Role" rowId={role} name={role} /> : undefined} />
}

/**
 * Several values picked from a known list. A picked value is a tag with a Remove button; the list beside them
 * holds what is left, and goes once everything is picked. The caller holds `value`. A picked value that is a
 * record is drawn as its `RecordLink` through `renderPicked`. For one value, use a `Select`.
 */
const meta = {
  title: 'Shop floor/PickMany',
  component: PickMany,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  render: () => <Roles />,
} satisfies Meta<typeof PickMany>
export default meta
// Generic over its values; each story renders its own.
type Story = StoryObj

export const AddAndRemove: Story = {
  play: async ({ canvasElement }) => {
    const group = within(within(canvasElement).getByRole('group', { name: 'These roles read every row' }))
    await userEvent.selectOptions(group.getByRole('combobox', { name: 'Add a role' }), 'Head Office')
    await expect(group.getByRole('button', { name: 'Remove Head Office' })).toBeInTheDocument()
    await userEvent.click(group.getByRole('button', { name: 'Remove Store Manager' }))
    await expect(group.queryByRole('button', { name: 'Remove Store Manager' })).not.toBeInTheDocument()
    await expect(within(group.getByRole('combobox', { name: 'Add a role' })).getByRole('option', { name: 'Store Manager' })).toBeInTheDocument()
  },
}

export const RecordsAsLinks: Story = {
  name: 'Picked records are links',
  render: () => <Roles links />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('link', { name: 'Store Manager' })).toBeInTheDocument()
  },
}

export const EverythingPicked: Story = {
  name: 'Nothing left to add',
  render: () => <Roles initial={ROLES.map((role) => role.value)} />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('combobox')).not.toBeInTheDocument()
  },
}

export const NothingToOffer: Story = {
  name: 'Nothing to offer',
  render: () => <PickMany label="Also theirs when named in" addLabel="Add a column" options={[]} value={[]} onChange={() => {}} empty="This Table has no column that links to Person." />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('This Table has no column that links to Person.')).toBeInTheDocument()
  },
}
