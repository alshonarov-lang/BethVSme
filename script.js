/* global Chess */

const SPRITE_CONFIG = {
    src: "img/chess_sprite.png",
    columns: 6,
    rows: 5,
    // Configure which sprite row (0..4, top-to-bottom) is used for each side.
    rowByColor: { w: 0, b: 4 },
    // In each row: rook, knight, bishop, queen, king, pawn.
    colByPiece: { r: 0, n: 1, b: 2, q: 3, k: 4, p: 5 },
};

const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const ELIZABETH_LINES = [
    "Interesting.",
    "Your king feels exposed.",
    "I expected that.",
    "Let's go.",
    "Careful.",
];
const ELIZABETH_SICILIAN_LINES = ["Sicilian it is.", "c5."];
const MAX_SPEECH_ENTRIES = 3;
const MOVE_ANIMATION_MS = 220;

const ENGINE_WORKER_URL = "engine/stockfish-nnue-16-single.js";
const ENGINE_INIT_TIMEOUT_MS = 12000;
const ENGINE_READY_TIMEOUT_MS = 12000;
const ENGINE_MOVE_TIMEOUT_BUFFER_MS = 4000;
const INFO_LINKS_PATH = "links.json";
const DEFAULT_ELIZABETH_INFO_LINK =
    "https://www.netflix.com/kg-ru/title/80234304?utm_source=chatgpt.com";

const DIFFICULTY_PRESETS = {
    easy: { label: "Easy", moveTimeMs: 160 },
    medium: { label: "Medium", moveTimeMs: 420 },
    hard: { label: "Hard", moveTimeMs: 1100 },
};

// Optional opening book after forced 1...c5.
const SICILIAN_BOOK_RULES = [
    {
        history: ["e2e4", "c7c5", "g1f3"],
        move: "d7d6",
    },
    {
        history: ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4"],
        move: "c5d4",
    },
    {
        history: ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4"],
        move: "g8f6",
    },
    {
        history: [
            "e2e4",
            "c7c5",
            "g1f3",
            "d7d6",
            "d2d4",
            "c5d4",
            "f3d4",
            "g8f6",
            "b1c3",
        ],
        move: "a7a6",
    },
];

const startScreen = document.querySelector("#startScreen");
const gameScreen = document.querySelector("#gameScreen");
const startForm = document.querySelector("#startForm");

const boardEl = document.querySelector("#board");
const statusTextEl = document.querySelector("#statusText");
const turnIndicatorEl = document.querySelector("#turnIndicator");
const playerColorTagEl = document.querySelector("#playerColorTag");
const speechListEl = document.querySelector("#elizabethSpeechList");

const youScoreEl = document.querySelector("#youScore");
const computerScoreEl = document.querySelector("#computerScore");
const youCapturedEl = document.querySelector("#youCaptured");
const computerCapturedEl = document.querySelector("#computerCaptured");

const youAvatarFrameEl = document.querySelector("#youAvatarFrame");
const elizabethAvatarFrameEl = document.querySelector("#elizabethAvatarFrame");

const promotionModal = document.querySelector("#promotionModal");
const promotionButtons = Array.from(
    document.querySelectorAll(".promotion-btn")
);

const endModal = document.querySelector("#endModal");
const endMessageEl = document.querySelector("#endMessage");
const newGameBtn = document.querySelector("#newGameBtn");
const elizabethInfoBtn = document.querySelector("#elizabethInfoBtn");

let game = null;
let playerColor = "w";
let computerColor = "b";
let selectedDifficulty = "medium";

let selectedSquare = null;
let legalMovesForSelection = [];
let legalCaptureSquares = [];
let lastMoveSquares = [];

let waitingForComputer = false;
let pendingPromotion = null;
let ChessEngine = null;
let speechHistory = [];

let engineWorker = null;
let engineReady = false;
let engineReadyPromise = null;
let engineWaiters = [];
let pendingBestMove = null;
let aiRequestToken = 0;

function setElizabethInfoLink(url, label = "Info") {
    if (!elizabethInfoBtn) return;

    const safeUrl =
        typeof url === "string" && url.trim()
            ? url.trim()
            : DEFAULT_ELIZABETH_INFO_LINK;
    const safeLabel =
        typeof label === "string" && label.trim() ? label.trim() : "Info";

    elizabethInfoBtn.href = safeUrl;
    elizabethInfoBtn.textContent = safeLabel;
}

async function loadInfoLinksFromJson() {
    setElizabethInfoLink(DEFAULT_ELIZABETH_INFO_LINK, "Info");

    try {
        const response = await fetch(INFO_LINKS_PATH, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();
        const url = data?.elizabeth?.info_url;
        const label = data?.elizabeth?.info_label;

        setElizabethInfoLink(url, label);
    } catch (error) {
        console.warn("Unable to load links.json, using default link:", error);
    }
}

function applySpriteConfig() {
    const root = document.documentElement;
    root.style.setProperty("--sprite-image", `url("${SPRITE_CONFIG.src}")`);
    root.style.setProperty("--sprite-columns", String(SPRITE_CONFIG.columns));
    root.style.setProperty("--sprite-rows", String(SPRITE_CONFIG.rows));
}

function createPieceSprite(pieceType, pieceColor, extraClass = "") {
    const col = SPRITE_CONFIG.colByPiece[pieceType];
    const row = SPRITE_CONFIG.rowByColor[pieceColor];
    if (typeof col !== "number" || typeof row !== "number") return null;

    const posX =
        SPRITE_CONFIG.columns > 1
            ? (col / (SPRITE_CONFIG.columns - 1)) * 100
            : 0;
    const posY =
        SPRITE_CONFIG.rows > 1 ? (row / (SPRITE_CONFIG.rows - 1)) * 100 : 0;

    const sprite = document.createElement("span");
    sprite.className = extraClass
        ? `piece-sprite ${extraClass}`
        : "piece-sprite";
    sprite.style.setProperty("--sprite-pos-x", `${posX}%`);
    sprite.style.setProperty("--sprite-pos-y", `${posY}%`);
    sprite.setAttribute("aria-hidden", "true");
    return sprite;
}

function createTypingDots() {
    const dots = document.createElement("span");
    dots.className = "typing-dots";
    dots.innerHTML = "<span></span><span></span><span></span>";
    return dots;
}

function formatTurn(turn) {
    return turn === "w" ? "White" : "Black";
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
            if (piece && piece.type === "k" && piece.color === color) {
                const file = String.fromCharCode(97 + col);
                const rank = 8 - row;
                return `${file}${rank}`;
            }
        }
    }
    return null;
}

function updateElizabethSpeech(text, mode = "say") {
    if (!speechListEl) return;

    const safeText = text && text.trim() ? text.trim() : "...";
    speechHistory.unshift({
        text: safeText,
        mode,
        key: `${Date.now()}-${Math.random()}`,
    });
    speechHistory = speechHistory.slice(0, MAX_SPEECH_ENTRIES);

    speechListEl.innerHTML = "";
    for (const entry of speechHistory) {
        const bubble = document.createElement("article");
        bubble.className =
            entry.mode === "think"
                ? "speech-bubble speech-bubble--typing"
                : "speech-bubble";

        if (entry.mode === "think") {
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
    youAvatarFrameEl.classList.toggle("is-active", isPlayerTurn);
    elizabethAvatarFrameEl.classList.toggle(
        "is-active",
        !isPlayerTurn && !game.game_over()
    );
}

function updateScores(materialDiff) {
    const computerDiff = -materialDiff;

    youScoreEl.textContent = formatScore(materialDiff);
    computerScoreEl.textContent = formatScore(computerDiff);

    youScoreEl.classList.toggle("positive", materialDiff > 0);
    youScoreEl.classList.toggle("negative", materialDiff < 0);
    computerScoreEl.classList.toggle("positive", computerDiff > 0);
    computerScoreEl.classList.toggle("negative", computerDiff < 0);
}

function renderCapturedGrid(container, pieces) {
    container.innerHTML = "";
    for (const piece of pieces) {
        const chip = document.createElement("span");
        chip.className = "captured-chip";

        const sprite = createPieceSprite(
            piece.type,
            piece.color,
            "piece-sprite-chip"
        );
        if (sprite) chip.append(sprite);

        container.append(chip);
    }
}

function updateCapturedPiecesUI(capturedByWhite, capturedByBlack) {
    const yourCaptured =
        playerColor === "w" ? capturedByWhite : capturedByBlack;
    const computerCaptured =
        playerColor === "w" ? capturedByBlack : capturedByWhite;

    renderCapturedGrid(youCapturedEl, yourCaptured);
    renderCapturedGrid(computerCapturedEl, computerCaptured);
}

function setStatus(isThinking = false) {
    let statusMessage;

    if (game.game_over()) {
        statusMessage = "Game finished";
    } else if (isThinking) {
        statusMessage = "E.H thinking...";
    } else if (game.turn() === playerColor) {
        statusMessage = "Your move";
    } else {
        statusMessage = "E.H thinking...";
    }

    updateTurnUI(game.turn(), statusMessage);
}

function getBoardSquaresInViewOrder() {
    const files =
        playerColor === "w"
            ? ["a", "b", "c", "d", "e", "f", "g", "h"]
            : ["h", "g", "f", "e", "d", "c", "b", "a"];

    const ranks =
        playerColor === "w"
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

function animateMovePiece(moveResult) {
    if (!moveResult) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const fromCell = boardEl.querySelector(
        `[data-square="${moveResult.from}"]`
    );
    const toCell = boardEl.querySelector(`[data-square="${moveResult.to}"]`);
    const movedSprite = toCell ? toCell.querySelector(".piece-sprite") : null;
    if (!fromCell || !toCell || !movedSprite) return;

    const fromRect = fromCell.getBoundingClientRect();
    const toRect = toCell.getBoundingClientRect();
    const deltaX = fromRect.left - toRect.left;
    const deltaY = fromRect.top - toRect.top;
    if (deltaX === 0 && deltaY === 0) return;

    movedSprite.style.transition = "none";
    movedSprite.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
    movedSprite.style.opacity = "0.98";

    requestAnimationFrame(() => {
        movedSprite.style.transition = `transform ${MOVE_ANIMATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${MOVE_ANIMATION_MS}ms ease`;
        movedSprite.style.transform = "translate(0, 0)";
        movedSprite.style.opacity = "1";
    });

    const cleanup = () => {
        movedSprite.style.transition = "";
        movedSprite.style.transform = "";
        movedSprite.style.opacity = "";
    };

    movedSprite.addEventListener("transitionend", cleanup, { once: true });
    window.setTimeout(cleanup, MOVE_ANIMATION_MS + 80);
}

function renderBoard() {
    boardEl.innerHTML = "";
    const squares = getBoardSquaresInViewOrder();
    const checkSquare = game.in_check() ? findKingSquare(game.turn()) : null;

    for (const square of squares) {
        const fileCode = square.charCodeAt(0) - 97;
        const rankNum = Number(square[1]);
        const isLight = (fileCode + rankNum) % 2 === 1;

        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = `square ${isLight ? "light" : "dark"}`;
        cell.dataset.square = square;
        cell.setAttribute("aria-label", `Square ${square}`);

        const piece = game.get(square);
        if (piece) {
            const pieceSprite = createPieceSprite(piece.type, piece.color);
            if (pieceSprite) cell.append(pieceSprite);
        }

        if (selectedSquare === square) cell.classList.add("selected");
        if (legalCaptureSquares.includes(square)) {
            cell.classList.add("legal-capture");
        } else if (legalMovesForSelection.includes(square)) {
            cell.classList.add("legal-move");
        }
        if (lastMoveSquares.includes(square)) cell.classList.add("last-move");
        if (checkSquare === square) cell.classList.add("in-check");

        cell.addEventListener("click", () => onSquareClick(square));
        boardEl.append(cell);
    }
}

function onSquareClick(square) {
    if (!game || waitingForComputer || pendingPromotion || game.game_over())
        return;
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

    if (!legalMovesForSelection.includes(square)) return;

    const movingPiece = game.get(selectedSquare);
    const isPromotionMove =
        movingPiece &&
        movingPiece.type === "p" &&
        ((movingPiece.color === "w" && square[1] === "8") ||
            (movingPiece.color === "b" && square[1] === "1"));

    if (isPromotionMove) {
        pendingPromotion = { from: selectedSquare, to: square };
        promotionModal.classList.remove("hidden");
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
    animateMovePiece(result);
    updateCapturedPieces();
    updateScore();
    setStatus(false);
    handleGameOver();

    if (!game.game_over() && game.turn() === computerColor) {
        waitingForComputer = true;
        setStatus(true);
        updateElizabethSpeech("...", "think");
        window.setTimeout(() => {
            computerMove().catch((error) => {
                console.error("Computer move failed:", error);
                waitingForComputer = false;
                setStatus(false);
            });
        }, 260);
    }

    return true;
}

function updateCapturedPieces() {
    const history = game.history({ verbose: true });
    const capturedByWhite = [];
    const capturedByBlack = [];

    for (const move of history) {
        if (!move.captured) continue;

        const capturedColor = move.color === "w" ? "b" : "w";
        const capturedPiece = { type: move.captured, color: capturedColor };

        if (move.color === "w") capturedByWhite.push(capturedPiece);
        if (move.color === "b") capturedByBlack.push(capturedPiece);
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

function cleanupEngineWorker() {
    if (pendingBestMove) {
        clearTimeout(pendingBestMove.timer);
        pendingBestMove.reject(new Error("Engine request canceled"));
        pendingBestMove = null;
    }

    for (const waiter of engineWaiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("Engine wait canceled"));
    }
    engineWaiters = [];

    if (engineWorker) {
        try {
            engineWorker.postMessage("stop");
        } catch (error) {
            console.warn("Unable to stop engine worker:", error);
        }

        engineWorker.terminate();
    }

    engineWorker = null;
    engineReady = false;
}

function waitForEngineLine(predicate, timeoutMs, label) {
    return new Promise((resolve, reject) => {
        if (!engineWorker) {
            reject(new Error("Engine worker is not available"));
            return;
        }

        const waiter = {
            predicate,
            resolve,
            reject,
            timer: null,
        };

        waiter.timer = window.setTimeout(() => {
            engineWaiters = engineWaiters.filter((item) => item !== waiter);
            reject(new Error(`Engine timeout while waiting for ${label}`));
        }, timeoutMs);

        engineWaiters.push(waiter);
    });
}

function handleEngineMessage(event) {
    const line = typeof event.data === "string" ? event.data.trim() : "";
    if (!line) return;

    if (pendingBestMove && line.startsWith("bestmove ")) {
        const parts = line.split(/\s+/);
        const uciMove = parts[1] || "(none)";

        clearTimeout(pendingBestMove.timer);
        pendingBestMove.resolve(uciMove);
        pendingBestMove = null;
    }

    const remaining = [];
    for (const waiter of engineWaiters) {
        if (waiter.predicate(line)) {
            clearTimeout(waiter.timer);
            waiter.resolve(line);
        } else {
            remaining.push(waiter);
        }
    }
    engineWaiters = remaining;
}

async function initEngine() {
    if (engineReady) return;
    if (engineReadyPromise) {
        await engineReadyPromise;
        return;
    }

    engineReadyPromise = (async () => {
        cleanupEngineWorker();

        if (typeof Worker === "undefined") {
            throw new Error("Web Worker is not supported in this browser");
        }

        engineWorker = new Worker(ENGINE_WORKER_URL);
        engineWorker.onmessage = handleEngineMessage;
        engineWorker.onerror = (event) => {
            console.error("Stockfish worker error:", event.message || event);
        };

        engineWorker.postMessage("uci");
        await waitForEngineLine(
            (line) => line === "uciok",
            ENGINE_INIT_TIMEOUT_MS,
            "uciok"
        );

        engineWorker.postMessage("isready");
        await waitForEngineLine(
            (line) => line === "readyok",
            ENGINE_READY_TIMEOUT_MS,
            "readyok"
        );

        engineWorker.postMessage("ucinewgame");
        engineWorker.postMessage("isready");
        await waitForEngineLine(
            (line) => line === "readyok",
            ENGINE_READY_TIMEOUT_MS,
            "readyok"
        );

        engineReady = true;
    })();

    try {
        await engineReadyPromise;
    } catch (error) {
        cleanupEngineWorker();
        throw error;
    } finally {
        if (!engineReady) {
            engineReadyPromise = null;
        }
    }
}

function terminateEngine() {
    aiRequestToken += 1;
    cleanupEngineWorker();
    engineReadyPromise = null;
}

function cancelPendingComputerCalculation() {
    aiRequestToken += 1;

    if (pendingBestMove) {
        clearTimeout(pendingBestMove.timer);
        pendingBestMove.reject(new Error("Search canceled"));
        pendingBestMove = null;
    }

    if (engineWorker) {
        try {
            engineWorker.postMessage("stop");
        } catch (error) {
            console.warn("Unable to send stop to engine:", error);
        }
    }
}

function getMoveTimeForDifficulty() {
    const preset =
        DIFFICULTY_PRESETS[selectedDifficulty] || DIFFICULTY_PRESETS.medium;
    return preset.moveTimeMs;
}

function requestBestMove(fen, timeMs = getMoveTimeForDifficulty()) {
    return initEngine().then(
        () =>
            new Promise((resolve, reject) => {
                if (!engineWorker) {
                    reject(new Error("Engine is not initialized"));
                    return;
                }

                if (pendingBestMove) {
                    clearTimeout(pendingBestMove.timer);
                    pendingBestMove.reject(
                        new Error("Previous engine request replaced")
                    );
                    pendingBestMove = null;
                    engineWorker.postMessage("stop");
                }

                engineWorker.postMessage(`position fen ${fen}`);
                engineWorker.postMessage(`go movetime ${timeMs}`);

                const timer = window.setTimeout(() => {
                    if (!pendingBestMove) return;

                    engineWorker.postMessage("stop");
                    pendingBestMove.reject(
                        new Error("Engine did not return bestmove in time")
                    );
                    pendingBestMove = null;
                }, timeMs + ENGINE_MOVE_TIMEOUT_BUFFER_MS);

                pendingBestMove = { resolve, reject, timer };
            })
    );
}

function notifyEngineNewGame() {
    if (!engineWorker || !engineReady) return;

    engineWorker.postMessage("stop");
    engineWorker.postMessage("ucinewgame");
}

function historyToUciList() {
    return game
        .history({ verbose: true })
        .map((move) => `${move.from}${move.to}${move.promotion || ""}`);
}

function applyUciMove(uciMove) {
    if (!uciMove || uciMove === "(none)" || uciMove.length < 4) return null;

    const from = uciMove.slice(0, 2);
    const to = uciMove.slice(2, 4);
    let promotion = uciMove.length >= 5 ? uciMove[4].toLowerCase() : undefined;

    const movingPiece = game.get(from);
    if (
        !promotion &&
        movingPiece &&
        movingPiece.type === "p" &&
        (to[1] === "8" || to[1] === "1")
    ) {
        promotion = "q";
    }

    const movePayload = { from, to };
    if (promotion) movePayload.promotion = promotion;

    const result = game.move(movePayload);
    if (!result) return null;

    lastMoveSquares = [result.from, result.to];
    return result;
}

function pickFallbackComputerMove() {
    const legalMoves = game.moves({ verbose: true });
    if (!legalMoves.length) return null;

    const randomMove =
        legalMoves[Math.floor(Math.random() * legalMoves.length)];
    const movePayload = {
        from: randomMove.from,
        to: randomMove.to,
    };

    if (randomMove.promotion) {
        movePayload.promotion = randomMove.promotion;
    } else if (
        randomMove.piece === "p" &&
        (randomMove.to[1] === "8" || randomMove.to[1] === "1")
    ) {
        movePayload.promotion = "q";
    }

    const result = game.move(movePayload);
    if (!result) return null;

    lastMoveSquares = [result.from, result.to];
    return result;
}

function forcedSicilianResponse() {
    if (computerColor !== "b") return null;

    const history = game.history({ verbose: true });
    if (history.length !== 1) return null;

    const firstMove = history[0];
    const isE4 = firstMove.from === "e2" && firstMove.to === "e4";
    if (!isE4) return null;

    const forcedMove = game.move({ from: "c7", to: "c5" });
    if (!forcedMove) return null;

    lastMoveSquares = [forcedMove.from, forcedMove.to];
    const line =
        ELIZABETH_SICILIAN_LINES[
            Math.floor(Math.random() * ELIZABETH_SICILIAN_LINES.length)
        ];
    updateElizabethSpeech(line, "say");
    return forcedMove;
}

function sicilianBookResponse() {
    if (computerColor !== "b") return null;

    const history = historyToUciList();
    for (const rule of SICILIAN_BOOK_RULES) {
        if (history.length !== rule.history.length) continue;

        const matches = rule.history.every(
            (move, index) => move === history[index]
        );
        if (!matches) continue;

        return applyUciMove(rule.move);
    }

    return null;
}

function maybeSpeak() {
    if (Math.random() >= 0.45) return null;
    const randomIndex = Math.floor(Math.random() * ELIZABETH_LINES.length);
    return ELIZABETH_LINES[randomIndex];
}

async function computerMove() {
    if (!game || game.game_over() || game.turn() !== computerColor) {
        waitingForComputer = false;
        setStatus(false);
        return;
    }

    const requestToken = ++aiRequestToken;
    let moved = false;
    let alreadySpoke = false;
    let moveResult = null;

    try {
        const forcedMove = forcedSicilianResponse();
        if (forcedMove) {
            moveResult = forcedMove;
            moved = true;
            alreadySpoke = true;
        } else {
            const bookMove = sicilianBookResponse();
            if (bookMove) {
                moveResult = bookMove;
                moved = true;
            } else {
                const fen = game.fen();
                const bestMoveUci = await requestBestMove(
                    fen,
                    getMoveTimeForDifficulty()
                );

                if (requestToken !== aiRequestToken) return;

                moveResult = applyUciMove(bestMoveUci);
                if (!moveResult) {
                    moveResult = pickFallbackComputerMove();
                }

                moved = Boolean(moveResult);
            }
        }
    } catch (error) {
        console.error("Stockfish request failed, falling back:", error);
        moveResult = pickFallbackComputerMove();
        moved = Boolean(moveResult);
    }

    if (requestToken !== aiRequestToken) return;

    waitingForComputer = false;

    if (moved) {
        if (!alreadySpoke) {
            const phrase = maybeSpeak();
            updateElizabethSpeech(phrase || "Your move.", "say");
        }

        renderBoard();
        animateMovePiece(moveResult);
        updateCapturedPieces();
        updateScore();
        setStatus(false);
        handleGameOver();
    } else {
        setStatus(false);
    }
}

function getGameOverMessage() {
    if (game.in_checkmate()) {
        return game.turn() === playerColor
            ? "Checkmate. Elizabeth Harmon wins."
            : "Checkmate. You win!";
    }

    if (game.in_stalemate()) return "Stalemate.";
    if (game.insufficient_material()) return "Draw by insufficient material.";
    if (game.in_threefold_repetition()) return "Draw by threefold repetition.";
    if (game.in_draw()) return "Draw.";
    return "Game over.";
}

function handleGameOver() {
    if (!game.game_over()) return;

    setStatus(false);
    endMessageEl.textContent = getGameOverMessage();
    endModal.classList.remove("hidden");
}

function resetGameState() {
    cancelPendingComputerCalculation();

    game = new ChessEngine();
    selectedSquare = null;
    legalMovesForSelection = [];
    legalCaptureSquares = [];
    lastMoveSquares = [];
    waitingForComputer = false;
    pendingPromotion = null;
    speechHistory = [];

    promotionModal.classList.add("hidden");
    endModal.classList.add("hidden");

    playerColorTagEl.textContent =
        playerColor === "w"
            ? `You play: White (${DIFFICULTY_PRESETS[selectedDifficulty].label})`
            : `You play: Black (${DIFFICULTY_PRESETS[selectedDifficulty].label})`;

    updateElizabethSpeech("Let's go.", "say");

    notifyEngineNewGame();
    renderBoard();
    updateCapturedPieces();
    updateScore();
    setStatus(false);

    if (playerColor === "b") {
        waitingForComputer = true;
        setStatus(true);
        updateElizabethSpeech("...", "think");
        window.setTimeout(() => {
            computerMove().catch((error) => {
                console.error("Opening move failed:", error);
                waitingForComputer = false;
                setStatus(false);
            });
        }, 300);
    }
}

startForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    ChessEngine = typeof Chess !== "undefined" ? Chess : window.Chess;
    if (!ChessEngine) {
        window.alert(
            "Unable to load local chess engine (chess.min.js). Hard refresh the page and try again."
        );
        return;
    }

    const submitButton = startForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    try {
        const formData = new FormData(startForm);
        const side = formData.get("side");
        const difficulty = formData.get("difficulty");

        playerColor = side === "b" ? "b" : "w";
        computerColor = playerColor === "w" ? "b" : "w";
        selectedDifficulty = Object.prototype.hasOwnProperty.call(
            DIFFICULTY_PRESETS,
            difficulty
        )
            ? difficulty
            : "medium";

        await initEngine();

        startScreen.classList.add("hidden");
        gameScreen.classList.remove("hidden");

        resetGameState();
    } catch (error) {
        console.error("Stockfish initialization failed:", error);
        window.alert(
            "Unable to load Stockfish worker. Open via local server: python -m http.server 8000"
        );
    } finally {
        if (submitButton) submitButton.disabled = false;
    }
});

promotionButtons.forEach((button) => {
    button.addEventListener("click", () => {
        if (!pendingPromotion) return;

        const move = {
            from: pendingPromotion.from,
            to: pendingPromotion.to,
            promotion: button.dataset.piece,
        };

        promotionModal.classList.add("hidden");
        pendingPromotion = null;
        makeMove(move);
    });
});

newGameBtn.addEventListener("click", () => {
    cancelPendingComputerCalculation();

    endModal.classList.add("hidden");
    gameScreen.classList.add("hidden");
    startScreen.classList.remove("hidden");
});

window.addEventListener("beforeunload", () => {
    terminateEngine();
});

applySpriteConfig();
loadInfoLinksFromJson();
