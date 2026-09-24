const Account = {
    token: localStorage.getItem('tlmn_auth_token') || '',
    user: null,
    currentChallenge: null,

    request: async function (path, options = {}) {
        const headers = { ...(options.headers || {}), 'Content-Type': 'application/json' };
        if (Account.token) headers.Authorization = `Bearer ${Account.token}`;
        const response = await fetch(`${TienLenConfig.presenceApiUrl}${path}`, { ...options, headers });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Không thể kết nối tài khoản.');
        return data;
    },

    setUser: function (user) {
        Account.user = user;
        localStorage.setItem('tlmn_player_name', user.username);
        const playerName = document.getElementById('player-name');
        playerName.value = user.username;
        playerName.readOnly = true;
        document.getElementById('account-name').innerText = user.username;
        Account.updateBalance(user.balance);
    },

    updateBalance: function (balance, publish = true) {
        if (!Account.user) return;
        Account.user.balance = balance;
        document.getElementById('account-balance').innerText = `${Number(balance).toLocaleString('vi-VN')} Xu`;
        document.getElementById('bank-balance-label').innerText = `Số dư: ${Number(balance).toLocaleString('vi-VN')} Xu`;
        document.getElementById('in-game-balance').innerText = `Xu: ${Number(balance).toLocaleString('vi-VN')}`;
        if (publish && typeof Net !== 'undefined') Net.publishBalance(balance);
    },

    showGameMenu: function () {
        document.getElementById('account-auth').style.display = 'none';
        document.getElementById('lobby-menu').style.display = 'block';
    },

    showAuth: function (message = '') {
        document.getElementById('lobby-menu').style.display = 'none';
        document.getElementById('lobby-join').style.display = 'none';
        document.getElementById('lobby-room').style.display = 'none';
        document.getElementById('account-auth').style.display = 'block';
        Account.showAuthStatus(message);
    },

    showAuthStatus: function (message) {
        document.getElementById('account-status').innerText = message;
    },

    switchMode: function (mode) {
        const register = mode === 'register';
        document.getElementById('account-title').innerText = register ? 'Tạo Tài Khoản' : 'Đăng Nhập';
        document.getElementById('account-submit').innerText = register ? 'Tạo tài khoản và nhận 500.000 Xu' : 'Đăng nhập';
        document.getElementById('account-mode').value = mode;
        document.getElementById('account-switch').innerText = register ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Tạo ngay';
        document.getElementById('account-password-note').style.display = register ? 'block' : 'none';
        Account.showAuthStatus('');
    },

    submit: async function () {
        const username = document.getElementById('account-username').value.trim();
        const password = document.getElementById('account-password').value;
        const mode = document.getElementById('account-mode').value;
        const button = document.getElementById('account-submit');
        button.disabled = true;
        Account.showAuthStatus(mode === 'register' ? 'Đang tạo tài khoản...' : 'Đang đăng nhập...');
        try {
            const data = await Account.request(mode === 'register' ? '/auth/register' : '/auth/login', {
                method: 'POST',
                body: JSON.stringify({ username, password })
            });
            Account.token = data.token;
            localStorage.setItem('tlmn_auth_token', data.token);
            Account.setUser(data.user);
            Presence.setName(data.user.username);
            Account.showGameMenu();
        } catch (error) {
            Account.showAuthStatus(error.message);
        } finally {
            button.disabled = false;
        }
    },

    requireLogin: function () {
        if (Account.user) return true;
        Account.showAuth('Vui lòng đăng nhập trước khi chơi.');
        return false;
    },

    refreshWallet: async function () {
        const data = await Account.request('/wallet');
        Account.setUser(data.user);
        const history = document.getElementById('wallet-history');
        history.innerHTML = data.entries.map(entry => {
            const amount = Number(entry.amount);
            const sign = amount > 0 ? '+' : '';
            const date = new Date(entry.createdAt).toLocaleString('vi-VN');
            return `<div class="wallet-entry"><span>${entry.reason}</span><strong class="${amount >= 0 ? 'wallet-in' : 'wallet-out'}">${sign}${amount.toLocaleString('vi-VN')} Xu</strong><small>${date}</small></div>`;
        }).join('') || '<div class="wallet-empty">Chưa có giao dịch.</div>';
    },

    showBank: async function () {
        document.getElementById('bank-modal').style.display = 'flex';
        document.getElementById('quiz-area').style.display = 'block';
        document.getElementById('quiz-question').innerText = 'Chọn độ khó để nhận câu hỏi.';
        document.getElementById('quiz-answer').value = '';
        document.getElementById('quiz-answer').style.display = 'none';
        document.getElementById('quiz-submit').style.display = 'none';
        Account.currentChallenge = null;
        try {
            await Account.refreshWallet();
        } catch (error) {
            Account.closeBank();
            Account.showAuth(error.message);
        }
    },

    closeBank: function () {
        document.getElementById('bank-modal').style.display = 'none';
    },

    getQuiz: async function (difficulty) {
        const question = document.getElementById('quiz-question');
        question.innerText = 'MoxumxueBank đang tạo câu hỏi...';
        try {
            const data = await Account.request('/quiz', { method: 'POST', body: JSON.stringify({ difficulty }) });
            Account.currentChallenge = data;
            question.innerText = `${data.question}  Thưởng: ${Number(data.reward).toLocaleString('vi-VN')} Xu`;
            document.getElementById('quiz-answer').style.display = 'block';
            document.getElementById('quiz-submit').style.display = 'inline-block';
            document.getElementById('quiz-answer').focus();
        } catch (error) {
            question.innerText = error.message;
        }
    },

    answerQuiz: async function () {
        if (!Account.currentChallenge) return;
        const answer = document.getElementById('quiz-answer').value.trim();
        try {
            const data = await Account.request('/quiz/answer', { method: 'POST', body: JSON.stringify({ id: Account.currentChallenge.id, answer }) });
            if (!data.ok) throw new Error(data.error);
            Account.updateBalance(data.balance);
            document.getElementById('quiz-question').innerText = `Đúng rồi. MoxumxueBank đã cộng ${Number(data.reward).toLocaleString('vi-VN')} Xu.`;
            document.getElementById('quiz-answer').style.display = 'none';
            document.getElementById('quiz-submit').style.display = 'none';
            Account.currentChallenge = null;
            await Account.refreshWallet();
        } catch (error) {
            document.getElementById('quiz-question').innerText = error.message;
        }
    },

    logout: async function () {
        try { await Account.request('/auth/logout', { method: 'POST' }); } catch (_) {}
        localStorage.removeItem('tlmn_auth_token');
        location.reload();
    },

    init: async function () {
        if (!Account.token) {
            Account.showAuth();
            return;
        }
        try {
            const data = await Account.request('/auth/me');
            Account.setUser(data.user);
            Account.showGameMenu();
            if (data.rescued) Account.showAuthStatus('MoxumxueBank đã cấp cứu 50.000 Xu.');
        } catch (_) {
            localStorage.removeItem('tlmn_auth_token');
            Account.token = '';
            Account.showAuth('Phiên đăng nhập đã hết.');
        }
    }
};

document.addEventListener('DOMContentLoaded', () => Account.init());

const WalletGame = {
    matchId: null,
    stake: 0,
    settleTimer: null,
    settlementStartedAt: 0,

    createForRoom: async function () {
        const playerIds = Net.roomPlayers
            .filter(player => !player.isBot && GameState.roundPlayerIds.includes(player.id))
            .map(player => player.userId);
        const stake = Number(document.getElementById('stake-select').value);
        const roomId = document.getElementById('display-room-id').innerText;
        const data = await Account.request('/matches', { method: 'POST', body: JSON.stringify({ roomId, stake, playerIds }) });
        WalletGame.matchId = data.id;
        WalletGame.stake = data.stake;
        GameState.matchId = data.id;
        GameState.matchStake = data.stake;
        return data;
    },

    clear: function () {
        clearInterval(WalletGame.settleTimer);
        WalletGame.settleTimer = null;
        WalletGame.matchId = null;
        WalletGame.stake = 0;
        WalletGame.settlementStartedAt = 0;
        GameState.matchId = null;
        GameState.matchStake = 0;
    },

    settlePendingChops: async function () {
        const pending = (GameState.chopEvents || []).filter(event => !event.settled);
        if (!WalletGame.matchId || !Net.isHost || !pending.length) return false;
        const events = pending.map(event => {
            const chopper = Net.roomPlayers.find(player => player.id === event.chopperId);
            const target = Net.roomPlayers.find(player => player.id === event.targetId);
            return {
                chopperId: chopper?.userId,
                targetId: target?.userId,
                targetPenalties: event.targetPenalties,
                chopperPenalty: event.chopperPenalty
            };
        }).filter(event => event.chopperId && event.targetId && event.chopperPenalty && Array.isArray(event.targetPenalties));
        if (!events.length) return false;
        const data = await Account.request(`/matches/${WalletGame.matchId}/chops`, { method: 'POST', body: JSON.stringify({ roundId: pending[0].roundId, events }) });
        pending.forEach(event => { event.settled = true; });
        WalletGame.applyChopBalances(data.balances);
        WalletGame.showChopSettlement(pending, data.chop);
        Net.broadcastToRoundPlayers({ type: 'CHOP_SETTLED', balances: data.balances, chop: data.chop, events: pending });
        return true;
    },

    applyChopBalances: function (balances) {
        if (!Array.isArray(balances)) return;
        balances.forEach(entry => {
            const roomPlayer = Net.roomPlayers.find(player => player.userId === entry.userId);
            if (roomPlayer) roomPlayer.balance = Number(entry.balance);
            if (Account.user?.id === entry.userId) Account.updateBalance(Number(entry.balance), false);
        });
        Lobby.updateRoomUI();
        Lobby.updateInGamePlayers();
    },

    showChopSettlement: function (events, chop) {
        if (!events.length || !chop) return;
        const chopper = GameState.players.find(player => player.netId === events[events.length - 1].chopperId);
        const target = GameState.players.find(player => player.netId === events[events.length - 1].targetId);
        const amount = Number(chop.amount) || 0;
        if (chopper) UI.showBubble(chopper.id, `+${amount.toLocaleString('vi-VN')} Xu`, '#8dff9b');
        if (target) UI.showBubble(target.id, `-${amount.toLocaleString('vi-VN')} Xu`, '#ffaaa4');
    },

    proposeFromGame: async function (winner) {
        if (!WalletGame.matchId || !Net.isHost) return;
        const humans = GameState.players.filter(player => player.type !== 'bot');
        const rankedPlayers = [winner, ...humans.filter(player => player.netId !== winner.netId).sort((left, right) => left.hand.length - right.hand.length)];
        const ranks = rankedPlayers.map((player, index) => {
            const roomPlayer = Net.roomPlayers.find(item => item.id === player.netId);
            return {
                userId: roomPlayer?.userId,
                rank: index + 1,
                remainingCards: player.hand.length,
                penalties: Game.getHandPenaltyItems(player.hand),
                isCong: player.hand.length === 13
            };
        });
        const finalCard = GameState.lastPlayedCards[0];
        const dut3 = !GameState.isFirstGameEver && GameState.lastPlayedCards.length === 1 && finalCard?.value === 0;
        const instantWin = GameState.showdown?.reason.includes('Tới Trắng') === true;
        const settledChop = await WalletGame.settlePendingChops();
        if (settledChop) await new Promise(resolve => setTimeout(resolve, 1500));
        WalletGame.settlementStartedAt = Date.now();
        const result = await Account.request(`/matches/${WalletGame.matchId}/propose`, { method: 'POST', body: JSON.stringify({ ranks, dut3, instantWin }) });
        UI.showPayouts(result.payouts);
        Net.broadcastToRoundPlayers({ type: 'SETTLEMENT_PROPOSED', matchId: WalletGame.matchId, payouts: result.payouts, dut3: result.dut3, instantWin: result.instantWin });
        await WalletGame.confirm(result.payouts, result.dut3);
    },

    receiveProposal: async function (data) {
        WalletGame.matchId = data.matchId;
        UI.showPayouts(data.payouts);
        WalletGame.settlementStartedAt = Date.now();
        await WalletGame.confirm(data.payouts, data.dut3);
    },

    confirm: async function (payouts, dut3) {
        const data = await Account.request(`/matches/${WalletGame.matchId}/confirm`, { method: 'POST', body: '{}' });
        if (data.settled) WalletGame.finish(data.payouts || payouts);
        else WalletGame.waitForSettlement();
    },

    waitForSettlement: function () {
        clearInterval(WalletGame.settleTimer);
        WalletGame.settleTimer = setInterval(async () => {
            try {
                const data = await Account.request(`/matches/${WalletGame.matchId}`);
                if (data.status === 'settled') WalletGame.finish(data.payouts);
            } catch (_) {}
        }, 250);
    },

    finish: async function (payouts) {
        clearInterval(WalletGame.settleTimer);
        await Account.refreshWallet();
        UI.showPayouts(payouts);
        const balance = Account.user.balance;
        const settlementStartedAt = WalletGame.settlementStartedAt;
        WalletGame.clear();
        if (balance < 5000) {
            alert('Bạn đã hết Xu, hệ thống đưa bạn về sảnh. MoxumxueBank sẽ cấp cứu 50.000 Xu nếu bạn còn lượt cứu trợ.');
            location.reload();
            return;
        }
        if (!Net.isHost) return;
        const settlementDelay = Math.max(0, 1000 - (Date.now() - settlementStartedAt));
        setTimeout(() => {
            Game.scheduleNextGame(async () => {
                try {
                    const removedCount = Net.removeDisconnectedPlayers();
                    const promotedCount = Net.promoteWaitingPlayers();
                    if (removedCount || promotedCount) {
                        Lobby.updateRoomUI();
                        Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                    }
                    GameState.roundPlayerIds = Net.getActiveRoomPlayers().map(player => player.id);
                    const match = await WalletGame.createForRoom();
                    Net.broadcast({ type: 'MATCH_STARTED', matchId: match.id, stake: match.stake });
                    Game.startNextGame();
                } catch (error) {
                    alert(error.message);
                    location.reload();
                }
            });
        }, settlementDelay);
    }
};
