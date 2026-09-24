/* ================= NETWORK MODULE ================= */
        const Net = {
            peer: null,
            conn: null, // If client
            connections: [], // If host
            isHost: false,
            myId: null,
            roomPlayers: [], // { id, name, isHost }
            connectionTimeout: null,
            connectionReject: null,

            isRoundInProgress: function() {
                return GameState.roundPlayerIds.length > 0;
            },

            getActiveRoomPlayers: function() {
                return Net.roomPlayers.filter(player => !player.isSpectator);
            },

            promoteWaitingPlayers: function() {
                const waitingPlayers = Net.roomPlayers.filter(player => player.isSpectator);
                waitingPlayers.forEach(player => { player.isSpectator = false; });
                return waitingPlayers.length;
            },

            markDisconnected: function(playerId) {
                const player = Net.roomPlayers.find(item => item.id === playerId);
                if (player && Net.isRoundInProgress() && GameState.roundPlayerIds.includes(playerId)) {
                    player.isDisconnected = true;
                    return true;
                }
                Net.roomPlayers = Net.roomPlayers.filter(player => player.id !== playerId);
                return false;
            },

            removeDisconnectedPlayers: function() {
                const disconnected = Net.roomPlayers.filter(player => player.isDisconnected);
                Net.roomPlayers = Net.roomPlayers.filter(player => !player.isDisconnected);
                return disconnected.length;
            },

            replaceConnection: function(conn) {
                const previousConnections = Net.connections.filter(item => item.peer === conn.peer && item !== conn);
                Net.connections.push(conn);
                previousConnections.forEach(item => item.close());
            },

            getHostPeerId: function(roomId) {
                return `tlmn-aansensei-${roomId}`;
            },

            getIceServers: async function() {
                const response = await fetch(TienLenConfig.turnCredentialsUrl, { cache: 'no-store' });
                if (!response.ok) throw { type: 'turn-config' };
                const iceServers = await response.json();
                if (!Array.isArray(iceServers) || iceServers.length === 0) throw { type: 'turn-config' };
                return iceServers;
            },

            destroyPeer: function() {
                clearTimeout(Net.connectionTimeout);
                Net.connectionTimeout = null;
                if (Net.conn) Net.conn.close();
                if (Net.peer && !Net.peer.destroyed) Net.peer.destroy();
                Net.peer = null;
                Net.conn = null;
                Net.connections = [];
                Net.roomPlayers = [];
                Net.myId = null;
                Net.isHost = false;
                Net.connectionReject = null;
                GameState.roundPlayerIds = [];
                GameState.isSpectator = false;
            },

            getConnectionError: function(err) {
                const type = err && err.type;
                if (type === 'peer-unavailable') return 'Không tìm thấy phòng. Kiểm tra lại mã phòng hoặc nhờ chủ phòng tạo lại.';
                if (type === 'network' || type === 'socket-error') return 'Không thể kết nối máy chủ phòng. Hãy kiểm tra mạng rồi thử lại.';
                if (type === 'unavailable-id') return 'Mã hoặc danh tính kết nối đang được dùng. Hãy thử lại.';
                if (type === 'webrtc' || type === 'connection-timeout') return 'Hai mạng không thể tạo kết nối trực tiếp. Hãy thử đổi một máy sang mạng khác hoặc dùng TURN relay.';
                if (type === 'turn-config') return 'Không tải được TURN relay. Hãy kiểm tra lại cấu hình phòng.';
                return 'Kết nối phòng thất bại. Hãy thử lại sau vài giây.';
            },
            
            initPeer: function(isHost, savedId = null, preferredRoomId = null) {
                return new Promise(async (resolve, reject) => {
                    let iceServers;
                    try {
                        iceServers = await Net.getIceServers();
                    } catch (err) {
                        reject(err);
                        return;
                    }
                    // Generate random 5-digit ID for numpad simplicity or use saved ID
                    let roomId = isHost ? (preferredRoomId || Math.floor(100000 + Math.random() * 900000).toString()) : null;
                    let id = isHost ? Net.getHostPeerId(roomId) : (savedId || null);
                    Net.peer = new Peer(id, {
                        config: {
                            iceServers: iceServers
                        },
                        debug: 1
                    });
                    
                    Net.peer.on('open', function(assignedId) {
                        Net.myId = assignedId;
                        Net.isHost = isHost;
                        resolve({ peerId: assignedId, roomId: roomId });
                    });

                    Net.peer.on('error', function(err) {
                        if (!Net.myId) {
                            reject(err);
                            return;
                        }
                        if (!Net.isHost && Net.connectionReject) {
                            Net.connectionReject(err);
                            return;
                        }
                        if (!Net.isHost) Lobby.showJoinError(Net.getConnectionError(err));
                    });

                    Net.peer.on('disconnected', function() {
                        if (Net.peer && !Net.peer.destroyed) Net.peer.reconnect();
                    });

                    if (isHost) {
                        Net.peer.on('connection', function(conn) {
                            conn.on('error', function() {
                                conn.close();
                            });
                            conn.on('data', function(data) {
                                Net.handleHostData(conn, data);
                            });
                            conn.on('close', function() {
                                Net.connections = Net.connections.filter(c => c !== conn);
                                const hasReplacement = Net.connections.some(c => c.peer === conn.peer);
                                if (hasReplacement) return;
                                Net.markDisconnected(conn.peer);
                                Lobby.updateRoomUI();
                                Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                            });
                        });
                    }
                });
            },

            joinRoom: function(roomId, name) {
                return new Promise((resolve, reject) => {
                    let settled = false;
                    const finish = function(callback, value) {
                        if (settled) return;
                        settled = true;
                        clearTimeout(Net.connectionTimeout);
                        Net.connectionTimeout = null;
                        Net.connectionReject = null;
                        callback(value);
                    };

                    Net.connectionReject = function(err) {
                        finish(reject, err);
                    };

                    Net.conn = Net.peer.connect(Net.getHostPeerId(roomId), { reliable: true });
                    Net.conn.on('open', function() {
                        Net.conn.send({ type: 'JOIN', name: name, id: Net.myId, userId: Account.user?.id || null, balance: Account.user?.balance || 0 });
                        finish(resolve);
                    });
                    Net.conn.on('data', function(data) {
                        Net.handleClientData(data);
                    });
                    Net.conn.on('error', function(err) {
                        finish(reject, err);
                    });
                    Net.conn.on('close', function() {
                        if (!settled) finish(reject, { type: 'peer-unavailable' });
                    });
                    Net.connectionTimeout = setTimeout(function() {
                        if (Net.conn) Net.conn.close();
                        finish(reject, { type: 'connection-timeout' });
                    }, 15000);
                });
            },

            transferHost: function(roomId) {
                if (!Net.isHost || Net.isRoundInProgress()) return false;
                const successor = Net.roomPlayers.find(player => !player.isBot && player.id !== Net.myId && Net.connections.some(conn => conn.peer === player.id && conn.open));
                if (!successor) return false;
                const players = Net.roomPlayers.filter(player => player.id !== Net.myId).map(player => ({ ...player }));
                Net.broadcast({ type: 'HOST_TAKEOVER', roomId, successorId: successor.id, players });
                return true;
            },

            becomeHost: function(data) {
                const previousId = Net.myId;
                Net.destroyPeer();
                setTimeout(() => {
                    Net.initPeer(true, null, data.roomId).then(({ peerId }) => {
                        Net.roomPlayers = data.players.map(player => player.id === previousId
                            ? { ...player, id: peerId, isHost: true, isSpectator: false }
                            : player);
                        localStorage.setItem('tlmn_myId', peerId);
                        localStorage.setItem('tlmn_room', data.roomId);
                        document.getElementById('display-room-id').innerText = data.roomId;
                        document.getElementById('in-game-room-id').innerText = `Phòng: ${data.roomId}`;
                        document.getElementById('btn-start-game').style.display = 'block';
                        document.getElementById('btn-add-bot').style.display = 'block';
                        document.getElementById('wait-msg').style.display = 'none';
                        Lobby.updateRoomUI();
                        Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                    }).catch(() => {
                        alert('Không thể bàn giao chủ phòng. Hãy tạo phòng mới.');
                        Lobby.leaveRoom();
                    });
                }, 450);
            },

            reconnectAfterHostTransfer: function(data, attempt = 0) {
                const name = document.getElementById('player-name').value || Account.user?.username || 'Player';
                Net.joinRoom(data.roomId, name).then(() => {
                    localStorage.setItem('tlmn_room', data.roomId);
                }).catch(() => {
                    if (attempt < 8) setTimeout(() => Net.reconnectAfterHostTransfer(data, attempt + 1), 500);
                    else Lobby.showJoinError('Không thể nối lại phòng sau khi đổi Host.');
                });
            },

            handleHostData: function(conn, data) {
                if (data.type === 'JOIN') {
                    const existingPlayer = Net.roomPlayers.find(player => player.id === data.id);
                    if (existingPlayer) {
                        existingPlayer.isDisconnected = false;
                        Net.replaceConnection(conn);
                        if (Net.isRoundInProgress()) conn.send({ type: 'STATE_UPDATE', state: Net.buildStateForClient(data.id) });
                        else conn.send({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                        return;
                    }
                    if (Net.roomPlayers.length >= 4) {
                        conn.send({ type: 'ERROR', msg: 'Phòng đã đầy!' });
                        conn.close();
                        return;
                    }
                    const isSpectator = Net.isRoundInProgress();
                    Net.connections.push(conn);
                    Net.roomPlayers.push({ id: data.id, name: data.name, userId: data.userId, balance: Number(data.balance) || 0, isHost: false, isBot: false, isSpectator });
                    Lobby.updateRoomUI();
                    Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                    if (isSpectator) conn.send({ type: 'STATE_UPDATE', state: Net.buildStateForClient(data.id) });
                }
                else if (data.type === 'BALANCE_UPDATE') {
                    const player = Net.roomPlayers.find(player => player.id === data.id);
                    if (!player) return;
                    player.balance = Number(data.balance) || 0;
                    Lobby.updateRoomUI();
                    Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                }
                else if (data.type === 'PLAY_CARD') {
                    // Client wants to play cards
                    let player = GameState.players.find(p => p.netId === data.id);
                    if (player && GameState.currentPlayerIndex === GameState.players.indexOf(player)) {
                        let cards = data.indices.map(i => player.hand[i]);
                        const isFirstTurn = GameState.openingMovePending;
                        if (Logic.checkMove(cards, GameState.isFirstGameEver, isFirstTurn)) {
                            Game.executeMove(player, cards, data.indices);
                        } else {
                            const openingCard = new Card(Math.floor(GameState.openingCardValue / 4), GameState.openingCardValue % 4);
                            const msg = GameState.openingMovePending
                                ? `Ván đầu phải đánh ${openingCard.rank}${openingCard.suit}!`
                                : 'Bài không hợp lệ!';
                            conn.send({ type: 'MOVE_REJECTED', msg: msg });
                        }
                    }
                }
                else if (data.type === 'PASS_TURN') {
                    let player = GameState.players.find(p => p.netId === data.id);
                    if (player && GameState.currentPlayerIndex === GameState.players.indexOf(player)) {
                        Game.executePass(player);
                    }
                }
                else if (data.type === 'CHAT') {
                    const player = Net.roomPlayers.find(item => item.id === data.id);
                    const text = typeof data.text === 'string' ? data.text.trim().replace(/\s+/g, ' ').slice(0, 240) : '';
                    if (!player || !text) return;
                    const message = { id: `${data.id}-${Date.now()}`, senderId: data.id, name: player.name, text };
                    Chat.receive(message);
                    Net.broadcast({ type: 'CHAT', message });
                }
            },

            handleClientData: function(data) {
                if (data.type === 'ROOM_UPDATE') {
                    Net.roomPlayers = data.players;
                    Lobby.updateRoomUI();
                }
                else if (data.type === 'ERROR') {
                    alert(data.msg);
                    location.reload();
                }
                else if (data.type === 'STATE_UPDATE') {
                    document.getElementById('lobby').style.display = 'none';
                    Net.syncState(data.state);
                }
                else if (data.type === 'MATCH_STARTED') {
                    WalletGame.matchId = data.matchId;
                    WalletGame.stake = data.stake;
                    GameState.matchId = data.matchId;
                    GameState.matchStake = data.stake;
                }
                else if (data.type === 'SETTLEMENT_PROPOSED') {
                    WalletGame.receiveProposal(data).catch(error => alert(error.message));
                }
                else if (data.type === 'CHOP_SETTLED') {
                    WalletGame.applyChopBalances(data.balances);
                    WalletGame.showChopSettlement(data.events || [], data.chop);
                }
                else if (data.type === 'MOVE_REJECTED') {
                    alert(data.msg || 'Bài không hợp lệ!');
                    Game.clearPreMove();
                    UI.renderHands();
                }
                else if (data.type === 'CHAT') {
                    Chat.receive(data.message);
                }
                else if (data.type === 'HOST_TAKEOVER') {
                    Net.roomPlayers = data.players;
                    Lobby.updateRoomUI();
                    if (data.successorId === Net.myId) Net.becomeHost(data);
                    else {
                        if (Net.conn) Net.conn.close();
                        setTimeout(() => Net.reconnectAfterHostTransfer(data), 550);
                    }
                }
            },

            broadcast: function(data) {
                Net.connections = Net.connections.filter(conn => conn.open);
                Net.connections.forEach(conn => conn.send(data));
            },

            broadcastToRoundPlayers: function(data) {
                Net.connections = Net.connections.filter(conn => conn.open);
                Net.connections
                    .filter(conn => GameState.roundPlayerIds.includes(conn.peer))
                    .forEach(conn => conn.send(data));
            },

            publishBalance: function(balance) {
                if (!Net.myId) return;
                if (Net.isHost) {
                    const player = Net.roomPlayers.find(player => player.id === Net.myId);
                    if (player) {
                        player.balance = balance;
                        Lobby.updateRoomUI();
                        Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                    }
                    return;
                }
                if (Net.conn?.open) Net.conn.send({ type: 'BALANCE_UPDATE', id: Net.myId, balance });
            },

            broadcastState: function() {
                if (!Net.isHost) return;
                // Host sends tailored state to each client to hide other hands
                Net.connections.forEach(conn => {
                    if (!conn.open) return;
                    let clientId = conn.peer;
                    let state = Net.buildStateForClient(clientId);
                    conn.send({ type: 'STATE_UPDATE', state: state });
                });
                // Host also updates its own UI
                UI.renderHands();
            },

            buildStateForClient: function(clientId) {
                // Remove sensitive info (other players' hands)
                let safePlayers = GameState.players.map(p => {
                    if (p.netId === clientId || GameState.showdown) {
                        return { ...p }; // Full hand
                    } else {
                        return { ...p, hand: Array(p.hand.length).fill({value: -1}) }; // Hide hand
                    }
                });
                return {
                    players: safePlayers,
                    currentPlayerIndex: GameState.currentPlayerIndex,
                    lastPlayedCards: GameState.lastPlayedCards,
                    lastPlayerId: GameState.lastPlayerId,
                    isGameActive: GameState.isGameActive,
                    lastWinnerIndex: GameState.lastWinnerIndex,
                    isFirstGameEver: GameState.isFirstGameEver,
                    openingCardValue: GameState.openingCardValue,
                    openingMovePending: GameState.openingMovePending,
                    lastMoveEffect: GameState.lastMoveEffect,
                    lastMoveEffectId: GameState.lastMoveEffectId,
                    matchId: GameState.matchId,
                    matchStake: GameState.matchStake,
                    chopEvents: GameState.chopEvents,
                    showdown: GameState.showdown,
                    roundPayouts: GameState.roundPayouts,
                    nextGameAt: GameState.nextGameAt,
                    isSpectator: Boolean(Net.roomPlayers.find(player => player.id === clientId)?.isSpectator)
                };
            },

            syncState: function(state) {
                // Client receives state and overwrites GameState
                const shouldShowEffect = state.lastMoveEffectId && state.lastMoveEffectId !== GameState.lastMoveEffectId;
                GameState.isSpectator = Boolean(state.isSpectator);
                GameState.players = state.players.map(p => {
                    // Reset all ids to empty first to avoid collision
                    p.id = '';
                    
                    if (p.netId === Net.myId && !GameState.isSpectator) {
                        // This is ME (the client)
                        p.hand = p.hand.map(c => new Card(c.rankIdx, c.suitIdx));
                        p.id = 'user';
                        p.type = 'human'; // I am human on my screen
                    } else if (p.type === 'human') {
                        // This is the Host (human on their screen, but remote client on my screen)
                        p.type = 'remote'; 
                    }
                    return p;
                });
                
                // Re-arrange so 'user' is at index 0 for UI layout purposes (Bottom)
                let myIdx = GameState.players.findIndex(p => p.id === 'user');
                let len = GameState.players.length;
                if (!GameState.isSpectator && myIdx !== -1 && myIdx !== 0) {
                    let rotated = [];
                    for(let i = 0; i < len; i++) {
                        rotated.push(GameState.players[(myIdx + i) % len]);
                    }
                    GameState.players = rotated;
                    state.currentPlayerIndex = (state.currentPlayerIndex - myIdx + len) % len;
                }
                
                // Now fix the UI ids based on new position
                if (len === 1) {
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
                    GameState.players[1].id = 'bot3';
                    GameState.players[2].id = 'bot1';
                    GameState.players[3].id = 'bot2';
                }
                
                GameState.currentPlayerIndex = state.currentPlayerIndex;
                GameState.lastPlayedCards = state.lastPlayedCards;
                GameState.lastPlayerId = state.lastPlayerId;
                GameState.isGameActive = state.isGameActive;
                GameState.isFirstGameEver = state.isFirstGameEver;
                GameState.openingCardValue = state.openingCardValue;
                GameState.openingMovePending = Boolean(state.openingMovePending);
                GameState.lastMoveEffect = state.lastMoveEffect;
                GameState.lastMoveEffectId = state.lastMoveEffectId || 0;
                GameState.matchId = state.matchId || null;
                GameState.matchStake = state.matchStake || 0;
                GameState.chopEvents = state.chopEvents || [];
                GameState.showdown = state.showdown || null;
                GameState.roundPayouts = Array.isArray(state.roundPayouts) ? state.roundPayouts : [];
                GameState.nextGameAt = state.nextGameAt || null;

                // Sync UI
                document.getElementById('player-user').style.display = 'flex';
                GameState.players.forEach(p => {
                    if (p.id !== 'user') document.getElementById(`player-${p.id}`).style.display = 'flex';
                });

                UI.renderHands();
                UI.renderPlayedCards();
                Lobby.updateInGamePlayers();
                if (shouldShowEffect && GameState.lastMoveEffect) UI.showSpecialEffect(GameState.lastMoveEffect);
                if (GameState.showdown) UI.showGameOver(GameState.showdown);
                else UI.hideRoundResult();
                Game.updateTurnUI();
            }
        };

        const Lobby = {
            typeNumpad: function(val) {
                const inp = document.getElementById('room-id-input');
                if (val === 'DEL') {
                    inp.value = inp.value.slice(0, -1);
                } else {
                    if (inp.value.length < 6) inp.value += val;
                }
            },
            sanitizeRoomId: function() {
                const inp = document.getElementById('room-id-input');
                inp.value = inp.value.replace(/\D/g, '').slice(0, 6);
            },
            createRoom: function() {
                if (!Account.requireLogin()) return;
                const name = document.getElementById('player-name').value || 'Host';
                Presence.setName(name);
                const createButton = document.querySelector('#lobby-menu .primary');
                createButton.disabled = true;
                createButton.innerText = 'Đang tạo phòng...';
                Net.initPeer(true).then(({ peerId, roomId }) => {
                    Presence.send('room_created', roomId);
                    localStorage.setItem('tlmn_room', roomId);
                    localStorage.setItem('tlmn_myId', peerId);
                    document.getElementById('lobby-menu').style.display = 'none';
                    document.getElementById('lobby-room').style.display = 'block';
                    document.getElementById('display-room-id').innerText = roomId;
                    document.getElementById('in-game-room-id').innerText = `Phòng: ${roomId}`;
                    document.getElementById('btn-start-game').style.display = 'block';
                    document.getElementById('btn-add-bot').style.display = 'block';
                    document.getElementById('wait-msg').style.display = 'none';
                    Net.roomPlayers.push({ id: peerId, name: name, userId: Account.user.id, balance: Account.user.balance, isHost: true });
                    Lobby.updateRoomUI();
                }).catch(err => {
                    Net.destroyPeer();
                    alert(Net.getConnectionError(err));
                    createButton.disabled = false;
                    createButton.innerText = 'Tạo Phòng Mới';
                });
            },
            showJoin: function() {
                document.getElementById('lobby-menu').style.display = 'none';
                document.getElementById('lobby-join').style.display = 'block';
            },
            backToMenu: function() {
                document.getElementById('lobby-join').style.display = 'none';
                document.getElementById('lobby-menu').style.display = 'block';
                Lobby.showJoinError('');
            },
            showJoinError: function(message) {
                document.getElementById('join-status').innerText = message;
            },
            joinRoom: function() {
                if (!Account.requireLogin()) return;
                const id = document.getElementById('room-id-input').value;
                const name = document.getElementById('player-name').value || 'Player';
                Presence.setName(name);
                if (id.length !== 6) {
                    Lobby.showJoinError('Mã phòng phải có đủ 6 chữ số.');
                    return;
                }
                const joinButton = document.querySelector('#lobby-join .primary');
                joinButton.disabled = true;
                Lobby.showJoinError('Đang kết nối với chủ phòng...');
                
                let savedId = localStorage.getItem('tlmn_myId');
                let savedRoom = localStorage.getItem('tlmn_room');
                if (savedRoom !== id) {
                    savedId = null;
                }

                Net.initPeer(false, savedId).then(({ peerId }) => {
                    localStorage.setItem('tlmn_myId', peerId);
                    localStorage.setItem('tlmn_room', id);
                    Lobby.updateReconnectButton();
                    Net.joinRoom(id, name).then(() => {
                        Presence.send('room_joined', id);
                        document.getElementById('lobby-join').style.display = 'none';
                        document.getElementById('lobby-room').style.display = 'block';
                        document.getElementById('in-game-room-id').innerText = `Phòng: ${id}`;
                        document.getElementById('display-room-id').innerText = id;
                        joinButton.disabled = false;
                    });
                }).catch(err => {
                    Net.destroyPeer();
                    joinButton.disabled = false;
                    Lobby.showJoinError(Net.getConnectionError(err));
                });
            },
            updateRoomUI: function() {
                const list = document.getElementById('room-players');
                list.innerHTML = '';
                Net.roomPlayers.forEach((p, i) => {
                    const wallet = p.isBot ? 'Luyện tập' : `${Number(p.balance || 0).toLocaleString('vi-VN')} Xu`;
                    const role = p.isDisconnected ? '(Đang vào lại)' : (p.isSpectator ? '(Chờ ván sau)' : (p.isHost ? '(Host)' : ''));
                    list.innerHTML += `<div class="player-item"><span>${i+1}. ${p.name} ${role}</span><strong>${wallet}</strong></div>`;
                });
                Lobby.updateInGamePlayers();
            },
            updateInGamePlayers: function() {
                const label = document.getElementById('in-game-players');
                if (!label) return;
                const players = Net.roomPlayers.map(player => {
                    if (player.isDisconnected) return `${player.name} (đang vào lại)`;
                    if (player.isSpectator) return `${player.name} (chờ ván sau)`;
                    return player.isBot ? `${player.name} (luyện tập)` : `${player.name}: ${Number(player.balance || 0).toLocaleString('vi-VN')} Xu`;
                });
                label.innerText = players.length ? `Đang chơi: ${players.join(', ')}` : '';
            },
            updateReconnectButton: function() {
                const id = localStorage.getItem('tlmn_room');
                const button = document.getElementById('btn-reconnect');
                if (!id || !button) return;
                button.style.display = 'block';
                button.innerText = `Vào Lại Trận (Phòng ${id})`;
            },
            copyId: function() {
                const id = document.getElementById('display-room-id').innerText;
                const copied = function() {
                    alert("Đã sao chép mã phòng: " + id);
                };
                if (navigator.clipboard && window.isSecureContext) {
                    navigator.clipboard.writeText(id).then(copied).catch(function() {
                        Lobby.copyIdFallback(id, copied);
                    });
                    return;
                }
                Lobby.copyIdFallback(id, copied);
            },
            copyIdFallback: function(id, onSuccess) {
                const input = document.createElement('textarea');
                input.value = id;
                input.setAttribute('readonly', '');
                input.style.position = 'fixed';
                input.style.opacity = '0';
                document.body.appendChild(input);
                input.select();
                input.setSelectionRange(0, input.value.length);
                const copied = document.execCommand('copy');
                input.remove();
                if (copied) onSuccess();
                else alert('Không thể sao chép mã phòng. Hãy ghi lại mã này: ' + id);
            },
            addBot: function() {
                if (!Net.isHost) return;
                if (Net.roomPlayers.length >= 4) {
                    alert("Phòng đã đầy 4 người!");
                    return;
                }
                let rName = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
                let rNum = Math.floor(Math.random() * 90 + 10);
                const botCount = Net.roomPlayers.filter(player => player.isBot).length;
                const profile = BOT_PROFILES[botCount % BOT_PROFILES.length];
                Net.roomPlayers.push({ id: 'bot_' + Math.random().toString(36).substring(2), name: `${rName}.${rNum} (Máy)`, isHost: false, isBot: true, emotion: profile.emotion, style: profile.style, botTag: profile.label });
                Lobby.updateRoomUI();
                Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
            },
            startGame: async function() {
                if (Net.isHost && Net.roomPlayers.length === 1) {
                    while (Net.roomPlayers.length < 4) Lobby.addBot();
                }
                if (!Net.isHost) return;
                GameState.roundPlayerIds = Net.getActiveRoomPlayers().map(player => player.id);
                const hasBot = Net.roomPlayers.some(player => player.isBot);
                const startButton = document.getElementById('btn-start-game');
                try {
                    if (!hasBot) {
                        startButton.disabled = true;
                        document.getElementById('wait-msg').style.display = 'block';
                        document.getElementById('wait-msg').innerText = 'Đang kiểm tra Xu của người chơi...';
                        const match = await WalletGame.createForRoom();
                        Net.broadcast({ type: 'MATCH_STARTED', matchId: match.id, stake: match.stake });
                    } else {
                        WalletGame.clear();
                    }
                } catch (error) {
                    GameState.roundPlayerIds = [];
                    startButton.disabled = false;
                    document.getElementById('wait-msg').style.display = 'block';
                    document.getElementById('wait-msg').innerText = error.message;
                    return;
                }
                Presence.send('game_started', document.getElementById('display-room-id').innerText);
                document.getElementById('lobby').style.display = 'none';
                Game.initGame();
            },
            reconnect: function() {
                const id = localStorage.getItem('tlmn_room');
                if (id) {
                    Lobby.showJoin();
                    document.getElementById('room-id-input').value = id;
                    Lobby.joinRoom();
                }
            },
            leaveRoom: function() {
                const roomId = localStorage.getItem('tlmn_room') || document.getElementById('display-room-id').innerText;
                if (Net.isHost && Net.roomPlayers.length > 1) {
                    if (Net.isRoundInProgress()) {
                        alert('Không thể đổi Host khi ván đang diễn ra. Hãy rời sau khi hết ván để tránh làm hỏng ván và Xu.');
                        return;
                    }
                    if (Net.transferHost(roomId)) {
                        setTimeout(() => Lobby.finishLeaveRoom(), 300);
                        return;
                    }
                }
                const preserveReconnect = !Net.isHost && Net.isRoundInProgress();
                Lobby.finishLeaveRoom(preserveReconnect);
            },
            finishLeaveRoom: function(preserveReconnect = false) {
                clearInterval(GameState.turnTimer);
                clearTimeout(GameState.nextGameTimer);
                GameState.nextGameTimer = null;
                Net.destroyPeer();
                Chat.reset();
                WalletGame.clear();
                GameState.players = [];
                GameState.isGameActive = false;
                GameState.showdown = null;
                GameState.matchId = null;
                GameState.matchStake = 0;
                if (!preserveReconnect) {
                    localStorage.removeItem('tlmn_room');
                    localStorage.removeItem('tlmn_myId');
                }
                document.getElementById('game-over-overlay').style.display = 'none';
                document.getElementById('overlay').style.display = 'none';
                document.getElementById('lobby-room').style.display = 'none';
                document.getElementById('lobby-join').style.display = 'none';
                document.getElementById('lobby-menu').style.display = 'block';
                document.getElementById('lobby').style.display = 'flex';
                document.getElementById('in-game-room-id').innerText = 'Phòng: Offline';
                document.getElementById('in-game-players').innerText = '';
                if (preserveReconnect) Lobby.updateReconnectButton();
                else document.getElementById('btn-reconnect').style.display = 'none';
            }
        };

        document.addEventListener('DOMContentLoaded', () => Lobby.updateReconnectButton());

