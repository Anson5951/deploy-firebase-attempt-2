import { CommonModule } from '@angular/common';
import { CdkMenuModule } from '@angular/cdk/menu';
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
    name: string;
    layout: Layout;
    videoUrls: (string | null)[];
}

interface SavedTabs {
    activeIndex: number;
    tabs: VideoTab[];
}

function defaultTabName(index: number): string {
    return `分頁 ${index + 1}`;
}

function newTab(name = defaultTabName(0), videoUrls: VideoTab['videoUrls'] = [null, null, null, null]): VideoTab {
    return { name, layout: 'quarter', videoUrls };
}

@Component({
    selector: 'app-yeah',
    templateUrl: './yeah.component.html',
    styleUrls: ['./yeah.component.css'],
    standalone: true,
    imports: [CommonModule, CdkMenuModule, YoutubeComponent]
})
export class YeahComponent {
    private readonly shareService = inject(YeahShareService);
    private shareVersion = 0;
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
        const names = new Set(this.state.tabs.map(tab => tab.name));
        let number = this.state.tabs.length;
        while (names.has(defaultTabName(number))) number++;
        this.state.tabs.push(newTab(defaultTabName(number)));
        this.selectTab(this.state.tabs.length - 1);
    }

    selectTab(index: number): void {
        this.layoutSelectorVisible = false;
        if (index === this.state.activeIndex) return;
        this.state.activeIndex = index;
        this.saveTabs();
    }

    renameTab(tab: VideoTab): void {
        const name = prompt('輸入新的分頁名稱', tab.name)?.trim();
        if (!name || name === tab.name) return;
        tab.name = name;
        this.saveTabs();
    }

    deleteTab(tab: VideoTab): void {
        const index = this.state.tabs.indexOf(tab);
        if (index === -1 || !confirm(`確定刪除「${tab.name}」？該分頁的版面與影片會一併移除。`)) return;

        if (tab === this.activeTab) this.layoutSelectorVisible = false;
        this.state.tabs.splice(index, 1);
        if (this.state.tabs.length === 0) this.state.tabs.push(newTab());
        if (index < this.state.activeIndex) this.state.activeIndex--;
        this.state.activeIndex = Math.min(this.state.activeIndex, this.state.tabs.length - 1);
        this.saveTabs();
    }

    selectLayout(layout: Layout): void {
        this.layoutSelectorVisible = false;
        if (this.activeTab.layout === layout) return;
        this.activeTab.layout = layout;
        this.saveTabs();
    }

    saveVideoUrl(tab: VideoTab, slot: number, url: string): void {
        tab.videoUrls[slot - 1] = url;
        this.saveTabs();
    }

    async createShareLink(): Promise<void> {
        if (this.sharing || this.sharedView) return;
        this.sharing = true;
        this.closeShareLink();
        const version = this.shareVersion;
        try {
            const id = await this.shareService.create(JSON.stringify(this.state));
            if (version !== this.shareVersion) return;
            const url = new URL(location.href);
            url.search = '';
            url.hash = '';
            url.searchParams.set('id', id);
            this.shareUrl = url.href;
        } catch {
            if (version === this.shareVersion) this.shareMessage = '無法產生分享連結，請稍後再試。';
        } finally {
            this.sharing = false;
        }
    }

    closeShareLink(): void {
        this.shareVersion++;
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
        if (this.sharedView) return;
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
                saved.tabs.forEach((tab, index) => {
                    const name = typeof tab.name === 'string' ? tab.name.trim() : '';
                    tab.name = name || defaultTabName(index);
                });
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
        return { activeIndex: 0, tabs: [newTab(undefined, videoUrls)] };
    }

    private saveTabs(): void {
        if (this.sharedView) return;
        this.closeShareLink();
        try {
            localStorage.setItem(storageKey, JSON.stringify(this.state));
            this.storageFailed = false;
        } catch {
            this.storageFailed = true;
        }
    }
}
