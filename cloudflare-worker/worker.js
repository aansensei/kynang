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
    if (!env.ADMIN_PASSWORD || !body || body.password !== env.ADMIN_PASSWORD) return json(request, { error: 'Mật khẩu không đúng.' }, 401);
    return json(request, { token: await createAdminToken(env.ADMIN_PASSWORD) });
}

async function handleAdmin(request, env, path) {
    if (!isAllowedRequest(request) || !(await isAdmin(request, env.ADMIN_PASSWORD))) return json(request, { error: 'Không được phép.' }, 401);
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

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'OPTIONS') return isAllowedRequest(request) ? new Response(null, { status: 204, headers: getCorsHeaders(request) }) : new Response(null, { status: 403 });
        if (url.pathname === '/turn' && request.method === 'GET') return handleTurn(request, env);
        if (url.pathname === '/presence' && request.method === 'POST') return handlePresence(request, env);
        if (url.pathname === '/admin/login' && request.method === 'POST') return handleAdminLogin(request, env);
        if (url.pathname.startsWith('/admin/') && request.method === 'GET') return handleAdmin(request, env, url.pathname);
        return json(request, { error: 'Not found' }, 404);
    }
};
