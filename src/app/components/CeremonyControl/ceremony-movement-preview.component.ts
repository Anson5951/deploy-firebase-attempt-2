import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CeremonyData, CeremonyPerson, CeremonyStage, Mode } from './ceremony-control.component';
import { CEREMONY_SECTION, isCeremonyPhase, isTransitPhase, phaseLabel } from './ceremony-phases';
import { CeremonyVenueLandmarksComponent } from './ceremony-venue-landmarks.component';
import { CeremonyMarkerMove, nextMovement, venuePointLabel } from './ceremony-movement';
import { isCheckedIn } from './ceremony-attendance';

type Frame = { phase: string; time: string };
type Position = { location: string; positionX: number | null; positionY: number | null; title: string; time: string };
type Marker = { id: string; name: string; kind: CeremonyPerson['kind']; memberCount: number | null; number: number; left: number; top: number; color: string; status: string; position: Position };
type Drag = { personId: string; pointerId: number; target: HTMLElement; startX: number; startY: number; clientX: number; clientY: number; offsetX: number; offsetY: number; x: number; y: number; height: number; moved: boolean };

@Component({
  selector: 'app-ceremony-movement-preview', standalone: true,
  imports: [CommonModule, FormsModule, CeremonyVenueLandmarksComponent],
  templateUrl: './ceremony-movement-preview.component.html',
  styleUrls: ['./ceremony-movement-preview.component.scss']
})
export class CeremonyMovementPreviewComponent implements OnChanges, OnDestroy, AfterViewInit {
  @Input() data!: CeremonyData;
  @Input() mode: Mode = 'prep';
  @Output() markerMoved = new EventEmitter<CeremonyMarkerMove>();
  @Output() personTapped = new EventEmitter<string>();
  @ViewChild('formation') formation!: ElementRef<HTMLElement>;
  @ViewChild('boardScroll') boardScroll!: ElementRef<HTMLElement>;
  view: 'live' | 'preview' = 'live';
  scope: 'person' | 'group' | 'delegation' | 'all' = 'group';
  personId = '';
  group = '';
  selectedPhase = '';
  private lastCeremonyPhase = '';
  selectedTime = '';
  selectedMarkerId = '';
  playing = false;
  private timer?: ReturnType<typeof setInterval>;
  private observer?: ResizeObserver;
  private scrollFrame?: number;
  private boardWidth = 330;
  private suppressClick = false;
  drag: Drag | null = null;
  readonly phaseLabel = phaseLabel;
  readonly isCeremonyPhase = isCeremonyPhase;
  private readonly colors = ['#ff4085', '#48ceff', '#ba8dff', '#f8c84e', '#6ae7ba', '#ff9758', '#a6ccff'];

  constructor(private readonly zone: NgZone) {}
  get isLive(): boolean { return this.mode === 'live' && this.view === 'live'; }
  get canDrag(): boolean { return this.isLive || this.mode === 'prep' && !isTransitPhase(this.selectedPhase); }
  get automaticColumns(): number { return this.boardWidth / Math.max(1, this.zones.length) >= 160 ? 2 : 1; }
  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(entries => this.zone.run(() => { this.boardWidth = entries[0].contentRect.width; }));
      this.observer.observe(this.formation.nativeElement);
    }
  }

  ngOnChanges(): void {
    if (this.drag && this.isLive && !this.availablePeople.some(p => p.id === this.drag?.personId)) this.cancelDrag();
    if (!this.availablePeople.some(p => p.id === this.personId)) this.personId = this.availablePeople[0]?.id || '';
    if (!this.groups.includes(this.group)) this.group = this.groups[0] || '';
    if (!this.data.phases.includes(this.selectedPhase)) this.selectedPhase = this.data.phases[0] || '';
    if (!this.ceremonyPhases.includes(this.lastCeremonyPhase)) this.lastCeremonyPhase = this.ceremonyPhases[0] || '';
    if (!this.times.includes(this.selectedTime)) this.selectedTime = this.times[0] || '';
  }
  ngOnDestroy(): void { this.pause(); this.cancelDrag(); this.observer?.disconnect(); }
  get availablePeople(): CeremonyPerson[] { return this.isLive ? this.data.people.filter(isCheckedIn) : this.data.people; }
  get groups(): string[] { return [...new Set(this.availablePeople.map(p => p.group).filter(Boolean))]; }
  get people(): CeremonyPerson[] { return this.availablePeople.filter(p => this.scope === 'all' || (this.scope === 'delegation' ? p.kind === 'delegation' : this.scope === 'person' ? p.id === this.personId : p.group === this.group)); }
  showCheckedInPerson(id: string): void {
    if (this.mode !== 'live') return;
    this.setView('live');
    if (!this.people.some(p => p.id === id)) { this.scope = 'all'; this.changeScope(); }
    this.selectedMarkerId = id;
  }
  showDelegations(selectedId: string): void { this.scope = 'delegation'; this.changeScope(); this.selectedMarkerId = selectedId; }
  get zones(): string[] {
    const venues = this.data.locations.map(l => l.name).filter(l => l !== '路上');
    return venues.length > 1 ? [venues[0], '路上', ...venues.slice(1)] : [...venues, '路上'];
  }
  get times(): string[] { return this.phaseTimes(this.selectedPhase); }
  get ceremonyPhases(): string[] { return this.data.phases.filter(isCeremonyPhase); }
  get timelinePhases(): string[] { return [...new Set(this.data.phases.map(phase => isCeremonyPhase(phase) ? CEREMONY_SECTION : phase))]; }
  get ceremonyIndex(): number { return this.ceremonyPhases.indexOf(this.selectedPhase); }
  timelinePhaseSelected(phase: string): boolean { return phase === CEREMONY_SECTION ? isCeremonyPhase(this.selectedPhase) : this.selectedPhase === phase; }
  selectTimelinePhase(phase: string): void {
    this.selectPhase(phase === CEREMONY_SECTION ? this.lastCeremonyPhase || this.ceremonyPhases[0] : phase);
  }
  stepCeremony(offset: number): void {
    const phase = this.ceremonyPhases[this.ceremonyIndex + offset];
    if (phase) this.selectPhase(phase);
  }
  private phaseTimes(phase: string): string[] {
    const ids = new Set(this.people.map(p => p.id));
    return [...new Set(this.data.stages.filter(s => s.phase === phase && s.personIds.some(id => ids.has(id))).map(s => s.time).filter(Boolean))].sort();
  }
  get frames(): Frame[] { return this.data.phases.flatMap(phase => { const times = this.phaseTimes(phase); return (times.length ? times : ['']).map(time => ({ phase, time })); }); }
  get frameIndex(): number { return Math.max(0, this.frames.findIndex(f => f.phase === this.selectedPhase && f.time === this.selectedTime)); }
  selectPhase(phase: string): void { this.pause(); this.cancelDrag(); this.selectedPhase = phase; if (isCeremonyPhase(phase)) this.lastCeremonyPhase = phase; this.selectedTime = this.times[0] || ''; }
  changeScope(): void { this.pause(); this.cancelDrag(); this.selectedTime = this.times[0] || ''; this.selectedMarkerId = ''; }
  setView(view: 'live' | 'preview'): void { this.pause(); this.cancelDrag(); this.view = view; this.selectedMarkerId = ''; }
  goFrame(index: number): void {
    this.pause();
    this.applyFrame(index);
  }
  private applyFrame(index: number): void {
    const frame = this.frames[Math.max(0, Math.min(this.frames.length - 1, index))];
    if (frame) { this.selectedPhase = frame.phase; if (isCeremonyPhase(frame.phase)) this.lastCeremonyPhase = frame.phase; this.selectedTime = frame.time; }
  }
  togglePlay(): void {
    if (this.playing) return this.pause();
    if (this.frameIndex === this.frames.length - 1) this.applyFrame(0);
    this.playing = true;
    this.timer = setInterval(() => {
      if (this.frameIndex >= this.frames.length - 1) return this.pause();
      this.applyFrame(this.frameIndex + 1);
    }, 1400);
  }
  pause(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.playing = false; }
  private orderedStages(person: CeremonyPerson): CeremonyStage[] {
    return this.data.stages.filter(s => s.personIds.includes(person.id)).sort((a, b) => this.data.phases.indexOf(a.phase) - this.data.phases.indexOf(b.phase) || a.time.localeCompare(b.time));
  }
  private position(person: CeremonyPerson): Position {
    if (this.isLive) {
      const location = person.status === '通行中' ? '路上' : person.confirmedLocation;
      const point = person.livePosition?.location === location ? person.livePosition : null;
      const date = new Date(person.updatedAt);
      return { location, positionX: point?.positionX ?? null, positionY: point?.positionY ?? null, title: person.status === '通行中' ? `通行中 → ${person.destination}` : [person.status, venuePointLabel(point)].filter(Boolean).join(' · '), time: person.updatedAt && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString('zh-TW', { hour12: false }) : '' };
    }
    const stages = this.orderedStages(person);
    const phaseIndex = this.data.phases.indexOf(this.selectedPhase);
    const previous = stages.filter(s => this.data.phases.indexOf(s.phase) < phaseIndex).at(-1);
    if (isTransitPhase(this.selectedPhase)) {
      const next = stages.find(s => s.phase === this.data.phases[phaseIndex + 1]);
      if (next && previous?.location !== next.location) return { location: '路上', positionX: null, positionY: null, title: `${previous?.location || '出發地未設定'} → ${next.location}`, time: next.time };
      if (previous) return previous;
    }
    const current = stages.filter(s => s.phase === this.selectedPhase && (!this.selectedTime || s.time <= this.selectedTime)).at(-1);
    return current || previous || { location: '', positionX: null, positionY: null, title: '尚未設定這個人的站位', time: '' };
  }
  get zoneHeight(): number {
    if (this.drag) return this.drag.height;
    const counts = new Map<string, number>();
    this.people.forEach(p => { const location = this.position(p).location; counts.set(location, (counts.get(location) || 0) + 1); });
    return Math.max(300, ...this.zones.map(z => Math.ceil((counts.get(z) || 0) / this.automaticColumns) * 82 + 125));
  }
  get unplacedCount(): number { return this.people.filter(p => !this.zones.includes(this.position(p).location)).length; }
  private get hasDelegations(): boolean { return this.people.some(p => p.kind === 'delegation'); }
  private get unplacedColumns(): number { return this.hasDelegations ? Math.max(1, Math.min(5, Math.floor(this.boardWidth / 96))) : 5; }
  private get unplacedSpacing(): number { return this.hasDelegations ? 86 : 65; }
  get boardHeight(): number { return this.zoneHeight + Math.max(80, Math.ceil(this.unplacedCount / this.unplacedColumns) * this.unplacedSpacing + 40); }
  get markers(): Marker[] {
    const counts = new Map<string, number>();
    return this.people.map(p => {
      const position = this.position(p);
      const zoneIndex = this.zones.indexOf(position.location);
      const key = zoneIndex < 0 ? '' : position.location;
      const rank = counts.get(key) || 0;
      counts.set(key, rank + 1);
      const x = position.positionX ?? ((rank % this.automaticColumns + 1) / (this.automaticColumns + 1) * 100);
      const y = position.positionY;
      const zoneWidth = this.boardWidth / this.zones.length;
      const margin = Math.min(24, zoneWidth / 4);
      const dragging = this.drag?.personId === p.id && this.drag.moved ? this.drag : null;
      return {
        id: p.id, name: p.name, kind: p.kind, memberCount: p.memberCount, number: this.data.people.findIndex(item => item.id === p.id) + 1,
        left: dragging ? dragging.x / this.boardWidth * 100 : zoneIndex < 0 ? (rank % this.unplacedColumns + 0.5) / this.unplacedColumns * 100 : (zoneIndex * zoneWidth + margin + Math.max(0, Math.min(100, x)) / 100 * (zoneWidth - 2 * margin)) / this.boardWidth * 100,
        top: dragging ? dragging.y : zoneIndex < 0 ? this.zoneHeight + 50 + Math.floor(rank / this.unplacedColumns) * this.unplacedSpacing : y == null ? 112 + Math.floor(rank / this.automaticColumns) * 82 : 90 + Math.max(0, Math.min(100, y)) / 100 * (this.zoneHeight - 150),
        color: this.colors[Math.max(0, this.groups.indexOf(p.group)) % this.colors.length], status: this.isLive ? p.status === '通行中' ? `→ ${p.destination}` : p.status : '', position
      };
    });
  }
  get markerDetail(): string {
    const marker = this.markers.find(m => m.id === this.selectedMarkerId);
    return marker ? `${marker.name}｜${marker.position.location || '未安排'}｜${marker.position.time} ${marker.position.title}` : '';
  }
  selectMarker(id: string, event?: MouseEvent): void {
    if (this.suppressClick && event?.detail !== 0) { this.suppressClick = false; return; }
    this.activateMarker(id);
  }
  private activateMarker(id: string): void {
    this.selectedMarkerId = id;
    if (this.mode === 'live') this.personTapped.emit(id);
  }
  startDrag(event: PointerEvent, marker: Marker): void {
    if (this.drag || event.button !== 0) return;
    if (this.isLive && !this.availablePeople.some(p => p.id === marker.id)) return;
    this.suppressClick = false;
    if (!this.canDrag) return;
    event.preventDefault(); event.stopPropagation(); this.pause(); this.selectedMarkerId = marker.id;
    const target = event.currentTarget as HTMLElement;
    const box = this.formation.nativeElement.getBoundingClientRect();
    const height = this.zoneHeight;
    target.setPointerCapture(event.pointerId);
    this.drag = { personId: marker.id, pointerId: event.pointerId, target, startX: event.clientX, startY: event.clientY, clientX: event.clientX, clientY: event.clientY, offsetX: marker.left / 100 * box.width - (event.clientX - box.left), offsetY: marker.top - (event.clientY - box.top), x: marker.left / 100 * box.width, y: marker.top, height, moved: false };
  }
  moveDrag(event: PointerEvent): void {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    this.drag.clientX = event.clientX; this.drag.clientY = event.clientY;
    if (!this.drag.moved && Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY) < 6) return;
    this.drag.moved = true; this.updateDragPoint();
    const scroll = this.boardScroll.nativeElement;
    if (this.scrollFrame === undefined && scroll.scrollWidth > scroll.clientWidth) this.scrollFrame = requestAnimationFrame(() => this.scrollDuringDrag());
  }
  endDrag(event: PointerEvent, cancelled = false): void {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    this.drag.clientX = event.clientX; this.drag.clientY = event.clientY; this.updateDragPoint();
    const drag = this.drag;
    const point = this.dropPoint;
    this.cancelDrag();
    this.suppressClick = true;
    if (!drag.moved) {
      if (!cancelled) this.activateMarker(drag.personId);
      return;
    }
    if (!cancelled && point && (!this.isLive || this.availablePeople.some(p => p.id === drag.personId))) this.markerMoved.emit({ personId: drag.personId, mode: this.mode, phase: this.selectedPhase, time: this.selectedTime, ...point });
  }
  cancelDrag(): void {
    const drag = this.drag; this.drag = null;
    if (this.scrollFrame !== undefined) cancelAnimationFrame(this.scrollFrame);
    this.scrollFrame = undefined;
    if (drag?.target.hasPointerCapture(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
  }
  private updateDragPoint(): void {
    if (!this.drag) return;
    const box = this.formation.nativeElement.getBoundingClientRect();
    this.drag.x = this.drag.clientX - box.left + this.drag.offsetX;
    this.drag.y = this.drag.clientY - box.top + this.drag.offsetY;
  }
  private scrollDuringDrag(): void {
    if (!this.drag?.moved) { this.scrollFrame = undefined; return; }
    const scroll = this.boardScroll.nativeElement;
    const box = scroll.getBoundingClientRect();
    const offset = this.drag.clientX < box.left + 28 ? -16 : this.drag.clientX > box.right - 28 ? 16 : 0;
    if (!offset || scroll.scrollWidth <= scroll.clientWidth) { this.scrollFrame = undefined; return; }
    const before = scroll.scrollLeft;
    scroll.scrollLeft += offset;
    if (scroll.scrollLeft === before) { this.scrollFrame = undefined; return; }
    this.updateDragPoint();
    this.scrollFrame = requestAnimationFrame(() => this.scrollDuringDrag());
  }
  get dropPoint(): { location: string; positionX: number; positionY: number } | null {
    if (!this.drag?.moved || this.drag.x < 0 || this.drag.x > this.boardWidth || this.drag.y < 0 || this.drag.y > this.drag.height) return null;
    const zoneWidth = this.boardWidth / this.zones.length;
    const index = Math.min(this.zones.length - 1, Math.floor(this.drag.x / zoneWidth));
    const margin = Math.min(24, zoneWidth / 4);
    return { location: this.zones[index], positionX: Math.round(Math.max(0, Math.min(100, (this.drag.x - index * zoneWidth - margin) / (zoneWidth - margin * 2) * 100))), positionY: Math.round(Math.max(0, Math.min(100, (this.drag.y - 90) / (this.drag.height - 150) * 100))) };
  }
  get dragCue(): string {
    if (!this.drag?.moved) return '';
    const person = this.data.people.find(p => p.id === this.drag?.personId);
    const point = this.dropPoint;
    if (!person) return '';
    if (!point) return `${person.name}：拖到場地區域後放開，拖出畫面取消`;
    if (point.location === '路上') return this.isLive ? `${person.name} → 路上｜下一站：${nextMovement(this.data, person).destination || '尚未設定'}` : '路上由下一站流程自動安排';
    return `${person.name} → ${point.location}${venuePointLabel(point) ? ' · ' + venuePointLabel(point) : ''}${this.isLive ? person.confirmedLocation === point.location ? '｜已就位' : '｜已到場' : '｜儲存站位'}`;
  }
  trackById(_index: number, item: { id: string }): string { return item.id; }
}
