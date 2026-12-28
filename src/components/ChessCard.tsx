import { useState } from 'react';
import { RotateCcw } from 'lucide-react';

type Piece = string | null;
const INIT_BOARD: Piece[][] = [
  ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
  ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
  [null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null],
  [null, null, null, null, null, null, null, null],
  ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
  ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
];

const GLYPHS: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};

const isWhite = (p: Piece) => Boolean(p && p === p.toUpperCase());

function legalMoves(board: Piece[][], r: number, c: number): Array<[number, number]> {
  const p = board[r][c];
  if (!p) return [];
  const w = isWhite(p);
  const type = p.toLowerCase();
  const out: Array<[number, number]> = [];
  const ok = (nr: number, nc: number) => nr >= 0 && nr < 8 && nc >= 0 && nc < 8;
  const enemy = (nr: number, nc: number) => board[nr][nc] !== null && isWhite(board[nr][nc]) !== w;
  const empty = (nr: number, nc: number) => board[nr][nc] === null;

  const slide = (dirs: Array<[number, number]>) => {
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (ok(nr, nc)) {
        if (empty(nr, nc)) out.push([nr, nc]);
        else {
          if (enemy(nr, nc)) out.push([nr, nc]);
          break;
        }
        nr += dr; nc += dc;
      }
    }
  };

  if (type === 'p') {
    const dir = w ? -1 : 1;
    const start = w ? 6 : 1;
    if (ok(r + dir, c) && empty(r + dir, c)) {
      out.push([r + dir, c]);
      if (r === start && empty(r + dir * 2, c)) out.push([r + dir * 2, c]);
    }
    for (const dc of [-1, 1]) {
      if (ok(r + dir, c + dc) && enemy(r + dir, c + dc)) out.push([r + dir, c + dc]);
    }
  } else if (type === 'n') {
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const nr = r + dr, nc = c + dc;
      if (ok(nr, nc) && (empty(nr, nc) || enemy(nr, nc))) out.push([nr, nc]);
    }
  } else if (type === 'b') slide([[-1, -1], [-1, 1], [1, -1], [1, 1]]);
  else if (type === 'r') slide([[-1, 0], [1, 0], [0, -1], [0, 1]]);
  else if (type === 'q') slide([[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]);
  else if (type === 'k') {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const nr = r + dr, nc = c + dc;
      if (ok(nr, nc) && (empty(nr, nc) || enemy(nr, nc))) out.push([nr, nc]);
    }
  }
  return out;
}

export function ChessCard() {
  const [board, setBoard] = useState<Piece[][]>(() => INIT_BOARD.map((r) => [...r]));
  const [turn, setTurn] = useState<'w' | 'b'>('w');
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<[[number, number], [number, number]] | null>(null);
  const [moves, setMoves] = useState<string[]>([]);

  const targets = sel ? legalMoves(board, sel[0], sel[1]) : [];
  const files = 'abcdefgh';

  function handleSquare(r: number, c: number) {
    if (sel) {
      const isTarget = targets.some(([tr, tc]) => tr === r && tc === c);
      if (isTarget) {
        const next = board.map((row) => [...row]);
        const piece = next[sel[0]][sel[1]]!;
        next[r][c] = piece === 'P' && r === 0 ? 'Q' : piece === 'p' && r === 7 ? 'q' : piece;
        next[sel[0]][sel[1]] = null;
        setBoard(next);
        setLastMove([sel, [r, c]]);
        setMoves((m) => [...m, `${files[sel[1]]}${8 - sel[0]}→${files[c]}${8 - r}`]);
        setTurn((t) => (t === 'w' ? 'b' : 'w'));
        setSel(null);
        return;
      }
    }
    const p = board[r][c];
    if (p && ((turn === 'w' && isWhite(p)) || (turn === 'b' && !isWhite(p)))) {
      setSel([r, c]);
    } else {
      setSel(null);
    }
  }

  function reset() {
    setBoard(INIT_BOARD.map((r) => [...r]));
    setTurn('w');
    setSel(null);
    setLastMove(null);
    setMoves([]);
  }

  return (
    <div className="chess-widget">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <strong style={{ fontSize: 13.5 }}>Chess</strong>
          <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--loci-text-secondary)' }}>
            {turn === 'w' ? 'White to move' : 'Black to move'}
          </span>
        </div>
        <button className="icon-btn" onClick={reset} title="Reset board">
          <RotateCcw size={14} />
        </button>
      </div>
      <div className="chess-board">
        {board.map((row, r) =>
          row.map((p, c) => {
            const light = (r + c) % 2 === 0;
            const isSel = sel?.[0] === r && sel?.[1] === c;
            const isTarget = targets.some(([tr, tc]) => tr === r && tc === c);
            const isLast = lastMove && ((lastMove[0][0] === r && lastMove[0][1] === c) || (lastMove[1][0] === r && lastMove[1][1] === c));
            return (
              <button
                key={`${r}-${c}`}
                className={`chess-sq ${light ? 'light' : 'dark'}${isSel ? ' selected' : ''}${isLast ? ' last' : ''}`}
                onClick={() => handleSquare(r, c)}
                aria-label={`${files[c]}${8 - r}`}
              >
                {p && (
                  <span style={{ color: isWhite(p) ? '#FFF8EE' : '#2C2118', textShadow: isWhite(p) ? '0 1px 2px #5C3A28' : '0 1px 1px rgba(255,255,255,0.28)' }}>
                    {GLYPHS[p]}
                  </span>
                )}
                {isTarget && <span className="chess-dot" />}
              </button>
            );
          })
        )}
      </div>
      {moves.length > 0 && (
        <div style={{ fontSize: 11.5, color: 'var(--loci-text-secondary)', fontFamily: 'var(--loci-font-mono)', maxHeight: 42, overflowY: 'auto' }}>
          {moves.slice(-8).join('  ')}
        </div>
      )}
    </div>
  );
}
