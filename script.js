/* global Chess */

const SPRITE_CONFIG = {
  src: 'chess_sprite.png',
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
  'Your king feels exposed.',
  'I expected that.',
  "Let's go.",
  'Careful.'
];
const ELIZABETH_SICILIAN_LINES = ['Sicilian it is.', 'c5.'];
const MAX_SPEECH_ENTRIES = 3;

const startScreen = document.querySelector('#startScreen');
const gameScreen = document.querySelector('#gameScreen');
const startForm = document.querySelector('#startForm');

const boardEl = document.querySelector('#board');
const statusTextEl = document.querySelector('#statusText');
const turnIndicatorEl = document.querySelector('#turnIndicator');
const playerColorTagEl = document.querySelector('#playerColorTag');
const speechListEl = document.querySelector('#elizabethSpeechList');

const youScoreEl = document.querySelector('#youScore');
const computerScoreEl = document.querySelector('#computerScore');
const youCapturedEl = document.querySelector('#youCaptured');
const computerCapturedEl = document.querySelector('#computerCaptured');

const youAvatarFrameEl = document.querySelector('#youAvatarFrame');
const elizabethAvatarFrameEl = document.querySelector('#elizabethAvatarFrame');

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
let speechHistory = [];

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

function createTypingDots() {
  const dots = document.createElement('span');
  dots.className = 'typing-dots';
  dots.innerHTML = '<span></span><span></span><span></span>';
  return dots;
}

function formatTurn(turn) {
  return turn === 'w' ? 'White' : 'Black';
}

function formatScore(value) {
  if (value > 0) return `+${value}`;
  return String(value);
}

function findKingSquare(color) {
  const board = game.board();
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const piece = board[row][col];
      if (piece && piece.type === 'k' && piece.color === color) {
        const file = String.fromCharCode(97 + col);
        const rank = 8 - row;
        return `${file}${rank}`;
      }
    }
  }
  return null;
}

function updateElizabethSpeech(text, mode = 'say') {
  const safeText = text && text.trim() ? text.trim() : '...';
  speechHistory.unshift({ text: safeText, mode, key: `${Date.now()}-${Math.random()}` });
  speechHistory = speechHistory.slice(0, MAX_SPEECH_ENTRIES);

  speechListEl.innerHTML = '';
  for (const entry of speechHistory) {
    const bubble = document.createElement('article');
    bubble.className = entry.mode === 'think' ? 'speech-bubble speech-bubble--typing' : 'speech-bubble';

    if (entry.mode === 'think') {
      bubble.append(createTypingDots());
    } else {
      bubble.textContent = entry.text;
    }

    speechListEl.append(bubble);
  }
}

function updateTurnUI(turnColor, statusText) {
  turnIndicatorEl.textContent = `Turn: ${formatTurn(turnColor)}`;
  statusTextEl.textContent = `Status: ${statusText}`;

  const isPlayerTurn = turnColor === playerColor && !game.game_over();
  youAvatarFrameEl.classList.toggle('is-active', isPlayerTurn);
  elizabethAvatarFrameEl.classList.toggle('is-active', !isPlayerTurn && !game.game_over());
}

function updateScores(materialDiff) {
  const computerDiff = -materialDiff;

  youScoreEl.textContent = formatScore(materialDiff);
  computerScoreEl.textContent = formatScore(computerDiff);

  youScoreEl.classList.toggle('positive', materialDiff > 0);
  youScoreEl.classList.toggle('negative', materialDiff < 0);
  computerScoreEl.classList.toggle('positive', computerDiff > 0);
  computerScoreEl.classList.toggle('negative', computerDiff < 0);
}

function renderCapturedGrid(container, pieces) {
  container.innerHTML = '';
  for (const piece of pieces) {
    const chip = document.createElement('span');
    chip.className = 'captured-chip';

    const sprite = createPieceSprite(piece.type, piece.color, 'piece-sprite-chip');
    if (sprite) chip.append(sprite);

    container.append(chip);
  }
}

function updateCapturedPiecesUI(capturedByWhite, capturedByBlack) {
  const yourCaptured = playerColor === 'w' ? capturedByWhite : capturedByBlack;
  const computerCaptured = playerColor === 'w' ? capturedByBlack : capturedByWhite;

  renderCapturedGrid(youCapturedEl, yourCaptured);
  renderCapturedGrid(computerCapturedEl, computerCaptured);
}

function setStatus(isThinking = false) {
  let statusMessage;

  if (game.game_over()) {
    statusMessage = 'Game finished';
  } else if (isThinking) {
    statusMessage = 'Elizabeth thinking...';
  } else if (game.turn() === playerColor) {
    statusMessage = 'Your move';
  } else {
    statusMessage = 'Elizabeth thinking...';
  }

  updateTurnUI(game.turn(), statusMessage);
}

function getBoardSquaresInViewOrder() {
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

function isPlayersPiece(square) {
  const piece = game.get(square);
  return piece && piece.color === playerColor;
}

function clearSelection() {
  selectedSquare = null;
  legalMovesForSelection = [];
  legalCaptureSquares = [];
}

function renderBoard() {
  boardEl.innerHTML = '';
  const squares = getBoardSquaresInViewOrder();
  const checkSquare = game.in_check() ? findKingSquare(game.turn()) : null;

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
      if (pieceSprite) cell.append(pieceSprite);
    }

    if (selectedSquare === square) cell.classList.add('selected');
    if (legalCaptureSquares.includes(square)) {
      cell.classList.add('legal-capture');
    } else if (legalMovesForSelection.includes(square)) {
      cell.classList.add('legal-move');
    }
    if (lastMoveSquares.includes(square)) cell.classList.add('last-move');
    if (checkSquare === square) cell.classList.add('in-check');

    cell.addEventListener('click', () => onSquareClick(square));
    boardEl.append(cell);
  }
}

function onSquareClick(square) {
  if (!game || waitingForComputer || pendingPromotion || game.game_over()) return;
  if (game.turn() !== playerColor) return;

  if (!selectedSquare) {
    if (!isPlayersPiece(square)) return;

    const legalMoves = game.moves({ square, verbose: true });
    selectedSquare = square;
    legalMovesForSelection = legalMoves.map((move) => move.to);
    legalCaptureSquares = legalMoves.filter((move) => Boolean(move.captured)).map((move) => move.to);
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
    legalCaptureSquares = legalMoves.filter((move) => Boolean(move.captured)).map((move) => move.to);
    renderBoard();
    return;
  }

  if (!legalMovesForSelection.includes(square)) return;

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

  renderBoard();
  updateCapturedPieces();
  updateScore();
  setStatus(false);
  handleGameOver();

  if (!game.game_over() && game.turn() === computerColor) {
    waitingForComputer = true;
    setStatus(true);
    updateElizabethSpeech('...', 'think');
    window.setTimeout(() => computerMove(), 260);
  }

  return true;
}

function updateCapturedPieces() {
  const history = game.history({ verbose: true });
  const capturedByWhite = [];
  const capturedByBlack = [];

  for (const move of history) {
    if (!move.captured) continue;

    const capturedColor = move.color === 'w' ? 'b' : 'w';
    const capturedPiece = { type: move.captured, color: capturedColor };

    if (move.color === 'w') capturedByWhite.push(capturedPiece);
    if (move.color === 'b') capturedByBlack.push(capturedPiece);
  }

  updateCapturedPiecesUI(capturedByWhite, capturedByBlack);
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
  updateScores(yourDiff);
}

function evaluateBoardFor(color) {
  const board = game.board();
  let score = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece) continue;

      let value = PIECE_VALUES[piece.type];
      const squareName = `${String.fromCharCode(97 + c)}${8 - r}`;

      if (CENTER_SQUARES.has(squareName)) value += 0.2;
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
  if (depth === 0 || game.game_over()) return evaluateBoardFor(aiColor);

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
  if (computerColor !== 'b') return false;

  const history = game.history({ verbose: true });
  if (history.length !== 1) return false;

  const firstMove = history[0];
  const isE4 = firstMove.from === 'e2' && firstMove.to === 'e4';
  if (!isE4) return false;

  const forcedMove = game.move({ from: 'c7', to: 'c5' });
  if (!forcedMove) return false;

  lastMoveSquares = [forcedMove.from, forcedMove.to];
  const line = ELIZABETH_SICILIAN_LINES[Math.floor(Math.random() * ELIZABETH_SICILIAN_LINES.length)];
  updateElizabethSpeech(line, 'say');
  return true;
}

function maybeSpeak() {
  if (Math.random() >= 0.45) return null;
  const randomIndex = Math.floor(Math.random() * ELIZABETH_LINES.length);
  return ELIZABETH_LINES[randomIndex];
}

function computerMove() {
  if (!game || game.game_over() || game.turn() !== computerColor) {
    waitingForComputer = false;
    setStatus(false);
    return;
  }

  let moved = false;
  let alreadySpoke = false;

  if (forcedSicilianResponse()) {
    moved = true;
    alreadySpoke = true;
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
    if (!alreadySpoke) {
      const phrase = maybeSpeak();
      updateElizabethSpeech(phrase || '...', 'say');
    }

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
  speechHistory = [];

  promotionModal.classList.add('hidden');
  endModal.classList.add('hidden');

  playerColorTagEl.textContent = playerColor === 'w' ? 'You play: White' : 'You play: Black';
  updateElizabethSpeech("Let's go.", 'say');

  renderBoard();
  updateCapturedPieces();
  updateScore();
  setStatus(false);

  if (playerColor === 'b') {
    waitingForComputer = true;
    setStatus(true);
    updateElizabethSpeech('...', 'think');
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

applySpriteConfig();
