import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { isStandaloneDisplay } from '../lib/webPush'

const APP_HOSTS = new Set(['fantasyleaguechess.com', 'www.fantasyleaguechess.com'])

function hasBlockedHrefScheme(href: string) {
  const scheme = href.trim().toLowerCase()
  return (
    scheme.startsWith('javascript:')
    || scheme.startsWith('data:')
    || scheme.startsWith('vbscript:')
    || scheme.startsWith('mailto:')
    || scheme.startsWith('tel:')
  )
}

function isAppUrl(url: URL) {
  if (url.origin === window.location.origin) return true
  return APP_HOSTS.has(url.hostname) && APP_HOSTS.has(window.location.hostname)
}

function routeFromUrl(url: URL) {
  return `${url.pathname}${url.search}${url.hash}`
}

function currentRoute() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`
}

export default function PwaLinkCapture() {
  const navigate = useNavigate()

  useEffect(() => {
    const go = (url: URL) => {
      const next = routeFromUrl(url)
      if (next !== currentRoute()) navigate(next)
    }

    const onClick = (event: MouseEvent) => {
      if (!isStandaloneDisplay()) return
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

      const anchor = (event.target as Element | null)?.closest?.('a')
      if (!anchor || anchor.hasAttribute('download')) return

      const href = anchor.getAttribute('href')
      if (!href || hasBlockedHrefScheme(href)) return

      let url: URL
      try {
        url = new URL(href, window.location.href)
      } catch {
        return
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return
      if (!isAppUrl(url)) return
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return

      event.preventDefault()
      go(url)
    }

    document.addEventListener('click', onClick, true)

    const launchQueue = (window as Window & {
      launchQueue?: { setConsumer: (consumer: (params: { targetURL?: string }) => void) => void }
    }).launchQueue
    launchQueue?.setConsumer((params) => {
      if (!params.targetURL) return
      try {
        const url = new URL(params.targetURL, window.location.origin)
        if (isAppUrl(url)) go(url)
      } catch {
        // Ignore malformed launch URLs.
      }
    })

    const originalOpen = window.open.bind(window)
    window.open = ((url?: string | URL, target?: string, features?: string) => {
      if (url && isStandaloneDisplay()) {
        try {
          const parsed = new URL(String(url), window.location.href)
          if (isAppUrl(parsed)) {
            go(parsed)
            return window
          }
        } catch {
          // Fall through to the real window.open.
        }
      }
      return originalOpen(url, target, features)
    }) as typeof window.open

    return () => {
      document.removeEventListener('click', onClick, true)
      window.open = originalOpen
    }
  }, [navigate])

  return null
}
