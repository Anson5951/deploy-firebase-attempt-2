const slotCounts = new Map([['quarter', 4], ['height', 2], ['three-column', 3], ['wide', 2]]);

export const legacyId = /^[A-Za-z0-9_-]{10}$/;
export const workerId = /^(?:0|(?:[A-Za-z0-9_-]{3}){1,4})-[A-Za-z0-9_-]{10}$/;
const idAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function videoId(value) {
    try {
        const url = new URL(value);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
        const [, type, pathId] = url.pathname.split('/');
        let id;
        if (url.hostname === 'youtu.be') {
            id = type;
        } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
            if (type === 'watch') id = url.searchParams.get('v');
            if (['shorts', 'live', 'embed'].includes(type)) id = pathId;
        }
        return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    } catch {
        return null;
    }
}

export async function identifySnapshot(snapshot) {
    if (typeof snapshot !== 'string' || snapshot.length > 32768) return null;
    let data;
    try {
        data = JSON.parse(snapshot);
    } catch {
        return null;
    }
    if (!Array.isArray(data?.tabs) || !Number.isInteger(data.activeIndex) ||
        data.activeIndex < 0 || data.activeIndex >= data.tabs.length || !data.tabs.every(tab =>
            slotCounts.has(tab?.layout) && Array.isArray(tab.videoUrls) && tab.videoUrls.length === 4 &&
            tab.videoUrls.every(url => url === null || (typeof url === 'string' && videoId(url)))
        )) {
        return null;
    }

    const { activeIndex } = data;
    const tabs = data.tabs.map(({ layout, videoUrls, name }, index) => {
        const tab = { layout, videoUrls };
        const normalizedName = typeof name === 'string' ? name.trim() : '';
        // Keep the original fingerprint when the reader can reconstruct the default name.
        if (normalizedName && normalizedName !== `分頁 ${index + 1}`) tab.name = normalizedName;
        return tab;
    });
    const active = tabs[activeIndex];
    const prefix = active.videoUrls.slice(0, slotCounts.get(active.layout))
        .map(url => url ? videoId(url).slice(0, 3) : '').join('') || '0';
    const canonical = JSON.stringify({ activeIndex, tabs });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
    const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    return { canonical, prefix, fingerprint };
}

export function newShareId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const suffix = Array.from(bytes, byte => idAlphabet[byte % idAlphabet.length]).join('');
    return `${prefix}-${suffix}`;
}
