/* ================= NETWORK MODULE ================= */
        const Net = {
            peer: null,
            conn: null, // If client
            connections: [], // If host
            isHost: false,
            myId: null,
            roomPlayers: [], // { id, name, isHost }
            
            initPeer: function(isHost, savedId = null) {
                return new Promise((resolve, reject) => {
                    // Generate random 5-digit ID for numpad simplicity or use saved ID
                    let id = isHost ? Math.floor(10000 + Math.random() * 90000).toString() : (savedId || null);
                    Net.peer = new Peer(id, {
                        config: {
                            'iceServers': [
                                { url: 'stun:stun.l.google.com:19302' },
                                { url: 'stun:stun1.l.google.com:19302' }
                            ]
                        }
                    });
                    
                    Net.peer.on('open', function(assignedId) {
                        Net.myId = assignedId;
                        Net.isHost = isHost;
                        resolve(assignedId);
                    });

                    Net.peer.on('error', function(err) {
                        reject(err);
                    });

                    if (isHost) {
                        Net.peer.on('connection', function(conn) {
                            conn.on('data', function(data) {
                                Net.handleHostData(conn, data);
                            });
                            conn.on('close', function() {
                                Net.connections = Net.connections.filter(c => c.peer !== conn.peer);
                                Net.roomPlayers = Net.roomPlayers.filter(p => p.id !== conn.peer);
                                Lobby.updateRoomUI();
                            });
                        });
                    }
                });
            },

            joinRoom: function(roomId, name) {
                return new Promise((resolve, reject) => {
                    Net.conn = Net.peer.connect(roomId);
                    Net.conn.on('open', function() {
                        Net.conn.send({ type: 'JOIN', name: name, id: Net.myId });
                        resolve();
                    });
                    Net.conn.on('data', function(data) {
                        Net.handleClientData(data);
                    });
                    Net.conn.on('error', function(err) {
                        reject(err);
                    });
                });
            },

            handleHostData: function(conn, data) {
                if (data.type === 'JOIN') {
                    // Check if reconnecting
                    let existingPlayer = GameState.isGameActive ? GameState.players.find(p => p.netId === data.id) : null;
                    if (existingPlayer) {
                        Net.connections = Net.connections.filter(c => c.peer !== data.id);
                        Net.connections.push(conn);
                        conn.send({ type: 'STATE_UPDATE', state: Net.buildStateForClient(data.id) });
                        return;
                    }
                    if (Net.roomPlayers.length >= 4) {
                        conn.send({ type: 'ERROR', msg: 'Phòng đã đầy!' });
                        return;
                    }
                    Net.connections.push(conn);
                    Net.roomPlayers.push({ id: data.id, name: data.name, isHost: false, isBot: false });
                    Lobby.updateRoomUI();
                    Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
                }
                else if (data.type === 'PLAY_CARD') {
                    // Client wants to play cards
                    let player = GameState.players.find(p => p.netId === data.id);
                    if (player && GameState.currentPlayerIndex === GameState.players.indexOf(player)) {
                        let cards = data.indices.map(i => player.hand[i]);
                        if (Logic.checkMove(cards, GameState.isFirstGameEver, GameState.lastPlayedCards.length === 0 && GameState.playedCardsHistory.size === 0)) {
                            Game.executeMove(player, cards, data.indices);
                        } else {
                            conn.send({ type: 'MOVE_REJECTED' });
                        }
                    }
                }
                else if (data.type === 'PASS_TURN') {
                    let player = GameState.players.find(p => p.netId === data.id);
                    if (player && GameState.currentPlayerIndex === GameState.players.indexOf(player)) {
                        Game.executePass(player);
                    }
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
                else if (data.type === 'MOVE_REJECTED') {
                    alert("Bài không hợp lệ!");
                    document.querySelectorAll('#hand-user .card.selected').forEach(e => e.classList.remove('selected'));
                }
            },

            broadcast: function(data) {
                Net.connections.forEach(conn => conn.send(data));
            },

            broadcastState: function() {
                if (!Net.isHost) return;
                // Host sends tailored state to each client to hide other hands
                Net.connections.forEach(conn => {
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
                    if (p.netId === clientId) {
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
                    isFirstGameEver: GameState.isFirstGameEver
                };
            },

            syncState: function(state) {
                // Client receives state and overwrites GameState
                GameState.players = state.players.map(p => {
                    // Reset all ids to empty first to avoid collision
                    p.id = '';
                    
                    if (p.netId === Net.myId) {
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
                if (myIdx !== -1 && myIdx !== 0) {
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

                // Sync UI
                document.getElementById('player-user').style.display = 'flex';
                GameState.players.forEach(p => {
                    if (p.id !== 'user') document.getElementById(`player-${p.id}`).style.display = 'flex';
                });

                // Update table
                const t = document.getElementById('played-cards');
                t.innerHTML = '';
                GameState.lastPlayedCards.forEach(c => {
                    let d = document.createElement('div');
                    d.className = `card ${c.isRed ? 'red' : 'black'}`;
                    d.innerHTML = `<div class="rank">${c.rank}</div><div class="suit">${c.suit}</div>`;
                    t.appendChild(d);
                });

                UI.renderHands();
                Game.updateTurnUI();
            }
        };

        const Lobby = {
            typeNumpad: function(val) {
                const inp = document.getElementById('room-id-input');
                if (val === 'DEL') {
                    inp.value = inp.value.slice(0, -1);
                } else {
                    if (inp.value.length < 5) inp.value += val;
                }
            },
            createRoom: function() {
                const name = document.getElementById('player-name').value || 'Host';
                Net.initPeer(true).then(id => {
                    document.getElementById('lobby-menu').style.display = 'none';
                    document.getElementById('lobby-room').style.display = 'block';
                    document.getElementById('display-room-id').innerText = id;
                    document.getElementById('in-game-room-id').innerText = `Phòng: ${id}`;
                    document.getElementById('btn-start-game').style.display = 'block';
                    document.getElementById('btn-add-bot').style.display = 'block';
                    document.getElementById('wait-msg').style.display = 'none';
                    Net.roomPlayers.push({ id: id, name: name, isHost: true });
                    Lobby.updateRoomUI();
                });
            },
            showJoin: function() {
                document.getElementById('lobby-menu').style.display = 'none';
                document.getElementById('lobby-join').style.display = 'block';
            },
            backToMenu: function() {
                document.getElementById('lobby-join').style.display = 'none';
                document.getElementById('lobby-menu').style.display = 'block';
            },
            joinRoom: function() {
                const id = document.getElementById('room-id-input').value.toUpperCase();
                const name = document.getElementById('player-name').value || 'Player';
                document.getElementById('join-status').innerText = 'Đang kết nối...';
                
                let savedId = localStorage.getItem('tlmn_myId');
                let savedRoom = localStorage.getItem('tlmn_room');
                if (savedRoom !== id) {
                    savedId = null;
                }

                Net.initPeer(false, savedId).then((myId) => {
                    localStorage.setItem('tlmn_myId', myId);
                    localStorage.setItem('tlmn_room', id);
                    Net.joinRoom(id, name).then(() => {
                        document.getElementById('lobby-join').style.display = 'none';
                        document.getElementById('lobby-room').style.display = 'block';
                        document.getElementById('in-game-room-id').innerText = `Phòng: ${id}`;
                        document.getElementById('display-room-id').innerText = id;
                    });
                }).catch(err => {
                    document.getElementById('join-status').innerText = 'Lỗi kết nối!';
                });
            },
            updateRoomUI: function() {
                const list = document.getElementById('room-players');
                list.innerHTML = '';
                Net.roomPlayers.forEach((p, i) => {
                    list.innerHTML += `<div class="player-item">${i+1}. ${p.name} ${p.isHost ? '(Host)' : ''}</div>`;
                });
            },
            copyId: function() {
                const id = document.getElementById('display-room-id').innerText;
                navigator.clipboard.writeText(id).then(() => {
                    alert("Đã sao chép mã phòng: " + id);
                }).catch(err => {
                    alert("Lỗi sao chép!");
                });
            },
            addBot: function() {
                if (!Net.isHost) return;
                if (Net.roomPlayers.length >= 4) {
                    alert("Phòng đã đầy 4 người!");
                    return;
                }
                let rName = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
                let rNum = Math.floor(Math.random() * 90 + 10);
                Net.roomPlayers.push({ id: 'bot_' + Math.random().toString(36).substring(2), name: `${rName}.${rNum} (Máy)`, isHost: false, isBot: true });
                Lobby.updateRoomUI();
                Net.broadcast({ type: 'ROOM_UPDATE', players: Net.roomPlayers });
            },
            startGame: function() {
                document.getElementById('lobby').style.display = 'none';
                Game.initGame();
            },
            reconnect: function() {
                const id = localStorage.getItem('tlmn_room');
                if (id) {
                    document.getElementById('room-id-input').value = id;
                    Lobby.joinRoom();
                }
            }
        };

        window.onload = function() {
            if (localStorage.getItem('tlmn_room') && localStorage.getItem('tlmn_myId')) {
                document.getElementById('btn-reconnect').style.display = 'block';
                document.getElementById('btn-reconnect').innerText = `Vào Lại Trận (Phòng ${localStorage.getItem('tlmn_room')})`;
            }
        };

        