import { Injectable, inject } from '@angular/core';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { RealTimeDataService } from 'src/service/real-time-data.service';

const legacyId = /^[A-Za-z0-9_-]{10}$/;
const prefixedId = /^(?:0|(?:[A-Za-z0-9_-]{3}){1,4})-[A-Za-z0-9_-]{10}$/;
const maxSnapshotLength = 32768;

@Injectable({ providedIn: 'root' })
export class YeahShareService {
    private readonly data = inject(RealTimeDataService);

    isValidId(id: string): boolean {
        return legacyId.test(id) || prefixedId.test(id);
    }

    async read(id: string): Promise<unknown> {
        if (legacyId.test(id)) return this.data.readValue(`yeahShares/v1/${id}`);
        const origin = await this.getApiOrigin();
        const response = await fetch(`${origin}/shares/${id}`);
        if (response.status === 404) return null;
        if (!response.ok) throw new Error('無法載入短連結。');
        return (await response.json()).snapshot;
    }

    async create(snapshot: string): Promise<string> {
        if (snapshot.length > maxSnapshotLength) {
            throw new Error('影片網址太多，無法放進同一個分享連結。');
        }

        const origin = await this.getApiOrigin();
        const database = this.data.realTimeDatabase;
        const auth = getAuth(database.app);
        await auth.authStateReady();
        const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
        const response = await fetch(`${origin}/shares`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
            body: JSON.stringify({ snapshot })
        });
        if (!response.ok) throw new Error('無法建立短連結。');
        const { id } = await response.json();
        if (typeof id !== 'string' || !this.isValidId(id)) throw new Error('分享 ID 格式不正確。');
        return id;
    }

    private async getApiOrigin(): Promise<string> {
        const response = await fetch(new URL('assets/yeah-share-api.json', document.baseURI));
        if (!response.ok) throw new Error('短連結服務尚未設定。');
        const { origin } = await response.json();
        if (typeof origin !== 'string') throw new Error('短連結服務尚未設定。');
        const url = new URL(origin);
        const isWorker = url.protocol === 'https:' && url.hostname.endsWith('.workers.dev');
        const isLocal = url.protocol === 'http:' && url.hostname === '127.0.0.1' && location.hostname === '127.0.0.1';
        if (!isWorker && !isLocal) throw new Error('短連結服務網址不正確。');
        return url.origin;
    }
}
