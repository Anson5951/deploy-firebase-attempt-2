import { Component, Input } from '@angular/core';

@Component({
  selector: 'app-ceremony-venue-landmarks',
  standalone: true,
  host: { '[class.compact]': 'compact', 'aria-label': '會場方位：上方舞台、左前禮品、下方大門' },
  template: '<span class="stage">舞台</span><span class="gifts">禮品</span><span class="entrance">大門</span>',
  styleUrls: ['./ceremony-venue-landmarks.component.scss']
})
export class CeremonyVenueLandmarksComponent {
  @Input() compact = false;
}
