import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'

dotenv.config({ path: new URL('../.env', import.meta.url) })

const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
const key = process.env.SB_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Missing VITE_SUPABASE_URL / SUPABASE_URL or SB_SECRET_KEY')
  process.exit(1)
}

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const CHESSGM_USERNAME = 'ChessGM'
const NPCS = [
  { username: 'RapidRook', email: 'npc.rapidrook@invalid.local' },
  { username: 'ForkMaster', email: 'npc.forkmaster@invalid.local' },
  { username: 'QuietMove', email: 'npc.quietmove@invalid.local' },
  { username: 'EndgameAce', email: 'npc.endgameace@invalid.local' },
  { username: 'PinAndWin', email: 'npc.pinandwin@invalid.local' },
  { username: 'SacTheExchange', email: 'npc.sactheexchange@invalid.local' },
]

const LEAGUES = [
  {
    name: 'Kingside Classic',
    description: 'Private invitational. ChessGM ran away with this one.',
    join_code: 'KSCLASS',
    start_date: '2026-08-17',
    end_date: '2026-09-14',
    week_start_date: '2026-08-17',
    scores: {
      ChessGM: 900,
      RapidRook: 410,
      ForkMaster: 355,
      QuietMove: 298,
      EndgameAce: 241,
      PinAndWin: 188,
      SacTheExchange: 122,
    },
  },
  {
    name: 'Queenside Qualifier',
    description: 'Private invitational. ChessGM finished last.',
    join_code: 'QSQUAL',
    start_date: '2026-09-21',
    end_date: '2026-10-19',
    week_start_date: '2026-09-21',
    scores: {
      RapidRook: 312,
      ForkMaster: 265,
      QuietMove: 198,
      EndgameAce: 141,
      PinAndWin: 87,
      SacTheExchange: 33,
      ChessGM: -50,
    },
  },
]

function must(label, error) {
  if (error) {
    console.error(label, error.message || error)
    process.exit(1)
  }
}

async function ensureNpc(npc) {
  const { data: existing, error: lookupError } = await sb
    .from('users')
    .select('id, username')
    .eq('username', npc.username)
    .maybeSingle()
  must(`lookup ${npc.username}`, lookupError)
  if (existing?.id) return existing.id

  const { data: created, error: createError } = await sb.auth.admin.createUser({
    email: npc.email,
    password: randomBytes(24).toString('base64url') + 'Aa1!',
    email_confirm: true,
    user_metadata: { username: npc.username },
  })
  must(`create auth user ${npc.username}`, createError)
  const id = created.user.id

  const { error: upsertError } = await sb.from('users').upsert(
    {
      id,
      email: npc.email,
      username: npc.username,
      coins: 0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  )
  must(`upsert profile ${npc.username}`, upsertError)
  return id
}

async function ensureLeague(spec, creatorId, memberIds, idByName) {
  const { data: existing, error: existingError } = await sb
    .from('leagues')
    .select('id')
    .eq('join_code', spec.join_code)
    .maybeSingle()
  must(`lookup league ${spec.name}`, existingError)

  const payload = {
    name: spec.name,
    description: spec.description,
    is_public: false,
    buy_in: 10,
    max_members: 10,
    max_players_per_team: 10,
    start_date: spec.start_date,
    end_date: spec.end_date,
    join_code: spec.join_code,
    creator_id: creatorId,
    member_ids: memberIds,
    draft_order: memberIds,
    current_draft_turn: memberIds.length,
    draft_started: true,
    draft_completed: true,
    marketplace_started: true,
    marketplace_completed: true,
    marketplace_order: memberIds,
    current_marketplace_turn: memberIds.length,
    payout_processed: true,
  }

  let leagueId = existing?.id
  if (leagueId) {
    const { error } = await sb.from('leagues').update(payload).eq('id', leagueId)
    must(`update league ${spec.name}`, error)
  } else {
    // Insert trigger requires a start date 7+ days out; backdate on update.
    const { data, error } = await sb
      .from('leagues')
      .insert({ ...payload, start_date: '2026-12-14', end_date: '2027-01-11' })
      .select('id')
      .single()
    must(`insert league ${spec.name}`, error)
    leagueId = data.id
    const { error: dateError } = await sb
      .from('leagues')
      .update({ start_date: spec.start_date, end_date: spec.end_date })
      .eq('id', leagueId)
    must(`backdate league ${spec.name}`, dateError)
  }

  for (const userId of memberIds) {
    const { error: teamError } = await sb.from('teams').upsert(
      { user_id: userId, league_id: leagueId, player_ids: [] },
      { onConflict: 'user_id,league_id' },
    )
    if (teamError) {
      const { data: team } = await sb
        .from('teams')
        .select('id')
        .eq('user_id', userId)
        .eq('league_id', leagueId)
        .maybeSingle()
      if (!team) {
        const { error: insertTeamError } = await sb.from('teams').insert({
          user_id: userId,
          league_id: leagueId,
          player_ids: [],
        })
        must(`team ${userId}`, insertTeamError)
      }
    }

    const { data: lineup } = await sb
      .from('lineups')
      .select('id')
      .eq('user_id', userId)
      .eq('league_id', leagueId)
      .eq('week_start_date', spec.week_start_date)
      .maybeSingle()

    const username = Object.keys(idByName).find((name) => idByName[name] === userId)
    const totalPoints = spec.scores[username]
    if (totalPoints == null) continue

    if (lineup?.id) {
      const { error } = await sb.from('lineups').update({ total_points: totalPoints, player_ids: [] }).eq('id', lineup.id)
      must(`update lineup ${username} ${spec.name}`, error)
    } else {
      const { error } = await sb.from('lineups').insert({
        user_id: userId,
        league_id: leagueId,
        week_start_date: spec.week_start_date,
        player_ids: [],
        total_points: totalPoints,
      })
      must(`insert lineup ${username} ${spec.name}`, error)
    }
  }

  return leagueId
}

const { data: chessgm, error: chessgmError } = await sb
  .from('users')
  .select('id, username')
  .eq('username', CHESSGM_USERNAME)
  .single()
must('find ChessGM', chessgmError)

const idByName = { [CHESSGM_USERNAME]: chessgm.id }
for (const npc of NPCS) {
  idByName[npc.username] = await ensureNpc(npc)
}

const memberIds = [
  chessgm.id,
  ...NPCS.map((npc) => idByName[npc.username]),
]

for (const spec of LEAGUES) {
  const leagueId = await ensureLeague(spec, chessgm.id, memberIds, idByName)
  const standings = Object.entries(spec.scores)
    .sort((a, b) => b[1] - a[1])
    .map(([name, points], i) => `${i + 1}. ${name} ${points}`)
  console.log(`${spec.name} (${leagueId}, private, ended ${spec.end_date})`)
  console.log(standings.join('\n'))
  console.log('')
}
