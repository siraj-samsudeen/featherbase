// Who is signed in, read once while the app is open (the signed_in read, #1438): every page asks the same person.
import { useEffect, useState } from 'react'
import { readOp } from '../api'
import type { SignedIn } from '../signedIn'
import { loadViewing, type Viewing } from './viewing'

let load: Promise<SignedIn | null> | null = null
/** Who is signed in, or null when that couldn't be told: a page then opens for nobody (fails closed). While View as
 *  only looks, they are marked look-only (#1497): the page draws no write action for them. */
export const loadMe = () => (load ??= Promise.all([readOp<SignedIn>('signed_in'), loadViewing()])
  .then(([me, viewing]) => (viewing.lookOnly ? { ...me, lookOnly: true } : me), () => { load = null; return null }))
/** The same for a page: undefined while it is being read. */
export function useMe(): SignedIn | null | undefined {
  const [me, setMe] = useState<SignedIn | null | undefined>(undefined)
  useEffect(() => { let gone = false; void loadMe().then(m => { if (!gone) setMe(m) }); return () => { gone = true } }, [])
  return me
}

/** Whether View as only looks (#1497): undefined while it is being read. */
export function useViewing(): Viewing | undefined {
  const [viewing, setViewing] = useState<Viewing | undefined>(undefined)
  useEffect(() => { let gone = false; void loadViewing().then(v => { if (!gone) setViewing(v) }); return () => { gone = true } }, [])
  return viewing
}
