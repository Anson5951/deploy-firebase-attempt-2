import { CommonModule } from '@angular/common';
import { Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { CeremonyVenueLandmarksComponent } from './ceremony-venue-landmarks.component';

@Component({
  selector: 'app-ceremony-position-picker', standalone: true,
  imports: [CommonModule, CeremonyVenueLandmarksComponent],
  templateUrl: './ceremony-position-picker.component.html',
  styleUrls: ['./ceremony-position-picker.component.scss']
})
export class CeremonyPositionPickerComponent {
  @Input() location = '';
  @Input() name = '';
  @Input() positionX: number | null = null;
  @Input() positionY: number | null = null;
  @Output() positionChange = new EventEmitter<{ positionX: number; positionY: number }>();
  @ViewChild('surface') surface!: ElementRef<HTMLElement>;
  drag: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null = null;

  place(event: MouseEvent): void {
    this.positionChange.emit(this.point(event.clientX, event.clientY));
  }
  start(event: PointerEvent): void {
    if (this.drag || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: this.positionX ?? 50, y: this.positionY ?? 50, moved: false };
  }
  move(event: PointerEvent): void {
    if (!this.drag || this.drag.id !== event.pointerId) return;
    if (!this.drag.moved && Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY) < 6) return;
    this.drag.moved = true;
    const point = this.point(event.clientX, event.clientY);
    this.drag.x = point.positionX; this.drag.y = point.positionY;
  }
  end(event: PointerEvent, cancelled = false): void {
    if (!this.drag || this.drag.id !== event.pointerId) return;
    const drag = this.drag;
    this.drag = null;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
    if (drag.moved && !cancelled) this.positionChange.emit({ positionX: drag.x, positionY: drag.y });
  }
  key(event: KeyboardEvent): void {
    const directions: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    this.positionChange.emit({ positionX: this.clamp((this.positionX ?? 50) + direction[0] * step), positionY: this.clamp((this.positionY ?? 50) + direction[1] * step) });
  }
  private point(clientX: number, clientY: number): { positionX: number; positionY: number } {
    const box = this.surface.nativeElement.getBoundingClientRect();
    return { positionX: this.clamp((clientX - box.left) / box.width * 100), positionY: this.clamp((clientY - box.top) / box.height * 100) };
  }
  private clamp(value: number): number { return Math.round(Math.max(0, Math.min(100, value))); }
}
