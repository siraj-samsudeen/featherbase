// #1469: the Tables a tester cannot change while acting as someone. Featherbase's own Tables hold
// people, sign-in, roles, permissions, shares, row rules, files and settings, so all of them are
// closed except the two a person works in day to day; so is any Table that decides people's scope.
// A new Table of Featherbase's own is closed until it is named here.
import { getMeta } from './meta'

const OPEN_TO_ACTING: ReadonlySet<string> = new Set(['Comment', 'ToDo'])

export async function closedToActing(table: string): Promise<boolean> {
  if (OPEN_TO_ACTING.has(table)) return false
  const meta = await getMeta(table).catch(() => null)
  // A Table that cannot be read is no Table to change.
  return !meta || meta.system === true || meta.decides_scope === true
}
