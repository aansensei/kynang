const allowedOrigins = new Set(['https://aansensei.dev', 'http://localhost:8787']);
const eventLabels = {
    page_open: 'Mở game',
    name_updated: 'Đặt tên',
    room_created: 'Tạo phòng',
    room_joined: 'Vào phòng',
    game_started: 'Bắt đầu ván',
    page_closed: 'Rời game'
};

function getCorsHeaders(request) {
    const origin = request.headers.get('Origin');
    if (!origin || !allowedOrigins.has(origin)) return {};
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Vary': 'Origin'
    };
}

function json(request, body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...getCorsHeaders(request) }
    });
}

function isAllowedRequest(request) {
    const origin = request.headers.get('Origin');
    return origin && allowedOrigins.has(origin);
}

function cleanText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const startingBalance = 500000;
const adminLoginLimit = 5;
const adminLoginWindowMs = 15 * 60 * 1000;
const quizRewards = { easy: 10000, normal: 25000, hard: 50000, expert: 100000 };
let databaseReady = null;

function ensureDatabase(env) {
    if (databaseReady) return databaseReady;
    databaseReady = env.GAME_DB.batch([
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS game_sessions (session_id TEXT PRIMARY KEY, player_name TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, closed_at INTEGER, current_room TEXT, last_action TEXT NOT NULL)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS game_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, player_name TEXT NOT NULL, action TEXT NOT NULL, room_id TEXT, visit_id TEXT, occurred_at INTEGER NOT NULL)'),
        env.GAME_DB.prepare('CREATE INDEX IF NOT EXISTS game_events_occurred_at ON game_events (occurred_at DESC)'),
        env.GAME_DB.prepare('CREATE INDEX IF NOT EXISTS game_sessions_last_seen ON game_sessions (last_seen DESC)'),
        env.GAME_DB.prepare("CREATE UNIQUE INDEX IF NOT EXISTS game_events_page_open_visit ON game_events (visit_id) WHERE action = 'page_open'"),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 500000 CHECK (balance >= 0), created_at INTEGER NOT NULL, last_bailout_at INTEGER)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)'),
        env.GAME_DB.prepare('CREATE INDEX IF NOT EXISTS auth_sessions_user_id ON auth_sessions (user_id)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS wallet_ledger (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, amount INTEGER NOT NULL, balance_after INTEGER NOT NULL, reason TEXT NOT NULL, reference TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)'),
        env.GAME_DB.prepare('CREATE INDEX IF NOT EXISTS wallet_ledger_user_created ON wallet_ledger (user_id, created_at DESC)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS quiz_challenges (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, difficulty TEXT NOT NULL, question TEXT NOT NULL, answer INTEGER NOT NULL, reward INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, solved_at INTEGER)'),
        env.GAME_DB.prepare('CREATE INDEX IF NOT EXISTS quiz_challenges_user_id ON quiz_challenges (user_id, created_at DESC)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS quiz_claims (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, difficulty TEXT NOT NULL, claim_day TEXT NOT NULL, claimed_at INTEGER NOT NULL, PRIMARY KEY (user_id, difficulty, claim_day))'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS game_matches (id TEXT PRIMARY KEY, host_user_id TEXT NOT NULL REFERENCES users(id), room_id TEXT NOT NULL, stake INTEGER NOT NULL CHECK (stake >= 5000), player_count INTEGER NOT NULL CHECK (player_count BETWEEN 2 AND 4), status TEXT NOT NULL, proposal_json TEXT, created_at INTEGER NOT NULL, proposed_at INTEGER, settled_at INTEGER)'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS game_match_players (match_id TEXT NOT NULL REFERENCES game_matches(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), username TEXT NOT NULL, PRIMARY KEY (match_id, user_id))'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS game_match_confirmations (match_id TEXT NOT NULL REFERENCES game_matches(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), confirmed_at INTEGER NOT NULL, PRIMARY KEY (match_id, user_id))'),
        env.GAME_DB.prepare('CREATE TABLE IF NOT EXISTS admin_login_attempts (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_start INTEGER NOT NULL)')
    ]).catch(error => {
        databaseReady = null;
        throw error;
    });
    return databaseReady;
}

function bytesToHex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return toBase64Url(bytes);
}

async function sha256(value) {
    return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(value))));
}

async function hashPassword(password, salt) {
    return sha256(`${salt}:${password}`);
}

function cleanUsername(value) {
    const username = cleanText(value, 20);
    return /^[a-zA-Z0-9_]{3,20}$/.test(username) ? username : '';
}

function todayKey() {
    return new Date().toISOString().slice(0, 10);
}

function toBase64Url(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64Url(value) {
    const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
    return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

async function sign(value, secret) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}

async function createAdminToken(secret) {
    const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ exp: Date.now() + 8 * 60 * 60 * 1000 })));
    return `${payload}.${toBase64Url(await sign(payload, secret))}`;
}

async function isAdmin(request, secret) {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/, '');
    if (!token || !secret) return false;
    const [payload, suppliedSignature] = token.split('.');
    if (!payload || !suppliedSignature) return false;
    const expectedSignature = toBase64Url(await sign(payload, secret));
    if (suppliedSignature !== expectedSignature) return false;
    try {
        return JSON.parse(new TextDecoder().decode(fromBase64Url(payload))).exp > Date.now();
    } catch { return false; }
}

async function readJson(request) {
    try { return await request.json(); } catch { return null; }
}

async function createSession(env, userId) {
    const token = randomToken();
    const now = Date.now();
    await env.GAME_DB.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
        .bind(await sha256(token), userId, now + 30 * 24 * 60 * 60 * 1000, now).run();
    return token;
}

async function getAuthenticatedUser(request, env) {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/, '');
    if (!token) return null;
    const now = Date.now();
    const result = await env.GAME_DB.prepare(`SELECT users.id, users.username, users.balance, users.last_bailout_at AS lastBailoutAt
        FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
        WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > ?`).bind(await sha256(token), now).first();
    return result || null;
}

async function requireAuthenticatedUser(request, env) {
    if (!isAllowedRequest(request)) return { error: json(request, { error: 'Origin not allowed' }, 403) };
    const user = await getAuthenticatedUser(request, env);
    if (!user) return { error: json(request, { error: 'Vui lòng đăng nhập.' }, 401) };
    return { user };
}

async function grantBailoutIfEligible(env, user) {
    const now = Date.now();
    if (user.balance !== 0 || (user.lastBailoutAt && now - user.lastBailoutAt < 24 * 60 * 60 * 1000)) return { user, rescued: false };
    const balance = 50000;
    await env.GAME_DB.batch([
        env.GAME_DB.prepare('UPDATE users SET balance = ?, last_bailout_at = ? WHERE id = ? AND balance = 0').bind(balance, now, user.id),
        env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), user.id, balance, balance, 'MoxumxueBank cứu trợ hết Xu', `bailout:${user.id}:${todayKey()}`, now)
    ]);
    return { user: { ...user, balance }, rescued: true };
}

function createQuiz(difficulty) {
    const number = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    if (difficulty === 'easy') {
        const first = number(20, 99);
        const second = number(5, first);
        return Math.random() < 0.5
            ? { question: `${first} + ${second} = ?`, answer: first + second }
            : { question: `${first} − ${second} = ?`, answer: first - second };
    }
    if (difficulty === 'normal') {
        const first = number(6, 19);
        const second = number(3, 12);
        return { question: `${first} × ${second} = ?`, answer: first * second };
    }
    if (difficulty === 'hard') {
        const first = number(12, 29);
        const second = number(4, 15);
        const third = number(20, 99);
        return { question: `(${first} × ${second}) + ${third} = ?`, answer: first * second + third };
    }
    const divisor = number(3, 12);
    const quotient = number(12, 45);
    const addend = number(10, 99);
    return { question: `(${divisor * quotient} ÷ ${divisor}) + ${addend} = ?`, answer: quotient + addend };
}

async function handleRegister(request, env) {
    if (!isAllowedRequest(request)) return json(request, { error: 'Origin not allowed' }, 403);
    const body = await readJson(request);
    const username = cleanUsername(body?.username);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username) return json(request, { error: 'Tên đăng nhập gồm 3 đến 20 ký tự, chỉ dùng chữ, số hoặc dấu gạch dưới.' }, 400);
    if (password.length < 6 || password.length > 128) return json(request, { error: 'Mật khẩu cần từ 6 đến 128 ký tự.' }, 400);

    const userId = crypto.randomUUID();
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const now = Date.now();
    try {
        const existing = await env.GAME_DB.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
        if (existing) return json(request, { error: 'Tên đăng nhập đã được sử dụng.' }, 409);
        const passwordHash = await hashPassword(password, salt);
        await env.GAME_DB.prepare('INSERT INTO users (id, username, password_salt, password_hash, balance, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(userId, username, salt, passwordHash, startingBalance, now).run();
        await env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), userId, startingBalance, startingBalance, 'Tặng Xu tài khoản mới', `welcome:${userId}`, now).run();
    } catch (error) {
        if (/unique constraint/i.test(String(error?.message || ''))) return json(request, { error: 'Tên đăng nhập đã được sử dụng.' }, 409);
        return json(request, { error: 'Không thể tạo tài khoản ngay bây giờ. Hãy thử lại sau ít giây.' }, 503);
    }
    const token = await createSession(env, userId);
    return json(request, { token, user: { id: userId, username, balance: startingBalance } }, 201);
}

async function handleLogin(request, env) {
    if (!isAllowedRequest(request)) return json(request, { error: 'Origin not allowed' }, 403);
    const body = await readJson(request);
    const username = cleanUsername(body?.username);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username || !password) return json(request, { error: 'Nhập tên đăng nhập và mật khẩu.' }, 400);
    const user = await env.GAME_DB.prepare('SELECT id, username, password_salt, password_hash, balance FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
    if (!user || (await hashPassword(password, user.password_salt)) !== user.password_hash) return json(request, { error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, 401);
    const token = await createSession(env, user.id);
    return json(request, { token, user: { id: user.id, username: user.username, balance: user.balance } });
}

async function handleLogout(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/, '');
    await env.GAME_DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json(request, { ok: true });
}

async function handleWallet(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const entries = await env.GAME_DB.prepare('SELECT amount, balance_after AS balanceAfter, reason, created_at AS createdAt FROM wallet_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').bind(authenticated.user.id).all();
    return json(request, { user: authenticated.user, entries: entries.results });
}

async function handleMe(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const result = await grantBailoutIfEligible(env, authenticated.user);
    return json(request, { user: result.user, rescued: result.rescued });
}

async function handleQuizCreate(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const body = await readJson(request);
    const difficulty = typeof body?.difficulty === 'string' ? body.difficulty : '';
    if (!quizRewards[difficulty]) return json(request, { error: 'Độ khó không hợp lệ.' }, 400);
    const claimed = await env.GAME_DB.prepare('SELECT 1 FROM quiz_claims WHERE user_id = ? AND difficulty = ? AND claim_day = ?').bind(authenticated.user.id, difficulty, todayKey()).first();
    if (claimed) return json(request, { error: 'Hôm nay bạn đã nhận thưởng mức này.' }, 409);
    const quiz = createQuiz(difficulty);
    const id = crypto.randomUUID();
    const now = Date.now();
    await env.GAME_DB.prepare('INSERT INTO quiz_challenges (id, user_id, difficulty, question, answer, reward, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, authenticated.user.id, difficulty, quiz.question, quiz.answer, quizRewards[difficulty], now + 10 * 60 * 1000, now).run();
    return json(request, { id, question: quiz.question, reward: quizRewards[difficulty], expiresAt: now + 10 * 60 * 1000 });
}

async function handleQuizAnswer(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const body = await readJson(request);
    const id = typeof body?.id === 'string' ? body.id : '';
    const answer = Number(body?.answer);
    if (!/^[a-f0-9-]{36}$/.test(id) || !Number.isInteger(answer)) return json(request, { error: 'Câu trả lời không hợp lệ.' }, 400);
    const now = Date.now();
    const challenge = await env.GAME_DB.prepare('SELECT id, difficulty, answer, reward, expires_at, solved_at FROM quiz_challenges WHERE id = ? AND user_id = ?').bind(id, authenticated.user.id).first();
    if (!challenge || challenge.solved_at || challenge.expires_at < now) return json(request, { error: 'Câu hỏi đã hết hạn hoặc đã dùng.' }, 409);
    if (answer !== challenge.answer) return json(request, { ok: false, error: 'Chưa đúng, hãy thử lại.' }, 400);
    const balanceAfter = authenticated.user.balance + challenge.reward;
    try {
        await env.GAME_DB.batch([
            env.GAME_DB.prepare('INSERT INTO quiz_claims (user_id, difficulty, claim_day, claimed_at) VALUES (?, ?, ?, ?)')
                .bind(authenticated.user.id, challenge.difficulty, todayKey(), now),
            env.GAME_DB.prepare('UPDATE users SET balance = ? WHERE id = ?').bind(balanceAfter, authenticated.user.id),
            env.GAME_DB.prepare('UPDATE quiz_challenges SET solved_at = ? WHERE id = ? AND solved_at IS NULL').bind(now, id),
            env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .bind(crypto.randomUUID(), authenticated.user.id, challenge.reward, balanceAfter, `MoxumxueBank Free Money ${challenge.difficulty}`, `quiz:${id}`, now)
        ]);
    } catch {
        return json(request, { error: 'Hôm nay bạn đã nhận thưởng mức này.' }, 409);
    }
    return json(request, { ok: true, reward: challenge.reward, balance: balanceAfter });
}

async function handleCreateMatch(request, env) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated.error;
    const body = await readJson(request);
    const roomId = /^\d{6}$/.test(body?.roomId || '') ? body.roomId : '';
    const stake = Number(body?.stake);
    const playerIds = Array.isArray(body?.playerIds) ? [...new Set(body.playerIds.filter(id => typeof id === 'string'))] : [];
    if (!roomId || !Number.isInteger(stake) || stake < 5000 || stake > 100000 || stake % 5000 !== 0) return json(request, { error: 'Mức bàn không hợp lệ.' }, 400);
    if (playerIds.length < 2 || playerIds.length > 4 || !playerIds.includes(authenticated.user.id)) return json(request, { error: 'Người chơi không hợp lệ.' }, 400);
    const players = [];
    for (const userId of playerIds) {
        const player = await env.GAME_DB.prepare('SELECT id, username, balance FROM users WHERE id = ?').bind(userId).first();
        if (!player || player.balance < stake * 10) return json(request, { error: 'Mỗi người cần ít nhất 10 lần tiền bàn để vào ván Xu.' }, 409);
        players.push(player);
    }
    const id = crypto.randomUUID();
    const now = Date.now();
    await env.GAME_DB.batch([
        env.GAME_DB.prepare('INSERT INTO game_matches (id, host_user_id, room_id, stake, player_count, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(id, authenticated.user.id, roomId, stake, players.length, 'active', now),
        ...players.map(player => env.GAME_DB.prepare('INSERT INTO game_match_players (match_id, user_id, username) VALUES (?, ?, ?)').bind(id, player.id, player.username))
    ]);
    return json(request, { id, stake, players: players.map(player => ({ id: player.id, username: player.username })) }, 201);
}

async function getMatchForUser(request, env, matchId) {
    const authenticated = await requireAuthenticatedUser(request, env);
    if (authenticated.error) return authenticated;
    const match = await env.GAME_DB.prepare('SELECT id, host_user_id, stake, player_count, status, proposal_json FROM game_matches WHERE id = ?').bind(matchId).first();
    if (!match) return { error: json(request, { error: 'Không tìm thấy ván Xu.' }, 404) };
    const player = await env.GAME_DB.prepare('SELECT 1 FROM game_match_players WHERE match_id = ? AND user_id = ?').bind(matchId, authenticated.user.id).first();
    if (!player) return { error: json(request, { error: 'Bạn không thuộc ván này.' }, 403) };
    return { user: authenticated.user, match };
}

function calculateMatchPayouts(match, ranks, dut3, instantWin) {
    const payouts = new Map();
    const details = new Map();
    const rates = { heo_den: 10, heo_do: 20, tuquy: 40, '3thong': 20, '4thong': 60, '3bich': 10 };
    const labels = { heo_den: 'Thúi heo đen', heo_do: 'Thúi heo đỏ', tuquy: 'Thúi tứ quý', '3thong': 'Thúi 3 đôi thông', '4thong': 'Thúi 4 đôi thông', '3bich': 'Thúi 3 Bích' };
    ranks.forEach(row => {
        payouts.set(row.userId, 0);
        details.set(row.userId, []);
    });
    const winner = ranks.find(row => row.rank === 1);
    ranks.filter(row => row.rank !== 1).forEach(row => {
        if (instantWin) {
            const loss = match.stake * 26;
            payouts.set(row.userId, -loss);
            payouts.set(winner.userId, payouts.get(winner.userId) + loss);
            details.get(row.userId).push(`Đền tới trắng: -${loss.toLocaleString('vi-VN')} Xu`);
            details.get(winner.userId).push(`Ăn tới trắng: +${loss.toLocaleString('vi-VN')} Xu`);
            return;
        }
        let loss = row.remainingCards * match.stake;
        details.get(row.userId).push(`Còn ${row.remainingCards} lá: -${loss.toLocaleString('vi-VN')} Xu`);
        row.penalties.forEach(type => {
            const penalty = rates[type] * match.stake;
            loss += penalty;
            details.get(row.userId).push(`${labels[type]}: -${penalty.toLocaleString('vi-VN')} Xu`);
        });
        if (row.isCong) {
            loss *= 2;
            details.get(row.userId).push('Cóng: x2 tổng tiền đền');
        }
        if (dut3) {
            loss *= 2;
            details.get(row.userId).push('Đút 3 Bích: x2 tổng tiền đền');
        }
        payouts.set(row.userId, -loss);
        payouts.set(winner.userId, payouts.get(winner.userId) + loss);
        details.get(winner.userId).push(`Ăn ${dut3 ? 'Đút 3 Bích' : 'bài'}: +${loss.toLocaleString('vi-VN')} Xu`);
    });
    return ranks.map(row => ({ userId: row.userId, amount: payouts.get(row.userId), rank: row.rank, remainingCards: row.remainingCards, penalties: row.penalties, details: details.get(row.userId) }));
}

async function handleProposeMatch(request, env, matchId) {
    const context = await getMatchForUser(request, env, matchId);
    if (context.error) return context.error;
    if (context.match.host_user_id !== context.user.id || context.match.status !== 'active') return json(request, { error: 'Không thể chốt ván này.' }, 409);
    const body = await readJson(request);
    const validPenalties = new Set(['heo_den', 'heo_do', 'tuquy', '3thong', '4thong', '3bich']);
    const ranks = Array.isArray(body?.ranks) ? body.ranks.map(row => ({
        userId: typeof row?.userId === 'string' ? row.userId : '',
        rank: Number(row?.rank),
        remainingCards: Number(row?.remainingCards),
        penalties: Array.isArray(row?.penalties) ? row.penalties : [],
        isCong: row?.isCong === true
    })) : [];
    const players = await env.GAME_DB.prepare('SELECT user_id AS userId FROM game_match_players WHERE match_id = ?').bind(matchId).all();
    const playerIds = new Set(players.results.map(player => player.userId));
    const validRanks = ranks.length === context.match.player_count && new Set(ranks.map(row => row.userId)).size === ranks.length && ranks.every(row => playerIds.has(row.userId) && Number.isInteger(row.rank) && row.rank >= 1 && row.rank <= ranks.length && Number.isInteger(row.remainingCards) && row.remainingCards >= 0 && row.remainingCards <= 13 && row.penalties.length <= 13 && row.penalties.every(penalty => validPenalties.has(penalty))) && new Set(ranks.map(row => row.rank)).size === ranks.length;
    if (!validRanks) return json(request, { error: 'Xếp hạng không hợp lệ.' }, 400);
    const instantWin = body?.instantWin === true;
    const payouts = calculateMatchPayouts(context.match, ranks, body?.dut3 === true, instantWin);
    const proposal = JSON.stringify({ payouts, dut3: body?.dut3 === true, instantWin });
    const now = Date.now();
    await env.GAME_DB.batch([
        env.GAME_DB.prepare("UPDATE game_matches SET status = 'proposed', proposal_json = ?, proposed_at = ? WHERE id = ?").bind(proposal, now, matchId),
        env.GAME_DB.prepare('DELETE FROM game_match_confirmations WHERE match_id = ?').bind(matchId)
    ]);
    return json(request, { payouts, dut3: body?.dut3 === true, instantWin, stake: context.match.stake });
}

async function handleSettleChopRound(request, env, matchId) {
    const context = await getMatchForUser(request, env, matchId);
    if (context.error) return context.error;
    if (context.match.host_user_id !== context.user.id || context.match.status !== 'active') return json(request, { error: 'Không thể tính vòng chặt này.' }, 409);
    const body = await readJson(request);
    const roundId = typeof body?.roundId === 'string' && /^[a-f0-9-]{36}$/.test(body.roundId) ? body.roundId : '';
    const events = Array.isArray(body?.events) ? body.events.map(event => ({
        chopperId: typeof event?.chopperId === 'string' ? event.chopperId : '',
        targetId: typeof event?.targetId === 'string' ? event.targetId : '',
        targetPenalties: Array.isArray(event?.targetPenalties) ? event.targetPenalties : [],
        chopperPenalty: typeof event?.chopperPenalty === 'string' ? event.chopperPenalty : ''
    })) : [];
    const chopRates = { heo_den: 10, heo_do: 20, tuquy: 40, '3thong': 20, '4thong': 60 };
    if (!roundId || !events.length || events.length > 8 || events.some(event => !/^[a-f0-9-]{36}$/.test(event.chopperId) || !/^[a-f0-9-]{36}$/.test(event.targetId) || event.chopperId === event.targetId || !event.targetPenalties.length || event.targetPenalties.length > 2 || !event.targetPenalties.every(penalty => Object.hasOwn(chopRates, penalty)) || !Object.hasOwn(chopRates, event.chopperPenalty))) {
        return json(request, { error: 'Dữ liệu chặt không hợp lệ.' }, 400);
    }
    const players = await env.GAME_DB.prepare('SELECT user_id AS userId FROM game_match_players WHERE match_id = ?').bind(matchId).all();
    const playerIds = new Set(players.results.map(player => player.userId));
    if (events.some(event => !playerIds.has(event.chopperId) || !playerIds.has(event.targetId))) return json(request, { error: 'Người chặt không thuộc ván này.' }, 400);

    const firstEvent = events[0];
    const lastEvent = events[events.length - 1];
    const chainPenalties = [...firstEvent.targetPenalties, ...events.slice(0, -1).map(event => event.chopperPenalty)];
    const amount = chainPenalties.reduce((total, penalty) => total + chopRates[penalty] * context.match.stake, 0);
    const deltas = new Map([
        [lastEvent.targetId, -amount],
        [lastEvent.chopperId, amount]
    ]);
    const changedIds = [...deltas.keys()];
    const users = new Map();
    for (const userId of changedIds) {
        const user = await env.GAME_DB.prepare('SELECT id, balance FROM users WHERE id = ?').bind(userId).first();
        if (!user || user.balance + deltas.get(userId) < 0) return json(request, { error: 'Một người chơi không đủ Xu để tính vòng chặt.' }, 409);
        users.set(userId, user);
    }

    const reference = `chop-round:${matchId}:${roundId}`;
    const alreadySettled = await env.GAME_DB.prepare('SELECT 1 FROM wallet_ledger WHERE reference = ? LIMIT 1').bind(`${reference}:${changedIds[0]}`).first();
    if (alreadySettled) return json(request, { settled: true, balances: changedIds.map(userId => ({ userId, balance: users.get(userId).balance })), chop: { amount } });

    const now = Date.now();
    const statements = [];
    changedIds.forEach(userId => {
        const user = users.get(userId);
        const amount = deltas.get(userId);
        const balanceAfter = user.balance + amount;
        statements.push(env.GAME_DB.prepare('UPDATE users SET balance = ? WHERE id = ?').bind(balanceAfter, userId));
        statements.push(env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), userId, amount, balanceAfter, 'Chặt trong ván Tiến Lên', `${reference}:${userId}`, now));
    });
    try {
        await env.GAME_DB.batch(statements);
    } catch (error) {
        if (/unique constraint/i.test(String(error?.message || ''))) {
            const balances = [];
            for (const userId of changedIds) {
                const user = await env.GAME_DB.prepare('SELECT id, balance FROM users WHERE id = ?').bind(userId).first();
                if (user) balances.push({ userId, balance: user.balance });
            }
            return json(request, { settled: true, balances });
        }
        return json(request, { error: 'Không thể tính Xu vòng chặt.' }, 503);
    }
    return json(request, { settled: true, balances: changedIds.map(userId => ({ userId, balance: users.get(userId).balance + deltas.get(userId) })), chop: { amount } });
}

async function handleConfirmMatch(request, env, matchId) {
    const context = await getMatchForUser(request, env, matchId);
    if (context.error) return context.error;
    if (context.match.status !== 'proposed' || !context.match.proposal_json) return json(request, { error: 'Ván chưa có kết quả để xác nhận.' }, 409);
    const now = Date.now();
    await env.GAME_DB.prepare('INSERT OR IGNORE INTO game_match_confirmations (match_id, user_id, confirmed_at) VALUES (?, ?, ?)').bind(matchId, context.user.id, now).run();
    const confirmations = await env.GAME_DB.prepare('SELECT COUNT(*) AS count FROM game_match_confirmations WHERE match_id = ?').bind(matchId).first();
    if (confirmations.count < context.match.player_count) return json(request, { settled: false, waitingFor: context.match.player_count - confirmations.count });
    const lock = await env.GAME_DB.prepare("UPDATE game_matches SET status = 'settling' WHERE id = ? AND status = 'proposed'").bind(matchId).run();
    if (!lock.meta.changes) return json(request, { settled: false, waitingFor: 0 });
    const proposal = JSON.parse(context.match.proposal_json);
    const users = new Map();
    for (const payout of proposal.payouts) {
        const user = await env.GAME_DB.prepare('SELECT id, balance FROM users WHERE id = ?').bind(payout.userId).first();
        if (!user || user.balance + payout.amount < 0) {
            await env.GAME_DB.prepare("UPDATE game_matches SET status = 'cancelled' WHERE id = ?").bind(matchId).run();
            return json(request, { error: 'Một người chơi không đủ Xu để chốt ván.' }, 409);
        }
        users.set(user.id, user);
    }
    const statements = [];
    proposal.payouts.forEach(payout => {
        const user = users.get(payout.userId);
        const balanceAfter = user.balance + payout.amount;
        statements.push(env.GAME_DB.prepare('UPDATE users SET balance = ? WHERE id = ?').bind(balanceAfter, user.id));
        statements.push(env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), user.id, payout.amount, balanceAfter, 'Kết quả ván Tiến Lên', `match:${matchId}:${user.id}`, now));
    });
    statements.push(env.GAME_DB.prepare("UPDATE game_matches SET status = 'settled', settled_at = ? WHERE id = ?").bind(now, matchId));
    await env.GAME_DB.batch(statements);
    return json(request, { settled: true, payouts: proposal.payouts });
}

async function handleReadMatch(request, env, matchId) {
    const context = await getMatchForUser(request, env, matchId);
    if (context.error) return context.error;
    const proposal = context.match.proposal_json ? JSON.parse(context.match.proposal_json) : null;
    return json(request, { status: context.match.status, payouts: proposal?.payouts || [] });
}

async function handleTurn(request, env) {
    if (!isAllowedRequest(request)) return json(request, { error: 'Origin not allowed' }, 403);
    const upstream = await fetch(`https://kynang.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_TURN_API_KEY)}`);
    if (!upstream.ok) return json(request, { error: 'Không thể lấy máy chủ kết nối.' }, 502);
    return new Response(upstream.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=300', ...getCorsHeaders(request) } });
}

async function handlePresence(request, env) {
    if (!isAllowedRequest(request)) return json(request, { error: 'Origin not allowed' }, 403);
    const body = await readJson(request);
    if (!body || !/^[a-zA-Z0-9-]{8,80}$/.test(body.sessionId || '')) return json(request, { error: 'Dữ liệu phiên không hợp lệ.' }, 400);
    const action = eventLabels[body.action] ? body.action : 'heartbeat';
    const name = cleanText(body.name, 24) || 'Khách';
    const roomId = /^\d{6}$/.test(body.roomId || '') ? body.roomId : null;
    const visitId = /^[a-zA-Z0-9-]{8,80}$/.test(body.visitId || '') ? body.visitId : null;
    const now = Date.now();
    const closedAt = action === 'page_closed' ? now : null;

    await env.GAME_DB.prepare(`INSERT INTO game_sessions (session_id, player_name, first_seen, last_seen, closed_at, current_room, last_action)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET player_name = excluded.player_name, last_seen = excluded.last_seen, closed_at = excluded.closed_at, current_room = excluded.current_room, last_action = excluded.last_action`)
        .bind(body.sessionId, name, now, now, closedAt, roomId, action).run();

    if (eventLabels[action]) {
        await env.GAME_DB.prepare('INSERT OR IGNORE INTO game_events (session_id, player_name, action, room_id, visit_id, occurred_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(body.sessionId, name, action, roomId, action === 'page_open' ? visitId : null, now).run();
    }
    return json(request, { ok: true });
}

async function handleAdminLogin(request, env) {
    if (!isAllowedRequest(request)) return json(request, { error: 'Origin not allowed' }, 403);
    const body = await readJson(request);
    // Every attempt is counted before the password check, so parallel requests cannot exceed the limit
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const now = Date.now();
    const { attempts } = await env.GAME_DB.prepare(`INSERT INTO admin_login_attempts (ip, attempts, window_start) VALUES (?1, 1, ?2)
        ON CONFLICT(ip) DO UPDATE SET
            attempts = CASE WHEN window_start <= ?3 THEN 1 ELSE attempts + 1 END,
            window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
        RETURNING attempts`).bind(ip, now, now - adminLoginWindowMs).first();
    if (attempts > adminLoginLimit) return json(request, { error: 'Sai quá nhiều lần. Thử lại sau 15 phút.' }, 429);
    if (!env.ADMIN_PASSWORD || !body || body.password !== env.ADMIN_PASSWORD) return json(request, { error: 'Mật khẩu không đúng.' }, 401);
    await env.GAME_DB.prepare('DELETE FROM admin_login_attempts WHERE ip = ?').bind(ip).run();
    return json(request, { token: await createAdminToken(env.ADMIN_PASSWORD) });
}

async function requireAdmin(request, env) {
    if (!isAllowedRequest(request) || !(await isAdmin(request, env.ADMIN_PASSWORD))) {
        return { error: json(request, { error: 'Không được phép.' }, 401) };
    }
    return {};
}

async function handleAdmin(request, env, path) {
    const access = await requireAdmin(request, env);
    if (access.error) return access.error;
    const onlineAfter = Date.now() - 120000;
    if (path === '/admin/stats') {
        const [online, visits, visitors] = await env.GAME_DB.batch([
            env.GAME_DB.prepare('SELECT COUNT(*) AS count FROM game_sessions WHERE closed_at IS NULL AND last_seen >= ?').bind(onlineAfter),
            env.GAME_DB.prepare("SELECT COUNT(*) AS count FROM game_events WHERE action = 'page_open'"),
            env.GAME_DB.prepare('SELECT COUNT(*) AS count FROM game_sessions')
        ]);
        return json(request, { onlineCount: online.results[0].count, visitCount: visits.results[0].count, visitorCount: visitors.results[0].count });
    }
    if (path === '/admin/visitors') {
        const result = await env.GAME_DB.prepare('SELECT session_id AS deviceId, player_name AS name, last_seen AS lastSeen, current_room AS roomId, closed_at IS NULL AND last_seen >= ? AS online FROM game_sessions ORDER BY last_seen DESC LIMIT 100').bind(onlineAfter).all();
        return json(request, result.results);
    }
    const result = await env.GAME_DB.prepare('SELECT session_id AS deviceId, player_name AS name, action, room_id AS roomId, occurred_at AS occurredAt FROM game_events ORDER BY occurred_at DESC LIMIT 100').all();
    return json(request, result.results.map(event => ({ ...event, action: eventLabels[event.action] || event.action })));
}

async function handleAdminAccounts(request, env) {
    const access = await requireAdmin(request, env);
    if (access.error) return access.error;
    const result = await env.GAME_DB.prepare('SELECT id, username, balance, created_at AS createdAt FROM users ORDER BY created_at DESC LIMIT 200').all();
    return json(request, result.results);
}

async function handleAdminCredit(request, env, userId) {
    const access = await requireAdmin(request, env);
    if (access.error) return access.error;
    const body = await readJson(request);
    const amount = body?.amount;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000000) return json(request, { error: 'Số Xu phải từ 1 đến 1.000.000.000.' }, 400);
    const user = await env.GAME_DB.prepare('SELECT id, balance FROM users WHERE id = ?').bind(userId).first();
    if (!user) return json(request, { error: 'Không tìm thấy tài khoản.' }, 404);
    const balance = user.balance + amount;
    const now = Date.now();
    await env.GAME_DB.batch([
        env.GAME_DB.prepare('UPDATE users SET balance = ? WHERE id = ?').bind(balance, userId),
        env.GAME_DB.prepare('INSERT INTO wallet_ledger (id, user_id, amount, balance_after, reason, reference, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(crypto.randomUUID(), userId, amount, balance, 'Quản trị cấp Xu', `admin-credit:${crypto.randomUUID()}`, now)
    ]);
    return json(request, { ok: true, balance });
}

async function handleAdminPasswordReset(request, env, userId) {
    const access = await requireAdmin(request, env);
    if (access.error) return access.error;
    const body = await readJson(request);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 128) return json(request, { error: 'Mật khẩu cần từ 6 đến 128 ký tự.' }, 400);
    const user = await env.GAME_DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (!user) return json(request, { error: 'Không tìm thấy tài khoản.' }, 404);
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
    const passwordHash = await hashPassword(password, salt);
    await env.GAME_DB.batch([
        env.GAME_DB.prepare('UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?').bind(salt, passwordHash, userId),
        env.GAME_DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(userId)
    ]);
    return json(request, { ok: true });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'OPTIONS') return isAllowedRequest(request) ? new Response(null, { status: 204, headers: getCorsHeaders(request) }) : new Response(null, { status: 403 });
        if (url.pathname !== '/turn') {
            try {
                await ensureDatabase(env);
            } catch {
                return json(request, { error: 'Không thể chuẩn bị dữ liệu game. Kiểm tra binding GAME_DB.' }, 503);
            }
        }
        if (url.pathname === '/turn' && request.method === 'GET') return handleTurn(request, env);
        if (url.pathname === '/auth/register' && request.method === 'POST') return handleRegister(request, env);
        if (url.pathname === '/auth/login' && request.method === 'POST') return handleLogin(request, env);
        if (url.pathname === '/auth/logout' && request.method === 'POST') return handleLogout(request, env);
        if (url.pathname === '/auth/me' && request.method === 'GET') return handleMe(request, env);
        if (url.pathname === '/wallet' && request.method === 'GET') return handleWallet(request, env);
        if (url.pathname === '/quiz' && request.method === 'POST') return handleQuizCreate(request, env);
        if (url.pathname === '/quiz/answer' && request.method === 'POST') return handleQuizAnswer(request, env);
        if (url.pathname === '/matches' && request.method === 'POST') return handleCreateMatch(request, env);
        const matchReadPath = url.pathname.match(/^\/matches\/([a-f0-9-]{36})$/);
        if (matchReadPath && request.method === 'GET') return handleReadMatch(request, env, matchReadPath[1]);
        const matchPath = url.pathname.match(/^\/matches\/([a-f0-9-]{36})\/(propose|confirm|chops)$/);
        if (matchPath && request.method === 'POST') {
            if (matchPath[2] === 'propose') return handleProposeMatch(request, env, matchPath[1]);
            if (matchPath[2] === 'chops') return handleSettleChopRound(request, env, matchPath[1]);
            return handleConfirmMatch(request, env, matchPath[1]);
        }
        if (url.pathname === '/presence' && request.method === 'POST') return handlePresence(request, env);
        if (url.pathname === '/admin/login' && request.method === 'POST') return handleAdminLogin(request, env);
        if (url.pathname === '/admin/accounts' && request.method === 'GET') return handleAdminAccounts(request, env);
        const adminAccountPath = url.pathname.match(/^\/admin\/accounts\/([a-f0-9-]{36})\/(credit|password)$/);
        if (adminAccountPath && request.method === 'POST') {
            return adminAccountPath[2] === 'credit'
                ? handleAdminCredit(request, env, adminAccountPath[1])
                : handleAdminPasswordReset(request, env, adminAccountPath[1]);
        }
        if (url.pathname.startsWith('/admin/') && request.method === 'GET') return handleAdmin(request, env, url.pathname);
        return json(request, { error: 'Not found' }, 404);
    }
};
