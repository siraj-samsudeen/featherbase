import { DEFAULT_APP_ACCENT } from 'shared'

// #650 (design D3, "One top bar on every address"): an installed app's entry
// document carries the platform's shared top bar. The server adds two things
// and nothing else: a host element, first in the body, naming the app, and the
// platform's bar script (a module, so it runs once the document is parsed).
// The bar bundle (apps/web/src/bar) draws the real TopBar into that host's
// shadow root. App code never runs in the bar, and the bar's styles never
// reach the app's page (ADR 0011).
export const BAR_SCRIPT = '/featherbase/bar.js'
const BAR_ELEMENT = 'featherbase-bar'

interface ShellApp {
  name: string
  title: string
  /** #380 task 4.4: the app declares phone tabs, which the bar draws. */
  tabs?: boolean
  /** #941 (ADR 0019): the app's accent; the default (blue) is written as none. */
  accent?: string
}

// A page without a viewport lays out 980px wide on a phone, so the bar's
// phone-only tabs would never show; for an app with tabs the shell gives such
// a page the device's width.
// #1385 (slice 5, the owner's choice A): every Featherbase page opts in to the browser's cross-page view
// transition (apps/web/index.html for the Admin), so moving between apps the frame holds still while the page
// changes. The frame names its own parts (the sidebar element); the app's page is otherwise untouched.
export const VIEW_TRANSITION = '<style data-featherbase-transition>@view-transition{navigation:auto}</style>'

const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">'
const HAS_VIEWPORT = /<meta\s[^>]*name\s*=\s*["']?viewport/i

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

export function composeRuntimeShell(html: string, app: ShellApp): string {
  const accent = app.accent && app.accent !== DEFAULT_APP_ACCENT ? escapeHtml(app.accent) : undefined
  const script = `${app.tabs && !HAS_VIEWPORT.test(html) ? VIEWPORT : ''}<script type="module" src="${BAR_SCRIPT}"></script>${VIEW_TRANSITION}`
  const host = `<${BAR_ELEMENT} data-app="${escapeHtml(app.name)}" data-title="${escapeHtml(app.title)}"${accent ? ` data-accent="${accent}"` : ''}></${BAR_ELEMENT}>`
  // The accent is on the document's <html> so Shop Floor's accent tokens
  // apply from the first frame, without a script. A document with no <html>
  // tag keeps its markup; the bar still carries the accent from its host.
  const accented = accent ? html.replace(/<html\b([^>]*)>/i, (_match, attributes: string) => `<html${attributes} data-featherbase-accent="${accent}">`) : html
  const rooted = rootRuntimeEntryAssets(accented, app.name)
  const body = /<body(?:\s[^>]*)?>/i
  // #1260: first in the head, so the bar bundle (which also waits out a
  // deploy's gap for the page's requests) runs before the app's own module
  // scripts, which run in document order after it.
  const head = /<head(?:\s[^>]*)?>/i
  if (!body.test(rooted) && !head.test(rooted)) return `${script}${host}${rooted}`
  const withScript = head.test(rooted) ? rooted.replace(head, (match) => `${match}${script}`) : `${script}${rooted}`
  return body.test(withScript)
    ? withScript.replace(body, (match) => `${match}${host}`)
    : withScript.replace(script, `${script}${host}`)
}

// A nested navigation still serves the app's declared entry document. Root
// only the document's resource URLs: a <base> would also rewrite package-owned
// hash and query links away from the current deep location.
function rootRuntimeEntryAssets(html: string, app: string): string {
  const root = `https://runtime.invalid/${encodeURIComponent(app)}/`
  const rooted = (value: string) => {
    if (!value || /^(?:[/?#]|[a-z][a-z\d+.-]*:)/i.test(value)) return value
    const url = new URL(value, root)
    return `${url.pathname}${url.search}${url.hash}`
  }
  const rewriteAttribute = (tag: string, attribute: string, transform = rooted) => tag.replace(
    new RegExp(`(\\s${attribute}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))`, 'gi'),
    (_match, prefix: string, doubleQuoted: string | undefined, singleQuoted: string | undefined, unquoted: string | undefined) => {
      const value = doubleQuoted ?? singleQuoted ?? unquoted ?? ''
      const quote = doubleQuoted !== undefined ? '"' : singleQuoted !== undefined ? "'" : ''
      return `${prefix}${quote}${transform(value)}${quote}`
    },
  )
  const rewriteSrcset = (value: string) => {
    let result = ''
    let position = 0
    while (position < value.length) {
      const whitespace = value.slice(position).match(/^\s+/)?.[0]
      if (whitespace) {
        result += whitespace
        position += whitespace.length
      }
      if (position >= value.length) break
      if (value[position] === ',') {
        result += ','
        position += 1
        continue
      }

      const start = position
      const dataUrl = value.slice(position, position + 5).toLowerCase() === 'data:'
      while (position < value.length && !/\s/.test(value[position]) && (dataUrl || value[position] !== ',')) position += 1
      result += rooted(value.slice(start, position))
      while (position < value.length && value[position] !== ',') {
        result += value[position]
        position += 1
      }
    }
    return result
  }
  const rewriteCssUrls = (css: string) => css.replace(
    /url\(\s*(?:(["'])(.*?)\1|([^)]*?))\s*\)/gi,
    (_match, quote: string | undefined, quoted: string | undefined, unquoted: string | undefined) => {
      const value = quote ? (quoted ?? '') : (unquoted ?? '').trim()
      return `url(${quote ?? ''}${rooted(value)}${quote ?? ''})`
    },
  )

  const resources: Record<string, string[]> = {
    script: ['src'],
    img: ['src', 'srcset'],
    iframe: ['src'],
    embed: ['src'],
    source: ['src', 'srcset'],
    track: ['src'],
    audio: ['src'],
    video: ['src', 'poster'],
    input: ['src'],
    object: ['data'],
    link: ['href'],
  }
  const withResourceAttributes = html.replace(/<([a-z][\w:-]*)\b[^>]*>/gi, (tag, rawName: string) => {
    const name = rawName.toLowerCase()
    let rewritten = tag
    for (const attribute of resources[name] ?? [])
      rewritten = rewriteAttribute(rewritten, attribute, attribute === 'srcset' ? rewriteSrcset : rooted)
    return rewriteAttribute(rewritten, 'style', rewriteCssUrls)
  })
  return withResourceAttributes.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
    (_match, opening: string, css: string, closing: string) => `${opening}${rewriteCssUrls(css)}${closing}`,
  )
}
