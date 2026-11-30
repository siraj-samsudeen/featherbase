// Who is signed in, read once while the app is open (the signed_in read, #1438): every page asks the same person.
import { useEffect, useState } from 'react'
import { readOp } from '../api'
import type { SignedIn } from '../signedIn'

let load: Promise<SignedIn | null> | null = null
/** Who is signed in, or null when that couldn't be told: a page then opens for nobody (fails closed). */
export const loadMe = () => (load ??= readOp<SignedIn>('signed_in').catch(() => { load = null; return null }))
/** The same for a page: undefined while it is being read. */
export function useMe(): SignedIn | null | undefined {
  const [me, setMe] = useState<SignedIn | null | undefined>(undefined)
  useEffect(() => { let gone = false; void loadMe().then(m => { if (!gone) setMe(m) }); return () => { gone = true } }, [])
  return me
}
