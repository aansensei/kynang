/* ================= UI MODULE ================= */
        const UI = {
            renderHands: function () {
                GameState.players.forEach(p => {
                    // Update name dynamically
                    const nameEl = document.getElementById(p.id === 'user' ? 'name-user' : `name-${p.id}`);
                    const roomPlayer = Net.roomPlayers.find(player => player.id === p.netId);
                    const wallet = roomPlayer && !roomPlayer.isBot ? ` · ${Number(roomPlayer.balance || 0).toLocaleString('vi-VN')} Xu` : '';
                    if (nameEl) nameEl.innerText = `${p.name}${wallet}`;
                    
                    if (p.id === 'user' && !GameState.isSpectator) {
                        const h = document.getElementById('hand-user');
                        h.innerHTML = '';
                        const handValues = new Set(p.hand.map(card => card.value));
                        GameState.preMoveCardValues.forEach(value => {
                            if (!handValues.has(value)) GameState.preMoveCardValues.delete(value);
                        });
                        const legalMoves = (GameState.currentPlayerIndex === GameState.players.indexOf(p) && !p.skipped)
                            ? Logic.getLegalMoves(p.hand, GameState.lastPlayedCards)
                            : [];

                        let validCardValues = new Set();
                        legalMoves.forEach(m => m && m.forEach(c => validCardValues.add(c.value)));

                        p.hand.forEach((c, idx) => {
                            let div = document.createElement('div');
                            div.className = `card ${c.isRed ? 'red' : 'black'}`;
                            if (validCardValues.has(c.value)) div.classList.add('valid-move');
                            if (GameState.preMoveCardValues.has(c.value)) div.classList.add('selected');
                            div.innerHTML = `<div class="rank">${c.rank}</div><div class="suit">${c.suit}</div><div class="rank-bottom">${c.rank}</div>`;
                            div.onclick = () => { if (GameState.isGameActive) Game.togglePreMoveCard(c.value); };
                            div.ondblclick = () => { if (GameState.isGameActive) UI.selectGroup(c.rankIdx); };
                            div.dataset.idx = idx;
                            h.appendChild(div);
                        });
                    } else {
                        const count = document.getElementById(`count-${p.id}`);
                        if (count) count.innerText = `${p.hand.length} lá`;
                        const h = document.getElementById(`hand-${p.id}`);
                        h.innerHTML = '';
                        if (GameState.showdown) {
                            p.hand.forEach(c => {
                                const div = document.createElement('div');
                                div.className = `card ${c.isRed ? 'red' : 'black'}`;
                                div.innerHTML = `<div class="rank">${c.rank}</div><div class="suit">${c.suit}</div>`;
                                h.appendChild(div);
                            });
                        } else for (let i = 0; i < Math.min(p.hand.length, 13); i++) {
                            let div = document.createElement('div');
                            div.className = 'card card-back';
                            div.style.width = '30px'; div.style.height = '45px';
                            h.appendChild(div);
                        }

                        const ico = document.getElementById(`emo-${p.id}`);
                        const tag = document.getElementById(`tag-${p.id}`);
                        if (p.type === 'bot' && p.emotion) {
                            ico.innerText = EMOTION_ICONS[p.emotion] || "😐";
                            ico.style.display = 'block';
                            tag.innerText = p.botTag || p.style || '';
                        } else {
                            ico.style.display = 'none';
                            tag.innerText = '';
                        }
                    }
                });
                UI.updatePreMoveStatus();
            },

            renderPlayedCards: function() {
                const table = document.getElementById('played-cards');
                const status = document.getElementById('table-status');
                table.innerHTML = '';
                if (GameState.lastPlayedCards.length === 0) {
                    status.innerText = 'TIẾN LÊN MIỀN NAM';
                    return;
                }

                const player = GameState.players.find(p => p.netId === GameState.lastPlayerId);
                const cards = GameState.lastPlayedCards.map(card => `${card.rank}${card.suit}`).join(' ');
                status.innerText = `${player ? player.name : 'Người chơi'} đã đánh: ${cards}`;
                GameState.lastPlayedCards.forEach(card => {
                    const div = document.createElement('div');
                    div.className = `card ${card.isRed ? 'red' : 'black'}`;
                    div.innerHTML = `<div class="rank">${card.rank}</div><div class="suit">${card.suit}</div>`;
                    table.appendChild(div);
                });
            },

            selectGroup: function (rankIdx) {
                const user = GameState.players[0];
                const cards = user.hand.filter(card => card.rankIdx === rankIdx);
                const allSelected = cards.every(card => GameState.preMoveCardValues.has(card.value));
                cards.forEach(card => {
                    if (allSelected) GameState.preMoveCardValues.delete(card.value);
                    else GameState.preMoveCardValues.add(card.value);
                });
                UI.renderHands();
            },

            updatePreMoveStatus: function () {
                const status = document.getElementById('premove-status');
                if (!status) return;
                if (GameState.isSpectator) {
                    status.classList.remove('ready');
                    status.innerText = 'Bạn đang khán giả. Bạn sẽ vào ván sau.';
                    return;
                }
                const count = GameState.preMoveCardValues.size;
                status.classList.toggle('ready', count > 0);
                status.innerText = count ? `Đã chọn sẵn ${count} lá. Đến lượt không cần chọn lại.` : 'Bạn có thể chọn sẵn bài trước lượt.';
            },

            showStartOverlay: function () {
                const ov = document.getElementById('overlay');
                const msg = document.getElementById('overlay-msg');
                const btn = document.getElementById('overlay-btn');
                ov.style.display = 'flex';
                btn.style.display = 'none';

                let startIdx = GameState.currentPlayerIndex;
                let reason = "";

                if (GameState.isFirstGameEver) {
                    GameState.players.forEach((p, i) => {
                        if (p.hand.some(c => c.value === GameState.openingCardValue)) startIdx = i;
                    });
                    const openingCard = new Card(Math.floor(GameState.openingCardValue / 4), GameState.openingCardValue % 4);
                    reason = `Bắt đầu: Ai có ${openingCard.rank}${openingCard.suit} đi trước`;
                } else {
                    if (GameState.lastWinnerIndex !== -1 && GameState.lastWinnerIndex < GameState.players.length) {
                        startIdx = GameState.lastWinnerIndex;
                        reason = "Người thắng ván trước đi đầu!";
                    } else {
                        startIdx = 0;
                    }
                }

                GameState.currentPlayerIndex = startIdx;

                setTimeout(() => {
                    msg.innerHTML = `<b style="color:#ffeb3b; font-size:28px;">${GameState.players[startIdx].name}</b><br><span style="font-size:18px">${reason}</span>`;
                    setTimeout(() => UI.closeOverlay(), 900);
                }, 800);
            },

            closeOverlay: function () {
                document.getElementById('overlay').style.display = 'none';
                Game.startTurn();
            },

            showBubble: function (pid, txt, color = "#fff") {
                if (!pid) return;
                const p = document.getElementById(`info-${pid}`);
                let b = document.createElement('div');
                b.className = 'bubble';
                b.innerText = txt;
                b.style.color = color === '#fff' ? '#333' : color;
                b.style.borderColor = color;
                b.style.border = "2px solid " + color;
                p.appendChild(b);
                setTimeout(() => b.remove(), 1500);
            },

            showSpecialEffect: function (text) {
                const el = document.createElement('div');
                el.className = 'special-effect-text';
                el.innerText = text;
                document.body.appendChild(el);
                setTimeout(() => el.remove(), 1500);
            },

            showGameOver: function (showdown) {
                const winner = GameState.players.find(player => player.netId === showdown.winnerId);
                const result = document.getElementById('round-result');
                document.getElementById('round-result-title').innerText = `${winner?.name || showdown.winnerName} thắng ván này!`;
                if (GameState.roundPayouts.length) UI.showPayouts(GameState.roundPayouts);
                else document.getElementById('round-result-payouts').innerHTML = GameState.matchId ? 'Đang chốt Xu cho cả bàn.' : 'Luyện tập miễn phí.';
                result.style.display = 'block';
                UI.updateNextGameCountdown();
            },

            showPayouts: function (payouts) {
                const container = document.getElementById('round-result-payouts');
                if (!container || !Array.isArray(payouts)) return;
                GameState.roundPayouts = payouts;
                container.innerHTML = payouts.map(payout => {
                    const roomPlayer = Net.roomPlayers.find(player => player.userId === payout.userId);
                    const amount = Number(payout.amount) || 0;
                    const sign = amount > 0 ? '+' : '';
                    const details = Array.isArray(payout.details) && payout.details.length
                        ? `<small>${payout.details.join(' · ')}</small>`
                        : '';
                    return `<div class="round-result-payout ${amount >= 0 ? 'plus' : 'minus'}"><span>${roomPlayer?.name || 'Người chơi'}${details}</span><strong>${sign}${amount.toLocaleString('vi-VN')} Xu</strong></div>`;
                }).join('');
                document.getElementById('round-result').style.display = 'block';
                UI.updateNextGameCountdown();
            },

            updateNextGameCountdown: function () {
                clearInterval(GameState.nextGameCountdownTimer);
                const countdown = document.getElementById('next-game-countdown');
                if (!GameState.nextGameAt) {
                    countdown.innerText = GameState.matchId ? 'Đang chốt Xu...' : '';
                    return;
                }
                const update = () => {
                    const seconds = Math.max(0, Math.ceil((GameState.nextGameAt - Date.now()) / 1000));
                    countdown.innerText = `Ván mới bắt đầu sau ${seconds}s`;
                    if (seconds === 0) clearInterval(GameState.nextGameCountdownTimer);
                };
                update();
                GameState.nextGameCountdownTimer = setInterval(update, 200);
            },

            hideRoundResult: function () {
                clearInterval(GameState.nextGameCountdownTimer);
                document.getElementById('round-result').style.display = 'none';
            }
        };

        const Chat = {
            messages: [],
            unread: 0,

            toggle: function () {
                const panel = document.getElementById('live-chat-panel');
                const opening = panel.style.display === 'none';
                panel.style.display = opening ? 'block' : 'none';
                if (opening) {
                    Chat.unread = 0;
                    Chat.updateBadge();
                    document.getElementById('live-chat-input').focus();
                }
            },

            useSuggestion: function (text) {
                document.getElementById('live-chat-input').value = text;
                Chat.send();
            },

            send: function () {
                const input = document.getElementById('live-chat-input');
                const text = input.value.trim().replace(/\s+/g, ' ').slice(0, 240);
                if (!text) return;
                input.value = '';
                if (Net.isHost) {
                    const player = Net.roomPlayers.find(item => item.id === Net.myId);
                    const message = { id: `${Net.myId}-${Date.now()}`, senderId: Net.myId, name: player?.name || Account.user?.username || 'Host', text };
                    Chat.receive(message);
                    Net.broadcast({ type: 'CHAT', message });
                    return;
                }
                if (Net.conn?.open) {
                    Net.conn.send({ type: 'CHAT', id: Net.myId, text });
                    return;
                }
                alert('Bạn chưa kết nối vào phòng.');
            },

            receive: function (message) {
                if (!message?.id || !message.text || Chat.messages.some(item => item.id === message.id)) return;
                Chat.messages.push(message);
                if (Chat.messages.length > 80) Chat.messages.shift();
                Chat.render();
                const panel = document.getElementById('live-chat-panel');
                if (message.senderId !== Net.myId && panel.style.display === 'none') {
                    Chat.unread++;
                    Chat.updateBadge();
                }
            },

            render: function () {
                const container = document.getElementById('live-chat-messages');
                container.replaceChildren();
                Chat.messages.forEach(message => {
                    const item = document.createElement('div');
                    item.className = `live-chat-message ${message.senderId === Net.myId ? 'own' : ''}`;
                    const name = document.createElement('strong');
                    name.textContent = message.name;
                    const text = document.createElement('span');
                    text.textContent = message.text;
                    item.append(name, text);
                    container.appendChild(item);
                });
                container.scrollTop = container.scrollHeight;
            },

            updateBadge: function () {
                const badge = document.getElementById('live-chat-badge');
                const button = document.getElementById('live-chat-button');
                badge.style.display = Chat.unread ? 'block' : 'none';
                badge.innerText = Chat.unread > 99 ? '99+' : Chat.unread;
                button.classList.toggle('has-unread', Chat.unread > 0);
            },

            reset: function () {
                Chat.messages = [];
                Chat.unread = 0;
                Chat.updateBadge();
                document.getElementById('live-chat-panel').style.display = 'none';
                Chat.render();
            }
        };
