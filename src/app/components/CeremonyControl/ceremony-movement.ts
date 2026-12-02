import type { CeremonyData, CeremonyPerson, CeremonyStage, Mode } from './ceremony-control.component';

export interface CeremonyStandingPosition {
  location: string;
  positionX: number | null;
  positionY: number | null;
}

export interface CeremonyMarkerMove extends CeremonyStandingPosition {
  personId: string;
  mode: Mode;
  phase: string;
  time: string;
}

export function nextMovement(data: CeremonyData, person: CeremonyPerson): { destination: string; stage?: CeremonyStage } {
  const active = person.status === '通行中' ? data.stages.find(s => s.id === person.activeScheduleId) : undefined;
  if (person.status === '通行中' && person.destination) return { destination: person.destination, stage: active };
  const stage = data.stages.filter(s => s.personIds.includes(person.id) && !s.endedAt && s.location && s.location !== '路上' && s.location !== person.confirmedLocation)
    .sort((a, b) => data.phases.indexOf(a.phase) - data.phases.indexOf(b.phase) || a.time.localeCompare(b.time))[0];
  if (stage) return { destination: stage.location, stage };
  const venues = data.locations.map(l => l.name).filter(name => name !== '路上');
  return { destination: venues[venues.indexOf(person.confirmedLocation) + 1] || '' };
}

export function venuePointLabel(position?: CeremonyStandingPosition | null): string {
  if (!position || position.location !== '會場' || position.positionX == null || position.positionY == null) return '';
  if (position.positionY >= 80) return '大門';
  if (position.positionX <= 35 && position.positionY <= 40) return '禮品';
  if (position.positionY <= 20 && position.positionX >= 30 && position.positionX <= 70) return '舞台';
  return '';
}
