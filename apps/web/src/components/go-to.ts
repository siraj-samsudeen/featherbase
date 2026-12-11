import { useRouter } from '@tanstack/react-router'
import { APP_ROOT_PATTERN } from 'shared'
import { api } from '../lib/api'
import { useOnAppAddress } from './TopBar'
import { useBarAddress } from '../lib/bar-address'

const ADMIN_PATH = /^\/featherbase\/admin(?:[/?#]|$)/
const APP_PATH = new RegExp(APP_ROOT_PATTERN)

/** #1549: an app's page is its own document: from the Admin or an account page it opens with a full page
 *  load. A seam, so a test watches where the page would go. */
export const pageLoad = { assign: (href: string) => window.location.assign(href) }

/** #1385: the platform's one way to open an address from its shared chrome (the command bar, the
 *  sidebar's defaults). It goes through the page's router: the Admin's moves within the Admin; an
 *  app page's bar router loads each address in full (bar/mount.tsx). On an app's own address the
 *  Admin is another address: an Admin destination opens there through the sign-in hand-off, which
 *  carries the page chosen (Open Admin's route). */
export function useGoTo(): (href: string) => void {
  const router = useRouter()
  const onAppAddress = useOnAppAddress()
  // Over an app's page the bar's own router already loads each address in full.
  const overAppPage = useBarAddress() !== null
  return (href: string) => {
    if (!overAppPage && APP_PATH.test(href)) return pageLoad.assign(href)
    if (!onAppAddress || !ADMIN_PATH.test(href)) return router.history.push(href)
    void api.post<{ handoff?: string; landing?: string }>('/api/open_admin', { next: href }).then(
      (to) => (to.handoff ? window.location.assign(to.handoff) : router.history.push(to.landing ?? href)),
      () => router.history.push(href),
    )
  }
}
