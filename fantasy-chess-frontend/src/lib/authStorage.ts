const DB_NAME = 'flc-pwa-auth'
const STORE = 'kv'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function idbGet(key: string): Promise<string | null> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
        request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null)
        request.onerror = () => reject(request.error)
      }),
  )
}

function idbSet(key: string, value: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      }),
  )
}

function idbDelete(key: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
      }),
  )
}

function idbKeys(): Promise<string[]> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys()
        request.onsuccess = () => resolve((request.result || []).map((key) => String(key)))
        request.onerror = () => reject(request.error)
      }),
  )
}

/** Ask iOS/Android not to evict the PWA's login + push data. */
export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    // persist() is best-effort; login still goes to localStorage + IndexedDB.
  }
}

export const authStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => {
    window.localStorage.setItem(key, value)
    void idbSet(key, value).catch(() => undefined)
  },
  removeItem: (key: string) => {
    window.localStorage.removeItem(key)
    void idbDelete(key).catch(() => undefined)
  },
}

/** If Safari wiped localStorage, put the IndexedDB copy back before getSession. */
export async function hydrateAuthStorage(): Promise<void> {
  if (typeof window === 'undefined' || !window.indexedDB) return
  await requestPersistentStorage()
  try {
    const keys = await idbKeys()
    await Promise.all(
      keys.map(async (key) => {
        if (window.localStorage.getItem(key)) return
        const value = await idbGet(key)
        if (value) window.localStorage.setItem(key, value)
      }),
    )
  } catch {
    // IndexedDB can be blocked; localStorage alone still works.
  }
}

export function sessionTokensFromStorage(): { access_token: string; refresh_token: string } | null {
  if (typeof window === 'undefined') return null
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index)
    if (!key?.startsWith('sb-') || !key.endsWith('-auth-token')) continue
    const raw = window.localStorage.getItem(key)
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw) as {
        access_token?: string
        refresh_token?: string
        currentSession?: { access_token?: string; refresh_token?: string }
      }
      const session = parsed.currentSession ?? parsed
      if (session.access_token && session.refresh_token) {
        return { access_token: session.access_token, refresh_token: session.refresh_token }
      }
    } catch {
      // Skip malformed rows.
    }
  }
  return null
}
