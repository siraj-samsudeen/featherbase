/**
 * The Admin app's pages, one per Table. To add a menu: add its Table to featherbase.json (`tables`, `permissions`,
 * `records`), a sidebar row with address `#page=<id>`, and a line here. The list and the form are drawn from the
 * Table's columns, so no new screen code is needed.
 */
export type Page = { id: string; table: string; title: string; summary: string; newLabel: string }

export const PAGES: Page[] = [
  { id: 'assets', table: 'itadmin.asset', title: 'Assets Inventory', summary: 'Laptops, MS Office and software licences, and every other company asset.', newLabel: 'New Asset' },
  { id: 'bills', table: 'itadmin.purchase_bill', title: 'Purchased Bills', summary: 'Asset purchases: bill, amount, vendor and their contact, warranty and the bill file.', newLabel: 'New Bill' },
  { id: 'subscriptions', table: 'itadmin.subscription', title: 'Subscriptions', summary: 'Every subscription: vendor, plan, seats, cost, billing cycle and renewal date.', newLabel: 'New Subscription' },
]

export const pageForTable = (table: string) => PAGES.find(page => page.table === table)
export const pageHref = (page: Page, row?: string) => `#page=${page.id}${row ? `&row=${encodeURIComponent(row)}` : ''}`
