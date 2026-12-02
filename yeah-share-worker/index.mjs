import { createRemoteJWKSet, jwtVerify } from 'jose';
import { identifySnapshot, newShareId, workerId } from './snapshot.mjs';

const googleKeys = createRemoteJWKSet(new URL(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
), { cacheMaxAge: 60 * 60 * 1000 });
const maxRequestBytes = 128 * 1024;

class RequestError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

async function authenticate(request, project, publicKeys) {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token || token.length > 4096) throw new RequestError(401, '需要 Firebase 驗證。');
    try {
        const { payload, protectedHeader } = await jwtVerify(token, publicKeys, {
            algorithms: ['RS256'],
            audience: project,
            issuer: `https://securetoken.google.com/${project}`,
            requiredClaims: ['exp', 'iat', 'sub', 'auth_time']
        });
        const now = Math.floor(Date.now() / 1000);
        if (typeof protectedHeader.kid !== 'string' || payload.aud !== project || !payload.sub ||
            payload.sub.length > 128 || !Number.isInteger(payload.iat) || payload.iat > now ||
            !Number.isInteger(payload.auth_time) || payload.auth_time > now) {
            throw new Error('Invalid Firebase claim');
        }
        return payload.sub;
    } catch {
        throw new RequestError(401, '需要 Firebase 驗證。');
    }
}

async function readBody(request) {
    const reader = request.body?.getReader();
    if (!reader) throw new RequestError(400, '缺少分享資料。');
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxRequestBytes) {
                await reader.cancel();
                throw new RequestError(413, '分享資料超出長度限制。');
            }
            text += decoder.decode(value, { stream: true });
        }
        return JSON.parse(text + decoder.decode());
    } catch (error) {
        if (error instanceof RequestError) throw error;
        throw new RequestError(400, '分享資料格式不正確。');
    } finally {
        reader.releaseLock();
    }
}

async function getOrCreate(request, env, publicKeys) {
    const uid = await authenticate(request, env.FIREBASE_PROJECT_ID, publicKeys);
    const body = await readBody(request);
    const share = await identifySnapshot(body?.snapshot);
    if (!share) throw new RequestError(400, '影片或版面資料格式不正確。');

    const { prefix, fingerprint, canonical } = share;
    const lookup = env.DB.prepare('SELECT id FROM yeah_shares WHERE prefix = ? AND fingerprint = ?')
        .bind(prefix, fingerprint);
    const found = await lookup.first();
    if (found) return found.id;

    const insert = env.DB.prepare(`
        INSERT INTO yeah_shares (prefix, fingerprint, id, snapshot, created_at, source_ip, user_agent, firebase_uid)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO NOTHING RETURNING id
    `);
    for (let attempt = 0; attempt < 3; attempt++) {
        const id = newShareId(prefix);
        const created = await insert.bind(
            prefix, fingerprint, id, canonical, new Date().toISOString(),
            request.headers.get('CF-Connecting-IP')?.slice(0, 45) || null,
            request.headers.get('user-agent')?.slice(0, 512) || null,
            uid
        ).first();
        if (created) return created.id;
        const existing = await lookup.first();
        if (existing) return existing.id;
    }
    throw new RequestError(503, '暫時無法取得分享 ID。');
}

export async function handleRequest(request, env, publicKeys = googleKeys) {
    const origin = request.headers.get('origin');
    const allowed = origin && env.SITE_ORIGINS.split(',').includes(origin);
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (allowed) headers['Access-Control-Allow-Origin'] = origin;
    const reply = (data, status = 200) => Response.json(data, { status, headers });

    if (origin && !allowed) return reply({ error: '來源不允許。' }, 403);
    if (request.method === 'OPTIONS' && allowed) {
        return new Response(null, { status: 204, headers: {
            ...headers,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization'
        } });
    }
    const segments = new URL(request.url).pathname.split('/');
    if (segments[1] !== 'shares') return reply({ error: '找不到頁面。' }, 404);
    try {
        if (request.method === 'POST' && segments.length === 2) {
            return reply({ id: await getOrCreate(request, env, publicKeys) });
        }
        if (request.method === 'GET' && segments.length === 3 && workerId.test(segments[2])) {
            const row = await env.DB.prepare('SELECT snapshot FROM yeah_shares WHERE id = ?').bind(segments[2]).first();
            if (row?.snapshot) return reply({ snapshot: row.snapshot });
        }
        return reply({ error: '找不到這個分享 ID。' }, 404);
    } catch (error) {
        if (error instanceof RequestError) return reply({ error: error.message }, error.status);
        return reply({ error: '分享服務暫時無法使用。' }, 503);
    }
}

export default { fetch(request, env) { return handleRequest(request, env); } };
