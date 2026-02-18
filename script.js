/* global Chess */

const SPRITE_CONFIG = {
  src: 'chess_sprite.png',
  tileSize: 16,
  columns: 6,
  rows: 5,
  // Configure which sprite row (0..4, top-to-bottom) is used for each side.
  rowByColor: { w: 0, b: 4 },
  // In each row: rook, knight, bishop, queen, king, pawn.
  colByPiece: { r: 0, n: 1, b: 2, q: 3, k: 4, p: 5 }
};

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);
const ELIZABETH_LINES = [
  'Interesting.',
  "Let's see how you handle this.",
  'You left that square weak.',
  'Your move.'
];

const startScreen = document.querySelector('#startScreen');
const gameScreen = document.querySelector('#gameScreen');
const startForm = document.querySelector('#startForm');

const boardEl = document.querySelector('#board');
const statusTextEl = document.querySelector('#statusText');
const turnIndicatorEl = document.querySelector('#turnIndicator');
const playerColorTagEl = document.querySelector('#playerColorTag');
const elizabethLineEl = document.querySelector('#elizabethLine');

const youScoreEl = document.querySelector('#youScore');
const computerScoreEl = document.querySelector('#computerScore');
const youCapturedEl = document.querySelector('#youCaptured');
const computerCapturedEl = document.querySelector('#computerCaptured');

const promotionModal = document.querySelector('#promotionModal');
const promotionButtons = Array.from(document.querySelectorAll('.promotion-btn'));

const endModal = document.querySelector('#endModal');
const endMessageEl = document.querySelector('#endMessage');
const newGameBtn = document.querySelector('#newGameBtn');

let game = null;
let playerColor = 'w';
let computerColor = 'b';
let selectedSquare = null;
let legalMovesForSelection = [];
let legalCaptureSquares = [];
let lastMoveSquares = [];
let waitingForComputer = false;
let pendingPromotion = null;
let ChessEngine = null;

function applySpriteConfig() {
  const root = document.documentElement;
  root.style.setProperty('--sprite-image', `url("${SPRITE_CONFIG.src}")`);
  root.style.setProperty('--sprite-columns', String(SPRITE_CONFIG.columns));
  root.style.setProperty('--sprite-rows', String(SPRITE_CONFIG.rows));
}

function createPieceSprite(pieceType, pieceColor, extraClass = '') {
  const col = SPRITE_CONFIG.colByPiece[pieceType];
  const row = SPRITE_CONFIG.rowByColor[pieceColor];
  if (typeof col !== 'number' || typeof row !== 'number') return null;
  const posX = SPRITE_CONFIG.columns > 1 ? (col / (SPRITE_CONFIG.columns - 1)) * 100 : 0;
  const posY = SPRITE_CONFIG.rows > 1 ? (row / (SPRITE_CONFIG.rows - 1)) * 100 : 0;

  const sprite = document.createElement('span');
  sprite.className = extraClass ? `piece-sprite ${extraClass}` : 'piece-sprite';
  sprite.style.setProperty('--sprite-pos-x', `${posX}%`);
  sprite.style.setProperty('--sprite-pos-y', `${posY}%`);
  sprite.setAttribute('aria-hidden', 'true');
  return sprite;
}

applySpriteConfig();

function formatTurn(turn) {
  return turn === 'w' ? 'White' : 'Black';
}

function formatScore(value) {
  if (value > 0) return `+${value}`;
  return String(value);
}

function isPlayersPiece(square) {
  const piece = game.get(square);
  return piece && piece.color === playerColor;
}

function getBoardSquaresInViewOrder() {
  // Keep player's side at the bottom of the board.
  const files = playerColor === 'w'
    ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    : ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];

  const ranks = playerColor === 'w'
    ? [8, 7, 6, 5, 4, 3, 2, 1]
    : [1, 2, 3, 4, 5, 6, 7, 8];

  const squares = [];
  for (const rank of ranks) {
    for (const file of files) {
      squares.push(`${file}${rank}`);
    }
  }
  return squares;
}

function clearSelection() {
  selectedSquare = null;
  legalMovesForSelection = [];
  legalCaptureSquares = [];
}

function setStatus(isThinking = false) {
  if (game.game_over()) {
    statusTextEl.textContent = 'Game finished';
  } else if (isThinking) {
    statusTextEl.textContent = 'Thinking...';
  } else if (game.turn() === playerColor) {
    statusTextEl.textContent = 'Your move';
  } else {
    statusTextEl.textContent = 'Elizabeth is thinking...';
  }

  turnIndicatorEl.textContent = `Turn: ${formatTurn(game.turn())}`;
}

function renderBoard() {
  // Rebuild board from current FEN state to keep UI in sync.
  boardEl.innerHTML = '';
  const squares = getBoardSquaresInViewOrder();

  for (const square of squares) {
    const fileCode = square.charCodeAt(0) - 97;
    const rankNum = Number(square[1]);
    const isLight = (fileCode + rankNum) % 2 === 1;

    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `square ${isLight ? 'light' : 'dark'}`;
    cell.dataset.square = square;
    cell.setAttribute('aria-label', `Square ${square}`);

    const piece = game.get(square);
    if (piece) {
      const pieceSprite = createPieceSprite(piece.type, piece.color);
      if (pieceSprite) {
        cell.append(pieceSprite);
      }
    }

    if (selectedSquare === square) {
      cell.classList.add('selected');
    }

    if (legalCaptureSquares.includes(square)) {
      cell.classList.add('legal-capture');
    } else if (legalMovesForSelection.includes(square)) {
      cell.classList.add('legal-move');
    }

    if (lastMoveSquares.includes(square)) {
      cell.classList.add('last-move');
    }

    cell.addEventListener('click', () => onSquareClick(square));
    boardEl.append(cell);
  }
}

function onSquareClick(square) {
  // Ignore input while AI is moving, modal is open, or game is over.
  if (!game || waitingForComputer || pendingPromotion || game.game_over()) return;
  if (game.turn() !== playerColor) return;

  if (!selectedSquare) {
    if (!isPlayersPiece(square)) return;

    const legalMoves = game.moves({ square, verbose: true });
    selectedSquare = square;
    legalMovesForSelection = legalMoves.map((move) => move.to);
    legalCaptureSquares = legalMoves
      .filter((move) => Boolean(move.captured))
      .map((move) => move.to);
    renderBoard();
    return;
  }

  if (square === selectedSquare) {
    clearSelection();
    renderBoard();
    return;
  }

  if (isPlayersPiece(square)) {
    const legalMoves = game.moves({ square, verbose: true });
    selectedSquare = square;
    legalMovesForSelection = legalMoves.map((move) => move.to);
    legalCaptureSquares = legalMoves
      .filter((move) => Boolean(move.captured))
      .map((move) => move.to);
    renderBoard();
    return;
  }

  const isLegalTarget = legalMovesForSelection.includes(square);
  if (!isLegalTarget) return;

  const movingPiece = game.get(selectedSquare);
  const isPromotionMove = movingPiece
    && movingPiece.type === 'p'
    && ((movingPiece.color === 'w' && square[1] === '8') || (movingPiece.color === 'b' && square[1] === '1'));

  if (isPromotionMove) {
    pendingPromotion = { from: selectedSquare, to: square };
    promotionModal.classList.remove('hidden');
    return;
  }

  makeMove({ from: selectedSquare, to: square });
}

function makeMove(move) {
  const result = game.move(move);
  if (!result) return false;

  lastMoveSquares = [result.from, result.to];
  clearSelection();
  elizabethLineEl.textContent = '...';

  renderBoard();
  updateCapturedPieces();
  updateScore();
  setStatus(false);
  handleGameOver();

  if (!game.game_over() && game.turn() === computerColor) {
    waitingForComputer = true;
    setStatus(true);
    window.setTimeout(() => {
      computerMove();
    }, 260);
  }

  return true;
}

function updateCapturedPieces() {
  // Captures are derived from move history (verbose mode includes captured piece type).
  const history = game.history({ verbose: true });
  const youCaptured = [];
  const computerCaptured = [];

  for (const move of history) {
    if (!move.captured) continue;

    const capturedColor = move.color === 'w' ? 'b' : 'w';
    const capturedPiece = { type: move.captured, color: capturedColor };

    if (move.color === playerColor) {
      youCaptured.push(capturedPiece);
    } else {
      computerCaptured.push(capturedPiece);
    }
  }

  youCapturedEl.innerHTML = '';
  computerCapturedEl.innerHTML = '';

  for (const piece of youCaptured) {
    const chip = document.createElement('span');
    chip.className = 'piece-chip';
    const sprite = createPieceSprite(piece.type, piece.color, 'piece-sprite-chip');
    if (sprite) chip.append(sprite);
    youCapturedEl.append(chip);
  }

  for (const piece of computerCaptured) {
    const chip = document.createElement('span');
    chip.className = 'piece-chip';
    const sprite = createPieceSprite(piece.type, piece.color, 'piece-sprite-chip');
    if (sprite) chip.append(sprite);
    computerCapturedEl.append(chip);
  }
}

function countMaterial() {
  const board = game.board();
  const totals = { w: 0, b: 0 };

  for (const row of board) {
    for (const piece of row) {
      if (!piece) continue;
      totals[piece.color] += PIECE_VALUES[piece.type];
    }
  }

  return totals;
}

function updateScore() {
  const totals = countMaterial();
  const yourDiff = totals[playerColor] - totals[computerColor];
  const computerDiff = -yourDiff;

  youScoreEl.textContent = formatScore(yourDiff);
  computerScoreEl.textContent = formatScore(computerDiff);

  youScoreEl.classList.toggle('positive', yourDiff > 0);
  youScoreEl.classList.toggle('negative', yourDiff < 0);
  computerScoreEl.classList.toggle('positive', computerDiff > 0);
  computerScoreEl.classList.toggle('negative', computerDiff < 0);
}

function evaluateBoardFor(color) {
  // Simple evaluation: material plus a tiny center control bonus.
  const board = game.board();
  let score = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece) continue;

      let value = PIECE_VALUES[piece.type];
      const squareName = `${String.fromCharCode(97 + c)}${8 - r}`;

      if (CENTER_SQUARES.has(squareName)) {
        value += 0.2;
      }

      score += piece.color === color ? value : -value;
    }
  }

  return score;
}

function toMoveObject(move) {
  return {
    from: move.from,
    to: move.to,
    promotion: move.promotion
  };
}

function minimax(depth, alpha, beta, maximizingPlayer, aiColor) {
  if (depth === 0 || game.game_over()) {
    return evaluateBoardFor(aiColor);
  }

  const moves = game.moves({ verbose: true });
  if (maximizingPlayer) {
    let maxEval = -Infinity;
    for (const move of moves) {
      game.move(toMoveObject(move));
      const evaluation = minimax(depth - 1, alpha, beta, false, aiColor);
      game.undo();
      maxEval = Math.max(maxEval, evaluation);
      alpha = Math.max(alpha, evaluation);
      if (beta <= alpha) break;
    }
    return maxEval;
  }

  let minEval = Infinity;
  for (const move of moves) {
    game.move(toMoveObject(move));
    const evaluation = minimax(depth - 1, alpha, beta, true, aiColor);
    game.undo();
    minEval = Math.min(minEval, evaluation);
    beta = Math.min(beta, evaluation);
    if (beta <= alpha) break;
  }
  return minEval;
}

function getBestComputerMove() {
  const legalMoves = game.moves({ verbose: true });
  let pieceCount = 0;
  for (const row of game.board()) {
    for (const piece of row) {
      if (piece) pieceCount += 1;
    }
  }
  const depth = pieceCount <= 14 ? 3 : 2;

  let bestMove = null;
  let bestValue = -Infinity;

  for (const move of legalMoves) {
    const candidate = toMoveObject(move);
    if (move.piece === 'p' && (move.to[1] === '8' || move.to[1] === '1')) {
      candidate.promotion = 'q';
    }

    game.move(candidate);
    const value = minimax(depth - 1, -Infinity, Infinity, false, computerColor);
    game.undo();

    if (value > bestValue) {
      bestValue = value;
      bestMove = candidate;
    }
  }

  return bestMove;
}

function forcedSicilianResponse() {
  // Mandatory line: if Elizabeth is Black and White opened 1.e4, answer 1...c5.
  if (computerColor !== 'b') return false;

  const history = game.history({ verbose: true });
  if (history.length !== 1) return false;

  const firstMove = history[0];
  const isE4 = firstMove.from === 'e2' && firstMove.to === 'e4';
  if (!isE4) return false;

  const forcedMove = game.move({ from: 'c7', to: 'c5' });
  if (!forcedMove) return false;

  lastMoveSquares = [forcedMove.from, forcedMove.to];
  return true;
}

function maybeSpeak() {
  const shouldSpeak = Math.random() < 0.45;
  if (!shouldSpeak) {
    elizabethLineEl.textContent = '...';
    return;
  }

  const randomIndex = Math.floor(Math.random() * ELIZABETH_LINES.length);
  elizabethLineEl.textContent = ELIZABETH_LINES[randomIndex];
}

function computerMove() {
  if (!game || game.game_over() || game.turn() !== computerColor) {
    waitingForComputer = false;
    setStatus(false);
    return;
  }

  let moved = false;

  if (forcedSicilianResponse()) {
    moved = true;
  } else {
    const bestMove = getBestComputerMove();
    if (bestMove) {
      const result = game.move(bestMove);
      if (result) {
        lastMoveSquares = [result.from, result.to];
        moved = true;
      }
    }
  }

  waitingForComputer = false;

  if (moved) {
    maybeSpeak();
    renderBoard();
    updateCapturedPieces();
    updateScore();
    setStatus(false);
    handleGameOver();
  }
}

function getGameOverMessage() {
  if (game.in_checkmate()) {
    return game.turn() === playerColor
      ? 'Checkmate. Elizabeth Harmon wins.'
      : 'Checkmate. You win!';
  }

  if (game.in_stalemate()) return 'Stalemate.';
  if (game.insufficient_material()) return 'Draw by insufficient material.';
  if (game.in_threefold_repetition()) return 'Draw by threefold repetition.';
  if (game.in_draw()) return 'Draw.';
  return 'Game over.';
}

function handleGameOver() {
  if (!game.game_over()) return;

  setStatus(false);
  endMessageEl.textContent = getGameOverMessage();
  endModal.classList.remove('hidden');
}

function resetGameState() {
  game = new ChessEngine();
  selectedSquare = null;
  legalMovesForSelection = [];
  legalCaptureSquares = [];
  lastMoveSquares = [];
  waitingForComputer = false;
  pendingPromotion = null;
  promotionModal.classList.add('hidden');
  endModal.classList.add('hidden');
  elizabethLineEl.textContent = '...';

  playerColorTagEl.textContent = playerColor === 'w' ? 'You play: White pieces' : 'You play: Black pieces';

  renderBoard();
  updateCapturedPieces();
  updateScore();
  setStatus(false);

  if (playerColor === 'b') {
    waitingForComputer = true;
    setStatus(true);
    window.setTimeout(() => computerMove(), 300);
  }
}

startForm.addEventListener('submit', (event) => {
  event.preventDefault();

  ChessEngine = typeof Chess !== 'undefined' ? Chess : window.Chess;
  if (!ChessEngine) {
    window.alert('Unable to load local chess engine (chess.min.js). Hard refresh the page and try again.');
    return;
  }

  const side = new FormData(startForm).get('side');
  playerColor = side === 'b' ? 'b' : 'w';
  computerColor = playerColor === 'w' ? 'b' : 'w';

  startScreen.classList.add('hidden');
  gameScreen.classList.remove('hidden');

  resetGameState();
});

promotionButtons.forEach((button) => {
  button.addEventListener('click', () => {
    if (!pendingPromotion) return;

    const move = {
      from: pendingPromotion.from,
      to: pendingPromotion.to,
      promotion: button.dataset.piece
    };

    promotionModal.classList.add('hidden');
    pendingPromotion = null;
    makeMove(move);
  });
});

newGameBtn.addEventListener('click', () => {
  endModal.classList.add('hidden');
  gameScreen.classList.add('hidden');
  startScreen.classList.remove('hidden');
});
