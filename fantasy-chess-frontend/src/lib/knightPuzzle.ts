// The puzzle on the 404 page: a white knight has to take the black king on a 5x5 board.
// Black's pieces stay put, but they take the knight if it lands on a square they guard.
// Squares are numbered from the top left.

export type PieceKind = 'king' | 'rook' | 'bishop' | 'knight' | 'pawn'
export type Piece = { id: number; kind: PieceKind; square: number }
export type Puzzle = { knight: number; pieces: Piece[]; best: number }

export const SIZE = 5
export const SQUARES = Array.from({ length: SIZE * SIZE }, (_, square) => square)

const KNIGHT_STEPS = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]]

const STEPS: Record<PieceKind, number[][]> = {
  king: [...STRAIGHT, ...DIAGONAL],
  rook: STRAIGHT,
  bishop: DIAGONAL,
  knight: KNIGHT_STEPS,
  // Black pawns capture down the board.
  pawn: [[1, 1], [1, -1]],
}

// Used only if no random position works out.
const FALLBACK: Puzzle = { knight: 20, pieces: [{ id: 0, kind: 'king', square: 4 }], best: 4 }

export const rowOf = (square: number) => Math.floor(square / SIZE)
export const colOf = (square: number) => square % SIZE

function step(from: number, [down, across]: number[]) {
  const row = rowOf(from) + down
  const col = colOf(from) + across
  return row >= 0 && row < SIZE && col >= 0 && col < SIZE ? row * SIZE + col : null
}

export function knightMoves(from: number) {
  return KNIGHT_STEPS.map((by) => step(from, by)).filter((square): square is number => square !== null)
}

function guards(piece: Piece, target: number, pieces: Piece[]) {
  const slides = piece.kind === 'rook' || piece.kind === 'bishop'
  return STEPS[piece.kind].some((by) => {
    let square = step(piece.square, by)
    while (square !== null) {
      if (square === target) return true
      if (!slides || pieces.some((other) => other.square === square)) return false
      square = step(square, by)
    }
    return false
  })
}

/** The piece that would take a knight standing on this square. */
export function guardOf(square: number, pieces: Piece[]) {
  return pieces.find((piece) => piece.square !== square && guards(piece, square, pieces))
}

/** Fewest moves to take the king without losing the knight, or null when it cannot be done. */
export function fewestMoves(knight: number, pieces: Piece[]) {
  const keyOf = (at: number, left: Piece[]) => `${at}:${left.map((piece) => piece.id).join()}`
  const seen = new Set([keyOf(knight, pieces)])
  const queue = [{ knight, pieces, moves: 0 }]
  for (const now of queue) {
    for (const square of knightMoves(now.knight)) {
      const moves = now.moves + 1
      if (now.pieces.some((piece) => piece.kind === 'king' && piece.square === square)) return moves
      const left = now.pieces.filter((piece) => piece.square !== square)
      const key = keyOf(square, left)
      if (seen.has(key) || guardOf(square, left)) continue
      seen.add(key)
      queue.push({ knight: square, pieces: left, moves })
    }
  }
  return null
}

const pick = <T,>(from: T[]) => from[Math.floor(Math.random() * from.length)]

function randomPosition(): Puzzle | null {
  const free = [...SQUARES]
  const place = (allowed: (square: number) => boolean = () => true) => {
    const square = pick(free.filter(allowed))
    free.splice(free.indexOf(square), 1)
    return square
  }

  const knight = place()
  const pieces: Piece[] = [{ id: 0, kind: 'king', square: place() }]
  const guardCount = 2 + Math.floor(Math.random() * 3)
  for (let id = 1; id <= guardCount; id += 1) {
    const kind = pick<PieceKind>(['rook', 'bishop', 'knight', 'pawn', 'pawn'])
    const square = place((at) => kind !== 'pawn' || (rowOf(at) > 0 && rowOf(at) < SIZE - 1))
    pieces.push({ id, kind, square })
  }

  if (guardOf(knight, pieces)) return null
  const best = fewestMoves(knight, pieces)
  // The guards have to matter: the quickest route on an empty board must not work.
  if (best === null || best < 3 || best > 6 || best === fewestMoves(knight, [pieces[0]])) return null
  return { knight, pieces, best }
}

export function randomPuzzle(): Puzzle {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const puzzle = randomPosition()
    if (puzzle) return puzzle
  }
  return FALLBACK
}
