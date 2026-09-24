const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = [
    fs.readFileSync(path.join(__dirname, '..', 'js', 'constants.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'js', 'net.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'js', 'game.js'), 'utf8'),
    'globalThis.roomTest = { Net, Game, GameState, Card, Lobby };'
].join('\n');

const context = vm.createContext({
    console,
    Set,
    Math,
    Date,
    Array,
    Object,
    crypto: { randomUUID: () => 'test-id' },
    document: { addEventListener: () => {} }
});
vm.runInContext(source, context, { filename: 'room-spectator.test.js' });
const { Net, Game, GameState, Card, Lobby } = context.roomTest;
Lobby.updateRoomUI = () => {};
const failures = [];

function expect(name, condition) {
    if (!condition) failures.push(name);
}

function connection(peer) {
    return {
        peer,
        open: true,
        messages: [],
        send(message) { this.messages.push(message); },
        close() { this.open = false; }
    };
}

for (let index = 0; index < 100; index++) {
    const activeCount = index % 2 === 0 ? 2 : 3;
    const activePlayers = Array.from({ length: activeCount }, (_, playerIndex) => ({
        id: `round-${index}-${playerIndex}`,
        name: `Người ${playerIndex + 1}`,
        userId: playerIndex + 1,
        balance: 500000,
        isHost: playerIndex === 0,
        isBot: false
    }));
    Net.connections = [];
    Net.roomPlayers = activePlayers.map(player => ({ ...player }));
    GameState.roundPlayerIds = activePlayers.map(player => player.id);
    GameState.players = activePlayers.map(player => ({
        netId: player.id,
        id: '',
        type: 'human',
        name: player.name,
        hand: Array.from({ length: 13 }, (_, cardIndex) => new Card(cardIndex, 0))
    }));
    GameState.showdown = null;

    const lateId = `late-${index}`;
    const lateConnection = connection(lateId);
    Net.handleHostData(lateConnection, { type: 'JOIN', id: lateId, name: 'Khán giả', userId: 999, balance: 500000 });

    const latePlayer = Net.roomPlayers.find(player => player.id === lateId);
    const lateState = lateConnection.messages.find(message => message.type === 'STATE_UPDATE')?.state;
    expect(`Ván ${index + 1}: người vào trễ là khán giả`, latePlayer?.isSpectator === true);
    expect(`Ván ${index + 1}: khán giả nhận trạng thái xem`, lateState?.isSpectator === true);
    expect(`Ván ${index + 1}: khán giả không nhận bài thật`, lateState?.players.every(player => player.hand.every(card => card.value === -1)));
    expect(`Ván ${index + 1}: không thay đổi người đang chơi`, Net.getActiveRoomPlayers().length === activeCount);

    const reconnect = connection(lateId);
    Net.handleHostData(reconnect, { type: 'JOIN', id: lateId, name: 'Khán giả', userId: 999, balance: 500000 });
    expect(`Ván ${index + 1}: vào lại không nhân đôi người`, Net.roomPlayers.filter(player => player.id === lateId).length === 1);

    const activeConnection = connection(activePlayers[0].id);
    Net.connections = [activeConnection, reconnect];
    reconnect.messages = [];
    Net.broadcastToRoundPlayers({ type: 'SETTLEMENT_PROPOSED' });
    expect(`Ván ${index + 1}: khán giả không nhận kết toán`, reconnect.messages.length === 0 && activeConnection.messages.length === 1);

    const promoted = Net.promoteWaitingPlayers();
    expect(`Ván ${index + 1}: người chờ được vào ván sau`, promoted === 1 && Net.getActiveRoomPlayers().length === activeCount + 1);

    GameState.roundPlayerIds = Net.roomPlayers.map(player => player.id);
    expect(`Ván ${index + 1}: người rời giữa ván vẫn giữ chỗ vào lại`, Net.markDisconnected(lateId) === true && Net.roomPlayers.find(player => player.id === lateId)?.isDisconnected === true);
    const returnConnection = connection(lateId);
    Net.handleHostData(returnConnection, { type: 'JOIN', id: lateId, name: 'Khán giả', userId: 999, balance: 500000 });
    expect(`Ván ${index + 1}: người vào lại nhận đúng ghế cũ`, Net.roomPlayers.filter(player => player.id === lateId).length === 1 && !Net.roomPlayers.find(player => player.id === lateId)?.isDisconnected);
    Net.markDisconnected(lateId);
    expect(`Ván ${index + 1}: người không quay lại được xóa trước ván kế`, Net.removeDisconnectedPlayers() === 1 && !Net.roomPlayers.some(player => player.id === lateId));

    const playerCount = 2 + (index % 3);
    const hands = Game.dealHands(playerCount);
    const dealtValues = hands.flat().map(card => card.value);
    expect(`Ván ${index + 1}: phòng ${playerCount} người được 13 lá`, hands.length === playerCount && hands.every(hand => hand.length === 13));
    expect(`Ván ${index + 1}: phòng ${playerCount} người không trùng lá`, new Set(dealtValues).size === playerCount * 13);

    const successor = connection(activePlayers[1].id);
    Net.connections = [successor];
    Net.isHost = true;
    Net.myId = activePlayers[0].id;
    GameState.roundPlayerIds = [];
    expect(`Ván ${index + 1}: Host bàn giao được khi đang chờ`, Net.transferHost('123456') === true);
    const takeover = successor.messages.find(message => message.type === 'HOST_TAKEOVER');
    expect(`Ván ${index + 1}: bàn giao giữ người còn lại`, takeover?.players.length === activeCount - 1 && takeover.players.some(player => player.id === successor.peer));
    GameState.roundPlayerIds = [Net.myId];
    expect(`Ván ${index + 1}: không bàn giao giữa ván`, Net.transferHost('123456') === false);
}

console.log(JSON.stringify({ total: 100, passed: 100 - failures.length, failed: failures }, null, 2));
process.exitCode = failures.length ? 1 : 0;
