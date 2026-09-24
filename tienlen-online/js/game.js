/* ================= GAME CONTROLLER ================= */
const Game = {
    dealHands: function(playerCount) {
        let deck = [];
        for (let r = 0; r < 13; r++) for (let s = 0; s < 4; s++) deck.push(new Card(r, s));
        for (let i = deck.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        const hands = Array.from({ length: playerCount }, () => []);
        deck.slice(0, playerCount * 13).forEach((card, index) => hands[index % playerCount].push(card));
        hands.forEach(hand => hand.sort((left, right) => left.value - right.value));
        return hands;
    },

    startNextGame: function () {
        GameState.isFirstGameEver = false;
        const removedCount = Net.removeDisconnectedPlayers();
        const promotedCount = Net.promoteWaitingPlayers();
        if (removedCount || promotedCount) {
            Lobby.updateRoomUI();
            Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
        }
        GameState.roundPlayerIds = [];
        Game.initGame();
    },

    scheduleNextGame: function (start) {
        clearTimeout(GameState.nextGameTimer);
        GameState.nextGameAt = Date.now() + 5000;
        UI.updateNextGameCountdown();
        Net.broadcastState();
        GameState.nextGameTimer = setTimeout(start, 5000);
    },

    resetAll: function () {
        GameState.isFirstGameEver = true;
        GameState.lastWinnerIndex = -1;
        Game.initGame();
    },

    initGame: function () {
        if (!Net.isHost && Net.conn) return; // Only host starts the game
        GameState.isSpectator = false;

        document.getElementById('hand-user').innerHTML = '';
        ['bot1', 'bot2', 'bot3'].forEach(id => document.getElementById(`hand-${id}`).innerHTML = '');
        document.getElementById('played-cards').innerHTML = '';
        document.getElementById('control-panel').style.display = 'none';

        const roundPlayers = Net.getActiveRoomPlayers();
        if (!roundPlayers.length) return;
        GameState.roundPlayerIds = roundPlayers.map(player => player.id);

        const hands = Game.dealHands(roundPlayers.length);

        GameState.players = [];
        // Map Host + Clients
        roundPlayers.forEach((p, i) => {
            GameState.players.push({
                netId: p.id,
                id: '', 
                type: p.isBot ? 'bot' : (p.isHost ? 'human' : 'client'),
                name: p.name, 
                hand: hands[i], 
                skipped: false,
                emotion: p.isBot ? p.emotion || EMOTIONS.CALM : null,
                style: p.isBot ? p.style || "NORMAL" : null,
                botTag: p.isBot ? p.botTag || "Tự Tin" : ''
            });
        });

        const playerCards = GameState.players.flatMap(player => player.hand);
        const hasThreeSpades = playerCards.some(card => card.value === 0);
        GameState.openingCardValue = hasThreeSpades ? 0 : Math.min(...playerCards.map(card => card.value));
        GameState.openingMovePending = GameState.isFirstGameEver;

        // Add UI seating based on player count
        let len = GameState.players.length;
        if (len === 1) { // 1 player offline testing
            GameState.players[0].id = 'user';
        } else if (len === 2) {
            GameState.players[0].id = 'user';
            GameState.players[1].id = 'bot1'; // Top
        } else if (len === 3) {
            GameState.players[0].id = 'user';
            GameState.players[1].id = 'bot3'; // Right
            GameState.players[2].id = 'bot2'; // Left
        } else {
            GameState.players[0].id = 'user';
            GameState.players[1].id = 'bot3'; // Right
            GameState.players[2].id = 'bot1'; // Top
            GameState.players[3].id = 'bot2'; // Left
        }

        document.querySelectorAll('.player-area').forEach(el => {
            el.style.display = 'none';
            el.classList.remove('skipped', 'active-turn');
        });
        document.getElementById('player-user').style.display = 'flex';
        GameState.players.forEach(p => {
            if (p.id !== 'user') document.getElementById(`player-${p.id}`).style.display = 'flex';
        });

        GameState.lastPlayedCards = [];
        GameState.lastPlayerId = null;
        GameState.isGameActive = false;
        GameState.playedCardsHistory = new Set();
        GameState.currentHintIndex = 0;
        GameState.passHistory = {};
        GameState.lastMoveEffect = null;
        GameState.chopEvents = [];
        GameState.lastMoveWasChop = false;
        GameState.preMoveCardValues.clear();
        GameState.showdown = null;
        GameState.roundPayouts = [];
        clearTimeout(GameState.nextGameTimer);
        GameState.nextGameTimer = null;
        GameState.nextGameAt = null;
        UI.hideRoundResult();

        // Send state to clients before dealing
        Net.broadcastState();

        Game.playDealingAnimation(() => {
            GameState.isGameActive = true;
            UI.renderHands();
            if (Game.checkInstantWin()) return;
            UI.showStartOverlay();
            Net.broadcastState();
        });
    },

    playDealingAnimation: function (cb) {
        const deckCenter = document.getElementById('deck-center');
        deckCenter.style.display = 'block';
        deckCenter.classList.add('shuffling');
        setTimeout(() => {
            deckCenter.classList.remove('shuffling');
            let delay = 0;
            GameState.players.forEach((p, pIndex) => {
                for (let i = 0; i < 3; i++) {
                    setTimeout(() => { Game.createFlyCard(p.id); }, delay);
                    delay += 80;
                }
            });
            setTimeout(() => {
                deckCenter.style.display = 'none';
                document.querySelectorAll('.flying-card').forEach(e => e.remove());
                cb();
            }, delay + 500);
        }, 1000);
    },

    createFlyCard: function (targetId) {
        const card = document.createElement('div');
        card.className = 'flying-card';
        document.body.appendChild(card);
        const targetEl = document.getElementById(`player-${targetId}`);
        const rect = targetEl.getBoundingClientRect();
        const destX = rect.left + rect.width / 2 + (Math.random() * 40 - 20);
        const destY = rect.top + rect.height / 2 + (Math.random() * 40 - 20);
        setTimeout(() => {
            card.style.top = destY + 'px';
            card.style.left = destX + 'px';
            card.style.transform = 'translate(-50%, -50%) rotate(' + (Math.random() * 360) + 'deg)';
            card.style.opacity = '0';
        }, 10);
        setTimeout(() => { card.remove(); }, 500);
    },

    checkInstantWin: function () {
        for (let p of GameState.players) {
            let counts = {};
            p.hand.forEach(c => { counts[c.rankIdx] = (counts[c.rankIdx] || 0) + 1; });
            if (counts[12] === 4) { Game.endGame(p, "Tới Trắng (Tứ Quý Heo)!"); return true; }
            if (GameState.isFirstGameEver && counts[0] === 4) { Game.endGame(p, "Tới Trắng (Tứ Quý 3)!"); return true; }
            let pairs = 0;
            for (let k in counts) if (counts[k] >= 2) pairs++;
            if (pairs >= 6) { Game.endGame(p, "Tới Trắng (6 Đôi)!"); return true; }
            if (Array.from({ length: 12 }, (_, index) => counts[index] > 0).every(Boolean)) {
                Game.endGame(p, "Tới Trắng (Sảnh Rồng)!");
                return true;
            }
            let uniqueRanks = [...new Set(p.hand.map(c => c.rankIdx))].sort((a, b) => a - b);
            let consecutivePairs = 0;
            for (let i = 0; i < uniqueRanks.length - 1; i++) {
                if (uniqueRanks[i + 1] === uniqueRanks[i] + 1 && counts[uniqueRanks[i]] >= 2 && counts[uniqueRanks[i + 1]] >= 2) consecutivePairs++;
                else consecutivePairs = 0;
                if (consecutivePairs >= 5) { Game.endGame(p, "Tới Trắng (6 Đôi Thông)!"); return true; }
                if (consecutivePairs >= 4) { Game.endGame(p, "Tới Trắng (5 Đôi Thông)!"); return true; }
            }
        }
        return false;
    },

    smartSortUserHand: function () {
        const p = GameState.players.find(x => x.id === 'user');
        if(p) {
            p.hand.sort((a, b) => (a.rankIdx !== b.rankIdx) ? a.rankIdx - b.rankIdx : a.suitIdx - b.suitIdx);
            UI.renderHands();
        }
    },

    togglePreMoveCard: function (value) {
        if (GameState.preMoveCardValues.has(value)) GameState.preMoveCardValues.delete(value);
        else GameState.preMoveCardValues.add(value);
        UI.renderHands();
    },

    clearPreMove: function () {
        GameState.preMoveCardValues.clear();
        UI.updatePreMoveStatus();
    },

    getHandPenaltyItems: function (hand) {
        const penalties = hand.filter(card => card.rank === '2').map(card => card.isRed ? 'heo_do' : 'heo_den');
        if (hand.some(card => card.value === 0)) penalties.push('3bich');
        const counts = Array.from({ length: 12 }, () => 0);
        hand.forEach(card => {
            if (card.rankIdx < 12) counts[card.rankIdx]++;
        });
        counts.forEach(count => {
            if (count === 4) penalties.push('tuquy');
        });
        let run = 0;
        counts.forEach(count => {
            if (count === 2) {
                run++;
                return;
            }
            if (run >= 4) penalties.push('4thong');
            else if (run >= 3) penalties.push('3thong');
            run = 0;
        });
        if (run >= 4) penalties.push('4thong');
        else if (run >= 3) penalties.push('3thong');
        return penalties;
    },

    getComboPenaltyItems: function (cards, combo) {
        if (!combo) return [];
        if (['rac', 'doi'].includes(combo.type) && combo.rankStr === '2') {
            return cards.map(card => card.isRed ? 'heo_do' : 'heo_den');
        }
        if (combo.type === 'tuquy') return ['tuquy'];
        if (combo.type === '3thong') return ['3thong'];
        if (combo.type === '4thong') return ['4thong'];
        return [];
    },

    getPreMove: function () {
        const user = GameState.players.find(player => player.id === 'user');
        if (!user) return { user: null, cards: [], indices: [] };
        const indices = user.hand.reduce((selected, card, index) => {
            if (GameState.preMoveCardValues.has(card.value)) selected.push(index);
            return selected;
        }, []);
        return { user, indices, cards: indices.map(index => user.hand[index]) };
    },

    updateTurnUI: function() {
        document.querySelectorAll('.player-area').forEach(e => e.classList.remove('active-turn'));
        if (GameState.isSpectator) {
            document.getElementById('control-panel').style.display = 'none';
            return;
        }
        const p = GameState.players[GameState.currentPlayerIndex];
        
        if (p) {
            document.getElementById(`player-${p.id}`).classList.add('active-turn');
            const panel = document.getElementById('control-panel');
            if (GameState.isGameActive && p.id === 'user' && !p.skipped) {
                panel.style.display = 'flex';
                document.getElementById('btn-pass').disabled = false;
            } else {
                panel.style.display = 'none';
            }
        }
    },

    startTurn: function () {
        if (!Net.isHost && Net.conn) return; // Only host manages turns

        clearInterval(GameState.turnTimer);
        const p = GameState.players[GameState.currentPlayerIndex];

        if (p.skipped) { Game.nextTurn(); return; }

        if (GameState.lastPlayerId === p.netId && GameState.lastPlayedCards.length > 0) {
            Game.startNewRound();
            return;
        }

        Game.updateTurnUI();
        Net.broadcastState();

        let t = 30; // 30s as requested
        const badge = document.getElementById(`timer-${p.id}`);
        badge.innerText = t;

        GameState.turnTimer = setInterval(() => {
            t--;
            badge.innerText = t;
            if (t <= 0) {
                clearInterval(GameState.turnTimer);
                if (p.type === 'human') Game.autoPlayUser(); 
                else if (p.type === 'bot') Game.playBot(p);
                else if (GameState.openingMovePending) {
                    const index = p.hand.findIndex(card => card.value === GameState.openingCardValue);
                    if (index !== -1) Game.executeMove(p, [p.hand[index]], [index]);
                    else Game.nextTurn();
                } else Game.executePass(p);
            }
        }, 1000);

        if (p.type === 'bot') setTimeout(() => Game.playBot(p), 1500);
    },

    startNewRound: async function () {
        try {
            const settledChop = await WalletGame.settlePendingChops();
            if (settledChop) {
                setTimeout(() => Game.startNewRound(), 1500);
                return;
            }
        } catch (error) {
            alert(`Không thể tính Xu vòng chặt: ${error.message}`);
            setTimeout(() => Game.startNewRound(), 2000);
            return;
        }
        GameState.lastPlayedCards = [];
        GameState.passHistory = {};
        GameState.lastMoveWasChop = false;
        document.getElementById('played-cards').innerHTML = '';
        UI.showBubble(GameState.lastPlayerId ? GameState.players.find(p=>p.netId===GameState.lastPlayerId)?.id : null, "Vòng mới!", "#4caf50");
        GameState.players.forEach(pl => {
            pl.skipped = false;
            document.getElementById(`player-${pl.id}`).classList.remove('skipped');
        });
        Game.startTurn();
    },

    nextTurn: function () {
        if (!GameState.isGameActive) return;
        let loopCount = 0;
        do {
            GameState.currentPlayerIndex = (GameState.currentPlayerIndex + 1) % GameState.players.length;
            loopCount++;
        } while (GameState.players[GameState.currentPlayerIndex].hand.length === 0 && loopCount < GameState.players.length);
        Game.startTurn();
    },

    playCards: function () {
        const move = Game.getPreMove();
        if (move.cards.length === 0) return alert("Chọn bài!");
        
        if (!Net.isHost && Net.conn) {
            Net.conn.send({ type: 'PLAY_CARD', id: Net.myId, indices: move.indices });
            return;
        }

        const isFirstTurn = GameState.openingMovePending;

        if (Logic.checkMove(move.cards, GameState.isFirstGameEver, isFirstTurn)) {
            Game.clearPreMove();
            Game.executeMove(move.user, move.cards, move.indices);
        } else {
            const openingCard = new Card(Math.floor(GameState.openingCardValue / 4), GameState.openingCardValue % 4);
            const message = GameState.openingMovePending
                ? `Ván đầu phải đánh ${openingCard.rank}${openingCard.suit}!`
                : 'Bài không hợp lệ!';
            alert(message);
            Game.clearPreMove();
            UI.renderHands();
        }
    },

    getQuickHint: function () {
        const user = GameState.players.find(p => p.id === 'user');
        Game.clearPreMove();

        const legalMoves = Logic.getLegalMoves(user.hand, GameState.lastPlayedCards);
        if (legalMoves.length === 0) {
            UI.showBubble('user', "Không có hàng!", "#d32f2f");
            return;
        }

        const move = legalMoves[GameState.currentHintIndex % legalMoves.length];
        GameState.currentHintIndex++;

        move.forEach(c => {
            GameState.preMoveCardValues.add(c.value);
        });
        UI.renderHands();
    },

    passTurn: function () {
        Game.clearPreMove();
        if (!Net.isHost && Net.conn) {
            Net.conn.send({ type: 'PASS_TURN', id: Net.myId });
            return;
        }
        
        const user = GameState.players.find(p => p.id === 'user');
        Game.executePass(user);
    },

    executePass: function(player) {
        if (player.id === 'user') Game.clearPreMove();
        if (GameState.lastPlayedCards.length === 0) {
            GameState.openingMovePending = false;
            UI.showBubble(player.id, "Nhường lượt", "#9e9e9e");
            Game.nextTurn();
            return;
        }
        if (GameState.lastPlayedCards.length > 0) {
            const c = Logic.analyzeCombo(GameState.lastPlayedCards);
            if (c) GameState.passHistory[player.netId] = c.highest;
        }

        player.skipped = true;
        document.getElementById(`player-${player.id}`).classList.add('skipped');
        UI.showBubble(player.id, "Bỏ lượt", "#9e9e9e");
        Game.nextTurn();
    },

    autoPlayUser: function () {
        const user = GameState.players.find(p => p.id === 'user');
        if (GameState.lastPlayedCards.length === 0) {
            if (GameState.openingMovePending) {
                let idx = user.hand.findIndex(c => c.value === GameState.openingCardValue);
                if (idx !== -1) Game.executeMove(user, [user.hand[idx]], [idx]);
                else Game.nextTurn();
            } else {
                Game.executeMove(user, [user.hand[0]], [0]);
            }
        }
        else Game.executePass(user);
    },

    playBot: function (bot) {
        if (!Net.isHost) return;
        const move = AI.mctsBotLogic(bot, GameState.lastPlayedCards);
        if (move) {
            // The first turn must contain the opening card selected for this game.
            if (GameState.openingMovePending) {
                if (!move.some(c => c.value === GameState.openingCardValue)) {
                    let idx = bot.hand.findIndex(c => c.value === GameState.openingCardValue);
                    if(idx !== -1) {
                        Game.executeMove(bot, [bot.hand[idx]], [idx]);
                        return;
                    }
                }
            }

            let indices = [];
            let tempHand = [...bot.hand];
            move.forEach(c => {
                let idx = tempHand.findIndex(h => h.value === c.value);
                if (idx !== -1) {
                    indices.push(idx);
                    tempHand[idx] = { value: -999 };
                }
            });
            Game.executeMove(bot, move, indices);
        } else if (GameState.openingMovePending) {
            const index = bot.hand.findIndex(card => card.value === GameState.openingCardValue);
            if (index !== -1) Game.executeMove(bot, [bot.hand[index]], [index]);
        } else Game.executePass(bot);
    },

    executeMove: function (player, cards, indices) {
        if (player.id === 'user') Game.clearPreMove();
        const previousCards = GameState.lastPlayedCards;
        const previousPlayerId = GameState.lastPlayerId;
        const combo = Logic.analyzeCombo(cards);
        const previousCombo = Logic.analyzeCombo(previousCards);
        const canChop = previousCombo && ['tuquy', '3thong', '4thong'].includes(combo?.type);
        const targetIsTwo = previousCombo && ['rac', 'doi'].includes(previousCombo.type) && previousCombo.rankStr === '2';
        const targetIsChop = GameState.lastMoveWasChop && previousCombo && ['tuquy', '3thong', '4thong'].includes(previousCombo.type);
        if (previousPlayerId && canChop && (targetIsTwo || targetIsChop)) {
            const targetPenalties = Game.getComboPenaltyItems(previousCards, previousCombo);
            const chopperPenalty = Game.getComboPenaltyItems(cards, combo)[0];
            if (targetPenalties.length && chopperPenalty) {
                GameState.chopEvents.push({
                    roundId: crypto.randomUUID(),
                    chopperId: player.netId,
                    targetId: previousPlayerId,
                    targetPenalties,
                    chopperPenalty,
                    settled: false
                });
            }
        }
        GameState.lastMoveWasChop = Boolean(previousPlayerId && canChop && (targetIsTwo || targetIsChop));
        if (GameState.lastMoveWasChop) {
            const previousPlayer = GameState.players.find(item => item.netId === previousPlayerId);
            if (previousPlayer?.type === 'bot') previousPlayer.emotion = EMOTIONS.ANGRY;
            if (player.type === 'bot') player.emotion = EMOTIONS.CONFIDENT;
        }
        if (GameState.openingMovePending) GameState.openingMovePending = false;
        GameState.lastPlayedCards = cards;
        GameState.lastPlayerId = player.netId;
        cards.forEach(c => GameState.playedCardsHistory.add(c.value));

        indices.sort((a, b) => b - a);
        indices.forEach(i => player.hand.splice(i, 1));

        const effect = Game.getMoveEffect(cards);
        GameState.lastMoveEffect = effect;
        GameState.lastMoveEffectId++;
        if (effect) UI.showSpecialEffect(effect);

        UI.renderHands();
        UI.renderPlayedCards();

        Net.broadcastState();

        if (player.hand.length === 0) {
            Game.endGame(player, player.name + " CHIẾN THẮNG!");
            return;
        }
        Game.nextTurn();
    },

    getMoveEffect: function(cards) {
        const combo = Logic.analyzeCombo(cards);
        if (!combo) return null;
        if (['tuquy', '3thong', '4thong'].includes(combo.type) && GameState.playedCardsHistory.size > cards.length) return 'CHẶT 🔥';
        if (combo.type === 'tuquy') return 'TỨ QUÝ!';
        if (combo.type === '3thong') return '3 ĐÔI THÔNG!';
        if (combo.type === '4thong') return '4 ĐÔI THÔNG!';
        if (combo.rankStr === '2') return 'HEO!';
        return null;
    },

    endGame: function (winner, msg) {
        if (GameState.showdown) return true;
        GameState.isGameActive = false;
        clearInterval(GameState.turnTimer);
        GameState.lastWinnerIndex = GameState.players.findIndex(p => p.netId === winner.netId);
        GameState.showdown = { winnerId: winner.netId, winnerName: winner.name, reason: msg };

        UI.renderHands();
        UI.showGameOver(GameState.showdown);

        if (GameState.matchId && Net.isHost) {
            Net.broadcastState();
            WalletGame.proposeFromGame(winner).catch(error => alert(error.message));
        } else if (Net.isHost) {
            Game.scheduleNextGame(() => Game.startNextGame());
        }
        return true;
    }
};
