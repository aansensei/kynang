/* ================= AI MODULE (PERSONALITY) ================= */
        const AI = {
            searchTimeLimitMs: 320,

            getHandStructure: function (hand) {
                let remaining = [...hand].sort((a, b) => a.value - b.value);
                let structure = {
                    quads: [], thong4: [], thong3: [], straights: [], triples: [], pairs: [], singles: [], score: 0
                };
                const remove = (cards) => {
                    const removeVals = new Set(cards.map(c => c.value));
                    remaining = remaining.filter(c => !removeVals.has(c.value));
                };

                const f4 = Logic.find4DoiThongAll(remaining);
                if (f4.length) { structure.thong4.push(f4[f4.length - 1]); remove(f4[f4.length - 1]); structure.score += 200; }
                const qs = Logic.getAllGroups(remaining, 4);
                qs.forEach(q => { structure.quads.push(q); remove(q); structure.score += 150; });
                const f3 = Logic.find3DoiThongAll(remaining);
                if (f3.length) { structure.thong3.push(f3[f3.length - 1]); remove(f3[f3.length - 1]); structure.score += 100; }

                while (true) {
                    let bestS = null;
                    for (let len = 12; len >= 3; len--) {
                        let seqs = Logic.getAllSequences(remaining, len);
                        if (seqs.length > 0) { bestS = seqs[0]; break; }
                    }
                    if (bestS) { structure.straights.push(bestS); remove(bestS); structure.score += (bestS.length * 10); } else { break; }
                }

                const tr = Logic.getAllGroups(remaining, 3);
                tr.forEach(t => { structure.triples.push(t); remove(t); structure.score += 20; });
                const pr = Logic.getAllGroups(remaining, 2);
                pr.forEach(p => { structure.pairs.push(p); remove(p); structure.score += 10; });
                structure.singles = remaining;
                remaining.forEach(c => {
                    if (c.rank === '2') structure.score += 50;
                    else if (c.rankIdx >= 10) structure.score += 5;
                });
                return structure;
            },

            // --- IMPLEMENTED: Emotion & Style Modifiers ---
            applyPersonality: function (bot, move, baseScore, tableCards) {
                let score = baseScore;
                const moveCombo = Logic.analyzeCombo(move);
                const isBomb = ['tuquy', '3thong', '4thong'].includes(moveCombo.type);
                const isTwo = moveCombo.rankStr === '2';

                // 1. STYLE MODIFIERS
                if (bot.style === "AGGRESSIVE") {
                    // Thích đánh heo sớm, thích chặt
                    if (isTwo) score += 150;
                    if (isBomb && tableCards.length > 0) score += 300;
                    // Ghét bỏ lượt nếu có thể đánh
                    score += 50;
                }
                else if (bot.style === "DEFENSIVE" || bot.style === "SAFE") {
                    // Sợ đánh heo sớm (trừ khi sắp hết bài)
                    if (isTwo && bot.hand.length > 5) score -= 200;
                    // Ưu tiên tẩu tán rác
                    if (moveCombo.type === 'rac' && moveCombo.rank < 8) score += 100;
                    // Sợ phá cấu trúc
                    score -= 50;
                }
                else if (bot.style === "KILLER") {
                    // Rất thích chặt hàng
                    if (isBomb && tableCards.length > 0) score += 500;
                    // Giữ hàng kỹ hơn
                    if (isBomb && tableCards.length === 0) score -= 200;
                }

                // 2. EMOTION MODIFIERS
                if (bot.emotion === EMOTIONS.ANGRY) {
                    // Cay cú: Muốn chặt lại bằng mọi giá
                    if (isBomb) score += 600;
                    if (isTwo) score += 100; // Đánh heo dằn mặt
                }
                else if (bot.emotion === EMOTIONS.SCARED) {
                    // Sợ hãi: Đánh heo nhanh kẻo thối
                    if (isTwo) score += 300;
                    // Không dám ôm hàng
                    if (isBomb) score += 200;
                }
                else if (bot.emotion === EMOTIONS.GREEDY) {
                    // Tham lam: Giữ bài to
                    if (moveCombo.rank > 10 && tableCards.length === 0) score -= 100;
                }

                return score;
            },

            getOpponentThreat: function (bot) {
                const counts = GameState.players
                    .filter(player => player.id !== bot.id && player.hand.length > 0)
                    .map(player => player.hand.length);
                return counts.length ? Math.min(...counts) : 13;
            },

            getNextPlayer: function (bot) {
                const startIndex = GameState.players.findIndex(player => player.id === bot.id);
                if (startIndex === -1) return null;
                for (let offset = 1; offset < GameState.players.length; offset++) {
                    const player = GameState.players[(startIndex + offset) % GameState.players.length];
                    if (player.hand.length > 0) return player;
                }
                return null;
            },

            hasBomb: function (hand) {
                return Logic.getAllGroups(hand, 4).length > 0 || Logic.find3DoiThongAll(hand).length > 0 || Logic.find4DoiThongAll(hand).length > 0;
            },

            countUnknownTwos: function (bot) {
                const ownTwos = bot.hand.filter(card => card.rank === '2').length;
                const playedTwos = Array.from(GameState.playedCardsHistory).filter(value => Math.floor(value / 4) === 12).length;
                return Math.max(0, 4 - ownTwos - playedTwos);
            },

            isBossSingle: function (combo, hand, playedHistory) {
                if (combo.type !== 'rac') return false;
                for (let value = combo.highest + 1; value < 52; value++) {
                    if (!playedHistory.has(value) && !hand.some(card => card.value === value)) return false;
                }
                return true;
            },

            shouldPass: function (bot, move, tableCards) {
                if (!tableCards.length || !move || move.length === bot.hand.length) return false;
                const combo = Logic.analyzeCombo(move);
                const tableCombo = Logic.analyzeCombo(tableCards);
                const isBomb = ['tuquy', '3thong', '4thong'].includes(combo.type);
                const isTwo = combo.rankStr === '2';
                const threat = AI.getOpponentThreat(bot);
                if (isTwo && bot.hand.length > 5 && bot.style !== 'AGGRESSIVE' && threat > 3) return true;
                if (isBomb && bot.hand.length > 7 && ['DEFENSIVE', 'SAFE'].includes(bot.style) && (tableCombo?.rankStr === '2' || ['tuquy', '3thong', '4thong'].includes(tableCombo?.type))) return true;
                if (threat <= 2 && combo.type === 'rac' && combo.rank >= 10 && !AI.isBossSingle(combo, bot.hand, GameState.playedCardsHistory)) return true;
                return false;
            },

            evaluateMove: function (move, hand, tableCards, playedHistory, bot) {
                if (!move) return -100;
                const moveCombo = Logic.analyzeCombo(move);
                if (!moveCombo) return -999;

                const structBefore = AI.getHandStructure(hand);
                const handAfter = hand.filter(c => !move.some(mc => mc.value === c.value));
                const structAfter = AI.getHandStructure(handAfter);

                let structureDelta = structAfter.score - structBefore.score;
                let moveValue = 0;
                if (moveCombo.type === 'rac') moveValue = (moveCombo.rank === '2' ? 50 : (moveCombo.rankIdx >= 10 ? 5 : 0));
                else if (moveCombo.type === 'doi') moveValue = 10;
                else if (moveCombo.type === 'sam') moveValue = 20;
                else if (moveCombo.type === 'sanh') moveValue = moveCombo.length * 10;
                else moveValue = 100;

                let structurePenalty = 0;
                if (structureDelta + moveValue < -5) structurePenalty = -300;

                let score = structurePenalty;
                const handLen = hand.length;
                const isEndGame = handLen <= 5;

                score += (15 - moveCombo.highest / 4);

                const isBoss = AI.isBossSingle(moveCombo, hand, playedHistory);
                if (isBoss) score += 200;

                const isTwo = moveCombo.rankStr === '2';
                const isBomb = ['tuquy', '3thong', '4thong'].includes(moveCombo.type);
                const nextPlayer = bot ? AI.getNextPlayer(bot) : null;
                const mustBlockNextPlayer = tableCards.length === 0 && nextPlayer?.hand.length === 1;

                if (mustBlockNextPlayer) {
                    if (moveCombo.length > 1) score += 2200;
                    else score += moveCombo.highest * 90;
                    if (isTwo) score += 650;
                }

                if (isTwo) {
                    if (isEndGame) score += 500;
                    else if (tableCards.length > 0) score += 200;
                    else if (!mustBlockNextPlayer) score -= 900;
                }

                if (isBomb) {
                    if (tableCards.length > 0) score += 1000;
                    else if (handLen < 5) score += 1000;
                    else score -= 500;
                }

                if (handLen < 3) score += 500;

                if (bot && AI.getOpponentThreat(bot) <= 3) {
                    if (isBoss) score += 320;
                    if (tableCards.length === 0 && move.length >= 2) score += 80;
                }

                if (bot && tableCards.length === 0 && !mustBlockNextPlayer && AI.hasBomb(bot.hand) && AI.countUnknownTwos(bot) > 0) {
                    if (moveCombo.type === 'rac' && moveCombo.rank >= 7 && moveCombo.rank < 12) score += 240;
                    if (isTwo) score -= 300;
                }

                // --- APPLY PERSONALITY & EMOTION ---
                if (bot) {
                    score = AI.applyPersonality(bot, move, score, tableCards);
                }

                return score;
            },

            solveEndGame: function (bot, tableCards) {
                const legalMoves = Logic.getLegalMoves(bot.hand, tableCards);
                for (let m of legalMoves) {
                    if (m.length === bot.hand.length) return m;
                }
                return null;
            },

            mctsBotLogic: function (bot, tableCards) {
                let legalMoves = Logic.getLegalMoves(bot.hand, tableCards);
                if (legalMoves.length === 0) return null;

                const nextPlayer = AI.getNextPlayer(bot);
                if (tableCards.length === 0 && nextPlayer?.hand.length === 1) {
                    const blockingMoves = legalMoves.filter(move => move.length > 1);
                    if (blockingMoves.length) legalMoves = blockingMoves;
                    else return legalMoves.sort((left, right) => right[0].value - left[0].value)[0];
                }
                if (legalMoves.length === 1 && legalMoves[0] !== null) return legalMoves[0];

                if (tableCards.length === 0 && bot.hand.length > 4 && nextPlayer?.hand.length !== 1) {
                    const nonTwoMoves = legalMoves.filter(move => !move.some(card => card.rank === '2'));
                    if (nonTwoMoves.length) legalMoves = nonTwoMoves;
                }

                let totalCardsLeft = 0;
                GameState.players.forEach(p => totalCardsLeft += p.hand.length);
                if (totalCardsLeft < 10) {
                    const exactMove = AI.solveEndGame(bot, tableCards);
                    if (exactMove) return exactMove;
                }

                let bestMove = null;
                let maxScore = -Infinity;
                const startTime = Date.now();
                const TIME_LIMIT = AI.searchTimeLimitMs;

                legalMoves.sort((a, b) => AI.evaluateMove(b, bot.hand, tableCards, GameState.playedCardsHistory, bot) - AI.evaluateMove(a, bot.hand, tableCards, GameState.playedCardsHistory, bot));
                const candidates = legalMoves.slice(0, 6);
                const simulationsPerCandidate = Math.max(55, Math.floor(720 / candidates.length));
                const openingMovePending = GameState.openingMovePending;
                GameState.openingMovePending = false;

                for (let move of candidates) {
                    if (!move) continue;
                    let heuristic = AI.evaluateMove(move, bot.hand, tableCards, GameState.playedCardsHistory, bot);
                    let wins = 0;
                    let simsPerMove = 0;

                    while (simsPerMove < simulationsPerCandidate) {
                        simsPerMove++;
                        let virtualState = AI.createVirtualState(bot, GameState.players, GameState.playedCardsHistory, tableCards, GameState.lastPlayerId, GameState.currentPlayerIndex);
                        AI.applyMoveVirtual(virtualState, move);

                        let rolloutCount = 0;
                        while (!virtualState.isOver && rolloutCount < 30) {
                            let currentP = virtualState.players[virtualState.turn];
                            if (currentP.skipped) {
                                virtualState.turn = (virtualState.turn + 1) % virtualState.players.length;
                                continue;
                            }
                            if (virtualState.lastPlayerId === currentP.id && virtualState.tableCards.length > 0) {
                                virtualState.tableCards = [];
                                virtualState.players.forEach(p => p.skipped = false);
                            }

                            let vMoves = Logic.getLegalMoves(currentP.hand, virtualState.tableCards);
                            let chosenMove = null;

                            if (vMoves.length > 0) {
                                if (Math.random() > 0.3) {
                                    let bestVM = vMoves[0];
                                    let bestVScore = -9999;
                                    for (let vm of vMoves) {
                                        let c = Logic.analyzeCombo(vm);
                                        let s = c.length * 10 - (c.highest / 4);
                                        if (c.type === 'tuquy' || c.type === '3thong') s += 500;
                                        if (s > bestVScore) { bestVScore = s; bestVM = vm; }
                                    }
                                    chosenMove = bestVM;
                                } else {
                                    chosenMove = vMoves[Math.floor(Math.random() * vMoves.length)];
                                }
                            }
                            AI.applyMoveVirtual(virtualState, chosenMove);
                            rolloutCount++;
                        }
                        if (virtualState.winner === bot.id) wins++;
                        if (Date.now() - startTime > TIME_LIMIT) break;
                    }

                    let winRate = (simsPerMove === 0) ? 0 : (wins / simsPerMove);
                    let totalScore = (winRate * 4200) + heuristic;

                    if (totalScore > maxScore) {
                        maxScore = totalScore;
                        bestMove = move;
                    }
                    if (Date.now() - startTime > TIME_LIMIT) break;
                }
                GameState.openingMovePending = openingMovePending;
                const chosenMove = bestMove || candidates[0];
                return AI.shouldPass(bot, chosenMove, tableCards) ? null : chosenMove;
            },

            createVirtualState: function (me, realPlayers, history, table, lastPid, currIdx) {
                let unknownCards = [];
                let deckFull = [];
                for (let r = 0; r < 13; r++) for (let s = 0; s < 4; s++) deckFull.push(new Card(r, s));
                let knownValues = new Set();
                me.hand.forEach(c => knownValues.add(c.value));
                history.forEach(v => knownValues.add(v));
                table.forEach(c => knownValues.add(c.value));
                deckFull.forEach(c => { if (!knownValues.has(c.value)) unknownCards.push(c); });

                for (let i = unknownCards.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [unknownCards[i], unknownCards[j]] = [unknownCards[j], unknownCards[i]];
                }

                let vPlayers = realPlayers.map(p => {
                    let vp = { id: p.id, hand: [], skipped: p.skipped };
                    if (p.id === me.id) {
                        vp.hand = me.hand.map(c => new Card(c.rankIdx, c.suitIdx));
                    } else {
                        let count = p.hand.length;
                        vp.hand = unknownCards.splice(0, count);
                        vp.hand.sort((a, b) => a.value - b.value);
                    }
                    return vp;
                });
                return { players: vPlayers, tableCards: table.map(c => new Card(c.rankIdx, c.suitIdx)), lastPlayerId: lastPid, turn: currIdx, isOver: false, winner: null };
            },

            applyMoveVirtual: function (state, move) {
                let p = state.players[state.turn];
                if (move) {
                    state.tableCards = move; state.lastPlayerId = p.id;
                    let newHand = [];
                    let moveValues = new Set(move.map(c => c.value));
                    p.hand.forEach(c => { if (!moveValues.has(c.value)) newHand.push(c); });
                    p.hand = newHand;
                    if (p.hand.length === 0) { state.isOver = true; state.winner = p.id; }
                } else { p.skipped = true; }
                let loop = 0;
                do { state.turn = (state.turn + 1) % state.players.length; loop++; }
                while (state.players[state.turn].hand.length === 0 && loop < state.players.length);
            }
        };
