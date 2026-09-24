/* ================= CONSTANTS & STATE ================= */
const SUITS = ['♠', '♣', '♦', '♥'];
const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const BOT_NAMES = ['Hùng', 'Lan', 'Minh', 'Tuấn', 'Huệ', 'Trang', 'Sơn', 'Linh', 'Dũng', 'Thảo', 'Vy', 'Khoa', 'Tâm', 'Phúc', 'Kiên', 'Huy', 'Nga', 'Quỳnh', 'Vinh', 'Ly'];

// AI Constants
const EMOTIONS = {
    CALM: "calm",
    GREEDY: "greedy",
    ANGRY: "angry",
    SCARED: "scared",
    CONFIDENT: "confident",
    HAPPY: "happy"
};

const EMOTION_ICONS = {
    calm: "😐",
    greedy: "🤑",
    angry: "😡",
    scared: "😨",
    confident: "😎",
    happy: "🤣"
};

const PLAY_STYLES = [
    "AGGRESSIVE",
    "DEFENSIVE",
    "KILLER",
    "SAFE",
    "NORMAL"
];

const BOT_PROFILES = [
    { emotion: EMOTIONS.ANGRY, style: "AGGRESSIVE", label: "Nóng Máu" },
    { emotion: EMOTIONS.CALM, style: "DEFENSIVE", label: "Phòng Thủ" },
    { emotion: EMOTIONS.GREEDY, style: "KILLER", label: "Săn Heo" },
    { emotion: EMOTIONS.SCARED, style: "SAFE", label: "Cẩn Trọng" },
    { emotion: EMOTIONS.CONFIDENT, style: "NORMAL", label: "Tự Tin" }
];

const GameState = {
    players: [],
    roundPlayerIds: [],
    isSpectator: false,
    currentPlayerIndex: 0,
    lastPlayedCards: [],
    lastPlayerId: null,
    turnTimer: null,
    isGameActive: false,
    isFirstGameEver: true,
    openingCardValue: 0,
    openingMovePending: false,
    lastMoveEffect: null,
    lastMoveEffectId: 0,
    preMoveCardValues: new Set(),
    lastWinnerIndex: -1,
    playedCardsHistory: new Set(),
    passHistory: {},
    currentHintIndex: 0,
    matchId: null,
    matchStake: 0,
    chopEvents: [],
    lastMoveWasChop: false,
    showdown: null,
    roundPayouts: [],
    nextGameTimer: null,
    nextGameAt: null,
    nextGameCountdownTimer: null
};

class Card {
    constructor(rankIdx, suitIdx) {
        this.rankIdx = rankIdx;
        this.suitIdx = suitIdx;
        this.rank = RANKS[rankIdx];
        this.suit = SUITS[suitIdx];
        this.value = (rankIdx * 4) + suitIdx;
        this.isRed = (suitIdx === 2 || suitIdx === 3);
    }
}
