import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useReleaseBoot } from '../lib/bootScreen'
import { SIZE, SQUARES, colOf, guardOf, knightMoves, randomPuzzle, rowOf, type PieceKind, type Puzzle } from '../lib/knightPuzzle'
import { hasPreviousPage } from '../lib/pageHistory'

type Game = {
  round: number
  puzzle: Puzzle
  knight: number
  moves: number
  taken: number[]
  /** The black piece that took the knight. */
  takenBy: number | null
}

const nameOf = (square: number) => `${'abcde'[colOf(square)]}${SIZE - rowOf(square)}`
const placeAt = (square: number) => ({ transform: `translate(${colOf(square) * 100}%, ${rowOf(square) * 100}%)` })

function startGame(puzzle: Puzzle, round: number): Game {
  return { round, puzzle, knight: puzzle.knight, moves: 0, taken: [], takenBy: null }
}

function moveKnight(game: Game, square: number): Game {
  const left = game.puzzle.pieces.filter((piece) => !game.taken.includes(piece.id))
  const hit = left.find((piece) => piece.square === square)
  const after = left.filter((piece) => piece !== hit)
  return {
    ...game,
    knight: square,
    moves: game.moves + 1,
    taken: hit ? [...game.taken, hit.id] : game.taken,
    takenBy: hit?.kind === 'king' ? null : guardOf(square, after)?.id ?? null,
  }
}

const BASE = 'M12 38h24a2 2 0 0 1 2 2v4H10v-4a2 2 0 0 1 2-2Z'

const SHAPES: Record<PieceKind, string[]> = {
  king: [
    'M22 4h4v4h4v4h-4v5h-4v-5h-4V8h4Z',
    'M24 17c-3.500 0-5.500 2.500-5.500 5.500C15 19 6.500 20 6.500 27.500c0 4 3 7 6.500 9.500h22c3.500-2.500 6.500-5.500 6.500-9.500C41.500 20 33 19 29.500 22.500c0-3-2-5.500-5.500-5.500Z',
    BASE,
  ],
  rook: ['M11 7h6v4h4V7h6v4h4V7h6v10l-4 4v11l3 5H12l3-5V21l-4-4Z', BASE],
  bishop: [
    'M24 4a3 3 0 0 1 3 3c0 1-.4 1.800-1 2.300C32 13 35 18 35 23.500c0 4-2 7-5 9l2 4.500H16l2-4.500c-3-2-5-5-5-9C13 18 16 13 22 9.300c-.6-.5-1-1.300-1-2.300a3 3 0 0 1 3-3Z',
    BASE,
  ],
  knight: [
    'M35 37H14c0-7 5-9.500 7-15-3 .5-4.500 2.500-7.500 4-2.300 1.100-4.800-.3-5-2.700-.2-3.300 3-6.300 5-9.800 1-1.800.8-4.300.8-7L19 9.500c1-.5 2-.7 3-.8L24.500 5l2.300 4.500C34 12.500 37 21 35 37Z',
    BASE,
  ],
  pawn: ['M24 10a7 7 0 0 1 5 11.900h3v4h-4c.5 5 3 8 6 11.100H14c3-3.100 5.500-6.100 6-11.100h-4v-4h3A7 7 0 0 1 24 10Z', BASE],
}

function PieceIcon({ kind }: { kind: PieceKind }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" strokeWidth="2" strokeLinejoin="round">
      {SHAPES[kind].map((shape) => <path key={shape} d={shape} />)}
      {kind === 'knight' && <circle cx="18.500" cy="15" r="1.500" className="lost-eye" />}
    </svg>
  )
}

export default function NotFound() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [game, setGame] = useState(() => startGame(randomPuzzle(), 0))
  const [canGoBack] = useState(hasPreviousPage)
  useReleaseBoot(true)

  useEffect(() => {
    const title = document.title
    document.title = 'Page not found | Fantasy League Chess'
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex'
    document.head.append(robots)
    return () => {
      document.title = title
      robots.remove()
    }
  }, [])

  const { puzzle, knight, moves, taken, takenBy, round } = game
  const { pieces, best } = puzzle
  const captor = pieces.find((piece) => piece.id === takenBy)
  const won = pieces.some((piece) => piece.kind === 'king' && taken.includes(piece.id))
  const legal = won || captor ? [] : knightMoves(knight)

  const status = won
    ? moves === best
      ? `King taken in ${moves} moves, the fastest possible.`
      : `King taken in ${moves} moves. It can be done in ${best}.`
    : captor
      ? `The ${captor.kind} was guarding that square.`
      : moves === 0
        ? `Take the king in ${best} moves. Stay off the squares black is guarding.`
        : `${moves} ${moves === 1 ? 'move' : 'moves'} so far.`

  return (
    <section className="lost-page">
      <div className="lost-404">
        <span className="lost-digit" aria-hidden="true">4</span>
        <div className="lost-board" role="group" aria-label="Knight puzzle">
          {SQUARES.map((square) => {
            const canMove = legal.includes(square)
            const black = pieces.find((piece) => piece.square === square && !taken.includes(piece.id))
            const piece = square === knight ? 'your knight' : black ? `black ${black.kind}` : ''
            return (
              <button
                key={square}
                type="button"
                className={`lost-square ${(rowOf(square) + colOf(square)) % 2 ? '' : 'is-dark'} ${canMove ? 'is-legal' : ''} ${canMove && black ? 'is-capture' : ''}`}
                aria-label={[nameOf(square), piece, canMove ? 'move knight here' : ''].filter(Boolean).join(', ')}
                aria-disabled={!canMove}
                tabIndex={canMove || square === knight ? 0 : -1}
                onClick={() => {
                  if (canMove) setGame((was) => moveKnight(was, square))
                }}
              />
            )
          })}
          {pieces.map((piece) => (
            <span
              key={`${round}-${piece.id}`}
              className={`lost-piece is-black ${piece.kind === 'king' ? 'is-target' : ''} ${taken.includes(piece.id) ? 'is-taken' : ''} ${piece === captor ? 'is-captor' : ''}`}
              style={placeAt(piece === captor ? knight : piece.square)}
            >
              <PieceIcon kind={piece.kind} />
            </span>
          ))}
          <span
            key={`knight-${round}`}
            className={`lost-piece is-white ${captor ? 'is-taken' : ''}`}
            style={placeAt(knight)}
          >
            <PieceIcon kind="knight" />
          </span>
        </div>
        <span className="lost-digit" aria-hidden="true">4</span>
      </div>

      <div className="lost-puzzle">
        <p role="status">{status}</p>
        <div className="lost-puzzle-actions">
          {captor && (
            <button type="button" onClick={() => setGame(startGame(puzzle, round + 1))} className="lost-again">
              Try again
            </button>
          )}
          <button type="button" onClick={() => setGame(startGame(randomPuzzle(), round + 1))} className="lost-again">
            New puzzle
          </button>
        </div>
      </div>

      <div className="lost-copy">
        <h1>
          <span className="sr-only">Error 404: </span>This page is off the board
        </h1>
        <p>The link may be wrong, or it may lead somewhere you don't have access to.</p>
        <div className="lost-actions">
          <Link to={user ? '/dashboard' : '/'} className="lost-home">
            {user ? 'Go to dashboard' : 'Go to homepage'}
          </Link>
          {canGoBack && (
            <button type="button" onClick={() => navigate(-1)} className="lost-back">
              Go back
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
