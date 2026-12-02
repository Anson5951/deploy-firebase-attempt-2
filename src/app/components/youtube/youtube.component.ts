import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, HostListener, Input, OnChanges, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

@Component({
    selector: 'app-youtube',
    standalone: true,
    imports: [CommonModule, FormsModule],
    templateUrl: './youtube.component.html',
    styleUrls: ['./youtube.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class YoutubeComponent implements OnChanges {
    @Input({ required: true }) exitKey = '';
    @Input() videoUrl: string | null = null;
    @Output() videoUrlChange = new EventEmitter<string>();

    input = '';
    embedUrl: SafeResourceUrl | null = null;
    invalidUrl = false;

    constructor(private sanitizer: DomSanitizer) {}

    ngOnChanges(): void {
        this.input = this.videoUrl ?? '';
        const videoId = this.getVideoId(this.input);
        this.embedUrl = videoId ? this.createEmbedUrl(videoId) : null;
        this.invalidUrl = false;
    }

    @HostListener('window:keydown', ['$event'])
    handleKeyDown(event: KeyboardEvent): void {
        if (event.key === this.exitKey && !(event.target instanceof HTMLInputElement)) {
            this.embedUrl = null;
        }
    }

    onConfirm(): void {
        const url = this.input.trim();
        const videoId = this.getVideoId(url);
        this.invalidUrl = !videoId;
        if (!videoId) return;

        if (url === this.videoUrl) {
            this.embedUrl = this.createEmbedUrl(videoId);
        } else {
            this.videoUrlChange.emit(url);
        }
    }

    private createEmbedUrl(videoId: string): SafeResourceUrl {
        return this.sanitizer.bypassSecurityTrustResourceUrl(
            `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&vq=720&loop=1&playlist=${videoId}`
        );
    }

    private getVideoId(input: string): string | null {
        try {
            const url = new URL(input);
            if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

            const [, type, pathId] = url.pathname.split('/');
            let id: string | null = null;
            if (url.hostname === 'youtu.be') {
                id = type;
            } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
                if (type === 'watch') id = url.searchParams.get('v');
                if (['shorts', 'live', 'embed'].includes(type)) id = pathId;
            }
            return id && /^[\w-]{11}$/.test(id) ? id : null;
        } catch {
            return null;
        }
    }
}
