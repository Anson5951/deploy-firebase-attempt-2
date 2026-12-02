import { CommonModule } from '@angular/common';
import { Component, HostListener, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { catchError, distinctUntilChanged, from, map, of, switchMap, tap } from 'rxjs';
import { YoutubeComponent } from '../components/youtube/youtube.component';
import { YeahShareService } from './yeah-share.service';

const storageKey = 'yeah-tabs-v1';
const videoSlots = [1, 2, 3, 4];
const layouts = {
    quarter: { label: '四格', slots: videoSlots },
    height: { label: '左右兩格', slots: [1, 2] },
    'three-column': { label: '三欄', slots: [1, 2, 3] },
    wide: { label: '上下兩格', slots: [1, 2] }
};

type Layout = keyof typeof layouts;

interface VideoTab {
    layout: Layout;
    videoUrls: (string | null)[];
}

interface SavedTabs {
    activeIndex: number;
    tabs: VideoTab[];
}

@Component({
    selector: 'app-yeah',
    templateUrl: './yeah.component.html',
    styleUrls: ['./yeah.component.css'],
    standalone: true,
    imports: [CommonModule, YoutubeComponent]
})
export class YeahComponent {
    private readonly shareService = inject(YeahShareService);
    readonly layouts = layouts;
    readonly layoutOptions = Object.keys(layouts) as Layout[];
    layoutSelectorVisible = false;
    storageFailed = false;
    state: SavedTabs = { activeIndex: 0, tabs: [] };
    sharedView = false;
    viewMessage = '';
    sharing = false;
    shareUrl = '';
    shareMessage = '';

    constructor() {
        inject(ActivatedRoute).queryParamMap.pipe(
            map(params => params.get('id')),
            distinctUntilChanged(),
            switchMap(id => {
                this.sharedView = id !== null;
                this.layoutSelectorVisible = false;
                this.viewMessage = '';
                this.closeShareLink();
                if (id === null) return of(this.loadTabs());

                if (!this.shareService.isValidId(id)) {
                    this.viewMessage = '分享 ID 格式不正確。';
                    return of(null);
                }

                this.viewMessage = '正在載入分享的影片…';
                return from(this.shareService.read(id)).pipe(
                    map(value => this.parseSavedTabs(value)),
                    tap(state => this.viewMessage = state ? '' : '找不到這個分享 ID。'),
                    catchError(() => {
                        this.viewMessage = '無法載入分享的影片，請重新整理後再試。';
                        return of(null);
                    })
                );
            }),
            takeUntilDestroyed()
        ).subscribe(state => {
            if (state) this.state = state;
        });
    }

    get activeTab(): VideoTab {
        return this.state.tabs[this.state.activeIndex];
    }

    addTab(): void {
        this.state.tabs.push({ layout: 'quarter', videoUrls: [null, null, null, null] });
        this.selectTab(this.state.tabs.length - 1);
    }

    selectTab(index: number): void {
        this.state.activeIndex = index;
        this.layoutSelectorVisible = false;
        this.saveTabs();
    }

    selectLayout(layout: Layout): void {
        this.activeTab.layout = layout;
        this.layoutSelectorVisible = false;
        this.saveTabs();
    }

    saveVideoUrl(tab: VideoTab, slot: number, url: string): void {
        tab.videoUrls[slot - 1] = url;
        this.saveTabs();
    }

    async createShareLink(): Promise<void> {
        if (this.sharing) return;
        this.sharing = true;
        this.closeShareLink();
        try {
            const id = await this.shareService.create(JSON.stringify(this.state));
            const url = new URL(location.href);
            url.search = '';
            url.hash = '';
            url.searchParams.set('id', id);
            this.shareUrl = url.href;
        } catch {
            this.shareMessage = '無法產生分享連結，請稍後再試。';
        } finally {
            this.sharing = false;
        }
    }

    closeShareLink(): void {
        this.shareUrl = '';
        this.shareMessage = '';
    }

    async copyShareLink(input: HTMLInputElement): Promise<void> {
        try {
            await navigator.clipboard.writeText(this.shareUrl);
            if (input.isConnected) this.shareMessage = '已複製分享連結。';
        } catch {
            if (!input.isConnected) return;
            input.focus();
            input.select();
            this.shareMessage = '連結已選取，可以手動複製。';
        }
    }

    @HostListener('window:keydown', ['$event'])
    handleKeyDown(event: KeyboardEvent): void {
        if (event.key === '`' && !(event.target instanceof HTMLInputElement)) {
            this.layoutSelectorVisible = !this.layoutSelectorVisible;
        } else if (event.key === 'Escape') {
            this.layoutSelectorVisible = false;
        }
    }

    private parseSavedTabs(value: unknown): SavedTabs | null {
        if (typeof value !== 'string') return null;
        try {
            const saved = JSON.parse(value) as SavedTabs | null;
            if (saved && Array.isArray(saved.tabs) && saved.tabs.length > 0 && saved.tabs.every(tab =>
                tab && Object.prototype.hasOwnProperty.call(layouts, tab.layout) &&
                Array.isArray(tab.videoUrls) && tab.videoUrls.length === videoSlots.length &&
                tab.videoUrls.every(url => url === null || typeof url === 'string')
            )) {
                if (!Number.isInteger(saved.activeIndex) || !saved.tabs[saved.activeIndex]) {
                    saved.activeIndex = 0;
                }
                return saved;
            }
        } catch {
            return null;
        }
        return null;
    }

    private loadTabs(): SavedTabs {
        try {
            const saved = this.parseSavedTabs(localStorage.getItem(storageKey));
            if (saved) return saved;
        } catch {
            // Try the original video slots if the tab record could not be read.
        }

        const videoUrls = videoSlots.map(slot => {
            try {
                const id = localStorage.getItem(String(slot));
                return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
            } catch {
                return null;
            }
        });
        return { activeIndex: 0, tabs: [{ layout: 'quarter', videoUrls }] };
    }

    private saveTabs(): void {
        if (this.sharedView) return;
        try {
            localStorage.setItem(storageKey, JSON.stringify(this.state));
            this.storageFailed = false;
        } catch {
            this.storageFailed = true;
        }
    }
}
