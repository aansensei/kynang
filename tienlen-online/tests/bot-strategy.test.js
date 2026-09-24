const fs = require('fs');
const path = require('path');
const vm = require('vm');

let seed = 173;
const deterministicMath = Object.create(Math);
deterministicMath.random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};

const context = { console, Date, Math: deterministicMath };
vm.createContext(context);
const source = ['constants.js', 'logic.js', 'ai.js']
    .map(file => fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8'))
    .join('\n');
vm.runInContext(`${source}
globalThis.botTest = {
    card: value => new Card(Math.floor(value / 4), value % 4),
    setup: (handValues, nextValues, otherValues, tableValues, profile, botIndex = 0) => {
        const bot = { id: 'bot', hand: handValues.map(value => new Card(Math.floor(value / 4), value % 4)), style: profile.style, emotion: profile.emotion };
        const next = { id: 'next', hand: nextValues.map(value => new Card(Math.floor(value / 4), value % 4)), style: 'NORMAL', emotion: EMOTIONS.CALM };
        const other = { id: 'other', hand: otherValues.map(value => new Card(Math.floor(value / 4), value % 4)), style: 'NORMAL', emotion: EMOTIONS.CALM };
        const players = [bot, next, other];
        while (players.indexOf(bot) !== botIndex) players.unshift(players.pop());
        GameState.players = players;
        GameState.currentPlayerIndex = players.indexOf(bot);
        GameState.lastPlayerId = null;
        GameState.lastPlayedCards = tableValues.map(value => new Card(Math.floor(value / 4), value % 4));
        GameState.playedCardsHistory = new Set(tableValues);
        GameState.openingMovePending = false;
        return { bot, move: AI.mctsBotLogic(bot, GameState.lastPlayedCards) };
    },
    legalMoves: (hand, tableCards) => Logic.getLegalMoves(hand, tableCards)
};`, context);

const { setup, legalMoves } = context.botTest;
const profiles = [
    { style: 'AGGRESSIVE', emotion: 'angry' },
    { style: 'DEFENSIVE', emotion: 'calm' },
    { style: 'KILLER', emotion: 'greedy' },
    { style: 'SAFE', emotion: 'scared' },
    { style: 'NORMAL', emotion: 'confident' }
];
const results = [];
const assert = (name, condition, detail) => results.push({ name, pass: Boolean(condition), detail });
const ranks = move => move ? move.map(card => card.rank).join(' ') : 'PASS';

profiles.forEach((profile, index) => {
    const { move } = setup([0, 4, 16, 25, 51], [8, 12, 20, 28, 36], [9, 13, 21, 29, 37], [], profile);
    assert(`Giữ heo khi tự mở, hồ sơ ${index + 1}`, move && !move.some(card => card.rank === '2'), ranks(move));
});

const blockers = [
    { name: 'Chặn người kế tiếp bằng đôi', hand: [0, 1, 16, 25, 51], expect: move => move && move.length > 1 },
    { name: 'Chặn người kế tiếp bằng sám', hand: [0, 1, 2, 16, 25, 51], expect: move => move && move.length > 1 },
    { name: 'Chặn người kế tiếp bằng heo khi chỉ có lá lẻ', hand: [0, 4, 16, 25, 51], expect: move => move && move.some(card => card.rank === '2') },
    { name: 'Không mở heo khi người kế tiếp còn nhiều lá', hand: [0, 4, 16, 25, 51], expect: move => move && !move.some(card => card.rank === '2') },
    { name: 'Đánh hết bài khi có bộ hợp lệ', hand: [0, 1], expect: move => move && move.length === 2 }
];

blockers.forEach((test, index) => {
    const nextHand = index < 3 ? [8] : [8, 12, 20, 28, 36];
    const { move } = setup(test.hand, nextHand, [9, 13, 21, 29, 37], [], profiles[index % profiles.length]);
    assert(test.name, test.expect(move), ranks(move));
});

for (let index = 0; index < 10; index++) {
    const profile = profiles[index % profiles.length];
    const hand = [index % 8, 4 + (index % 4), 12 + (index % 4), 20 + (index % 4), 28 + (index % 4), 51];
    const table = [Math.max(0, index + 1)];
    const { bot, move } = setup(hand, [8, 16, 24, 32], [9, 17, 25, 33], table, profile);
    const legal = legalMoves(bot.hand, table);
    assert(`Nước đáp hợp lệ ${index + 1}`, move === null || legal.some(option => option.length === move.length && option.every(card => move.some(choice => choice.value === card.value))), ranks(move));
}

for (let index = 0; index < 10; index++) {
    const rank = index % 9;
    const hand = [rank * 4, rank * 4 + 1, 40 + (index % 4), 24 + (index % 4), 51];
    const { move } = setup(hand, [8], [9, 13, 21, 29, 37], [], profiles[index % profiles.length], index % 3);
    assert(`Khóa người kế tiếp ở vị trí ${index + 1}`, move && move.length > 1, ranks(move));
}

for (let index = 0; index < 10; index++) {
    const hand = [index % 4, 8 + (index % 4), 20 + (index % 4), 36 + (index % 4), 51];
    const { move } = setup(hand, [20], [9, 13, 21, 29, 37], [], profiles[index % profiles.length], index % 3);
    assert(`Chọn lá cao nhất để chặn ${index + 1}`, move && move[0].value === 51, ranks(move));
}

for (let index = 0; index < 5; index++) {
    const hand = [index % 4, 4 + (index % 4), 12 + (index % 4), 20 + (index % 4), 28 + (index % 4), 51];
    const { move } = setup(hand, [8, 16, 24, 32, 40], [9, 17, 25, 33, 41], [], profiles[index]);
    assert(`Giữ heo khi chưa bị đe dọa ${index + 1}`, move && !move.some(card => card.rank === '2'), ranks(move));
}

for (let index = 0; index < 5; index++) {
    const table = [8 + index];
    const hand = [12 + index, 16 + index, 20 + index, 24 + index, 51];
    const { bot, move } = setup(hand, [4, 5, 6, 7], [9, 17, 25, 33], table, profiles[index]);
    const legal = legalMoves(bot.hand, table);
    assert(`Không đánh bài không hợp lệ ${index + 1}`, move === null || legal.some(option => option.length === move.length && option.every(card => move.some(choice => choice.value === card.value))), ranks(move));
}

const failed = results.filter(result => !result.pass);
console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
