const fs = require('fs');
const path = require('path');
const vm = require('vm');

let seed = 917;
function random() {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
}

const context = vm.createContext({
    console,
    Set,
    Math: Object.assign(Object.create(Math), { random }),
    Date,
    setTimeout: () => 0,
    clearTimeout: () => {}
});

for (const file of ['constants.js', 'logic.js', 'ai.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8'), context, { filename: file });
}

const setup = vm.runInContext(`(() => {
    function shuffle(cards) {
        for (let index = cards.length - 1; index > 0; index--) {
            const swapIndex = Math.floor(Math.random() * (index + 1));
            [cards[index], cards[swapIndex]] = [cards[swapIndex], cards[index]];
        }
        return cards;
    }

    function sameMove(left, right) {
        return left.length === right.length && left.every(card => right.some(other => other.value === card.value));
    }

    function nextActive(players, index) {
        for (let offset = 1; offset <= players.length; offset++) {
            const candidate = players[(index + offset) % players.length];
            if (candidate.hand.length) return candidate;
        }
        return null;
    }

    return { shuffle, sameMove, nextActive };
})()`, context);
const gameObjects = vm.runInContext('({ Card, GameState, BOT_PROFILES, AI, Logic })', context);

function runGame(gameNumber) {
    const { Card, GameState, BOT_PROFILES, AI, Logic } = gameObjects;
    const deck = [];
    for (let rankIdx = 0; rankIdx < 13; rankIdx++) {
        for (let suitIdx = 0; suitIdx < 4; suitIdx++) deck.push(new Card(rankIdx, suitIdx));
    }
    setup.shuffle(deck);

    const players = BOT_PROFILES.slice(0, 4).map((profile, index) => ({
        id: `bot-${gameNumber}-${index}`,
        name: `Bot ${index + 1}`,
        type: 'bot',
        emotion: profile.emotion,
        playStyle: profile.style,
        hand: deck.slice(index * 13, (index + 1) * 13).sort((left, right) => left.value - right.value),
        skipped: false
    }));
    const openingOwner = players.findIndex(player => player.hand.some(card => card.value === 0));
    Object.assign(GameState, {
        players,
        currentPlayerIndex: openingOwner,
        lastPlayedCards: [],
        lastPlayerId: null,
        isFirstGameEver: true,
        openingCardValue: 0,
        openingMovePending: true,
        playedCardsHistory: new Set(),
        passHistory: {}
    });

    let invalidMoves = 0;
    let openTwoOpportunities = 0;
    let openTwoMistakes = 0;
    let blockOpportunities = 0;
    let blockMistakes = 0;
    let winner = null;
    const turnCap = 600;
    AI.searchTimeLimitMs = 4;

    for (let turn = 0; turn < turnCap; turn++) {
        const player = players[GameState.currentPlayerIndex];
        if (!player.hand.length) {
            GameState.currentPlayerIndex = (GameState.currentPlayerIndex + 1) % players.length;
            continue;
        }
        if (player.skipped) {
            GameState.currentPlayerIndex = (GameState.currentPlayerIndex + 1) % players.length;
            continue;
        }
        if (GameState.lastPlayerId === player.id && GameState.lastPlayedCards.length) {
            GameState.lastPlayedCards = [];
            GameState.lastPlayerId = null;
            players.forEach(other => other.skipped = false);
        }

        const legalMoves = Logic.getLegalMoves(player.hand, GameState.lastPlayedCards);
        const nextPlayer = setup.nextActive(players, GameState.currentPlayerIndex);
        const emptyTable = GameState.lastPlayedCards.length === 0;
        const nonTwoExists = legalMoves.some(move => !move.some(card => card.rank === '2'));
        const multiCardExists = legalMoves.some(move => move.length > 1);
        if (emptyTable && player.hand.length > 4 && nextPlayer?.hand.length !== 1 && nonTwoExists) openTwoOpportunities++;
        if (emptyTable && nextPlayer?.hand.length === 1 && multiCardExists) blockOpportunities++;

        const move = AI.mctsBotLogic(player, GameState.lastPlayedCards);
        if (move) {
            if (!legalMoves.some(legalMove => setup.sameMove(legalMove, move))) {
                invalidMoves++;
                break;
            }
            if (emptyTable && player.hand.length > 4 && nextPlayer?.hand.length !== 1 && nonTwoExists && move.some(card => card.rank === '2')) openTwoMistakes++;
            if (emptyTable && nextPlayer?.hand.length === 1 && multiCardExists && move.length === 1) blockMistakes++;
            const playedValues = new Set(move.map(card => card.value));
            player.hand = player.hand.filter(card => !playedValues.has(card.value));
            move.forEach(card => GameState.playedCardsHistory.add(card.value));
            GameState.lastPlayedCards = move;
            GameState.lastPlayerId = player.id;
            GameState.openingMovePending = false;
            if (!player.hand.length) {
                winner = player;
                break;
            }
        } else if (emptyTable) {
            invalidMoves++;
            break;
        } else {
            player.skipped = true;
        }
        GameState.currentPlayerIndex = (GameState.currentPlayerIndex + 1) % players.length;
    }

    return { winner, invalidMoves, openTwoOpportunities, openTwoMistakes, blockOpportunities, blockMistakes };
}

const results = Array.from({ length: 100 }, (_, index) => runGame(index + 1));
const summary = results.reduce((total, result) => ({
    completed: total.completed + (result.winner ? 1 : 0),
    invalidMoves: total.invalidMoves + result.invalidMoves,
    openTwoOpportunities: total.openTwoOpportunities + result.openTwoOpportunities,
    openTwoMistakes: total.openTwoMistakes + result.openTwoMistakes,
    blockOpportunities: total.blockOpportunities + result.blockOpportunities,
    blockMistakes: total.blockMistakes + result.blockMistakes
}), { completed: 0, invalidMoves: 0, openTwoOpportunities: 0, openTwoMistakes: 0, blockOpportunities: 0, blockMistakes: 0 });

console.log(JSON.stringify(summary, null, 2));
if (summary.completed !== 100 || summary.invalidMoves || summary.openTwoMistakes || summary.blockMistakes) process.exitCode = 1;
