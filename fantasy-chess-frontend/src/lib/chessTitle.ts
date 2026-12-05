const TITLE_LONG: Record<string, string> = {
  GM: 'Grandmaster',
  IM: 'International Master',
  FM: 'FIDE Master',
  CM: 'Candidate Master',
  WGM: 'Woman Grandmaster',
  WIM: 'Woman International Master',
  WFM: 'Woman FIDE Master',
  WCM: 'Woman Candidate Master',
  NM: 'National Master',
}

const HANDLE_TITLES: Record<string, string> = {
  hikaru: 'GM',
  firouzja2003: 'GM',
  magnuscarlsen: 'GM',
  hansontwitch: 'GM',
  jefferyx: 'GM',
  gothamchess: 'IM',
  imrosen: 'IM',
  nicholas_ilic: 'FM',
  annacramling: 'WFM',
  chessgirl_leyla: 'WCM',
}

export function chessTitleCode(raw?: string | null) {
  const title = (raw || '').trim().toUpperCase()
  if (!title || title === 'UNTITLED' || title === 'NONE') return null
  return title
}

export function chessTitleLong(raw?: string | null) {
  const title = chessTitleCode(raw)
  if (!title) return null
  return TITLE_LONG[title] || title
}

export function chessTitleForHandle(handle?: string | null, stored?: string | null) {
  if (handle) {
    const known = HANDLE_TITLES[handle.toLowerCase()]
    if (known) return known
  }
  return chessTitleCode(stored)
}
