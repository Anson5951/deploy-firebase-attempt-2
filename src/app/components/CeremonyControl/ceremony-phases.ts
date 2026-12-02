import { CEREMONY_PROGRAMME } from './ceremony-programme';

export const CEREMONY_SECTION = '典禮流程';
const ceremonyPrefix = `${CEREMONY_SECTION}：`;
export const CEREMONY_PHASES = CEREMONY_PROGRAMME.map(item => `${ceremonyPrefix}${String(item.number).padStart(2, '0')}. ${item.title}`);
export const DEFAULT_PHASES = ['典禮前', ...CEREMONY_PHASES, '典禮後', '二次會'];

export const isTransitPhase = (phase: string): boolean => phase === '路上' || phase.startsWith('路上（');
export const isCeremonyPhase = (phase: string): boolean => phase.startsWith(ceremonyPrefix);
export const phaseLabel = (phase: string): string => isTransitPhase(phase) ? '路上' : isCeremonyPhase(phase) ? phase.slice(ceremonyPrefix.length) : phase;

export function expandCeremonyPhases(input: string[]): string[] {
  return input.flatMap(phase => ['典禮中', CEREMONY_SECTION].includes(phase.trim()) ? CEREMONY_PHASES : [phase]);
}
export const migrateCeremonyPhase = (phase: string): string => ['典禮中', CEREMONY_SECTION].includes(phase.trim()) ? CEREMONY_PHASES[0] : phase;

/** Each trip has a distinct key, even though the timeline label is always 路上. */
export function withTransitPhases(input: string[]): string[] {
  const phases = [...new Set(expandCeremonyPhases(input).map(p => p.trim()).filter(p => p && !isTransitPhase(p)))];
  const result: string[] = [];
  phases.forEach((phase, index) => {
    if (index > 0 && phase.endsWith('次會')) result.push(`路上（${phases[index - 1]} → ${phase}）`);
    result.push(phase);
  });
  return result;
}
