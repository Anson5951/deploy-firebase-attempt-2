import type { CeremonyData } from './ceremony-control.component';
import { isTransitPhase, withTransitPhases } from './ceremony-phases';
import { reconcileGroupFlows } from './ceremony-group-flows';

type Item = { id: string; [field: string]: unknown };
type Collection = 'people' | 'contacts' | 'stages' | 'groupFlows' | 'locations';
interface ListChange { added: string[]; removed: string[]; order?: string[]; }
interface ItemChange {
  id: string;
  fields: Record<string, unknown>;
  checks?: CollectionChange;
  personIds?: ListChange;
  lists?: Record<string, ListChange>;
}
interface CollectionChange { added: Item[]; removed: string[]; edited: ItemChange[]; order?: string[]; }
export interface CeremonyChange {
  collections: Partial<Record<Collection, CollectionChange>>;
  phases?: ListChange;
  activeStageId?: string | null;
}

const collections: Collection[] = ['people', 'contacts', 'stages', 'groupFlows', 'locations'];
const movementFields = ['status', 'confirmedLocation', 'destination', 'activeScheduleId', 'livePosition', 'updatedAt'];
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function listChange(before: string[], after: string[]): ListChange | undefined {
  if (equal(before, after)) return undefined;
  const added = after.filter(id => !before.includes(id));
  const removed = before.filter(id => !after.includes(id));
  const expectedOrder = [...before.filter(id => after.includes(id)), ...added];
  return { added, removed, ...(!equal(expectedOrder, after) ? { order: after } : {}) };
}

function mergeList(current: string[], change: ListChange): string[] {
  const remaining = current.filter(id => !change.removed.includes(id));
  for (const id of change.added) if (!remaining.includes(id)) remaining.push(id);
  return change.order ? [...change.order.filter(id => remaining.includes(id)), ...remaining.filter(id => !change.order!.includes(id))] : remaining;
}

function collectionChange(before: Item[], after: Item[], movement = false): CollectionChange | undefined {
  const previous = new Map(before.map(item => [item.id, item]));
  const next = new Map(after.map(item => [item.id, item]));
  const edited: ItemChange[] = [];
  for (const item of after) {
    const old = previous.get(item.id);
    if (!old) continue;
    const change: ItemChange = { id: item.id, fields: {} };
    for (const [field, value] of Object.entries(item)) {
      if (field === 'id' || equal(old[field], value)) continue;
      if (field === 'checks') change.checks = collectionChange((old[field] || []) as Item[], value as Item[]);
      else if (field === 'personIds') change.personIds = listChange((old[field] || []) as string[], value as string[]);
      else if (field === 'groupFlowOverrides' || field === 'skippedGroupFlowIds') {
        const diff = listChange((old[field] || []) as string[], value as string[]);
        if (diff) (change.lists ||= {})[field] = diff;
      }
      else change.fields[field] = structuredClone(value);
    }
    // A move is one operation: never combine a new destination with an older status/position.
    if (movement && ('checkedIn' in change.fields || movementFields.slice(0, -1).some(field => field in change.fields))) {
      for (const field of movementFields) change.fields[field] = structuredClone(item[field] ?? null);
      if ('checkedIn' in change.fields) change.fields['checkedInAt'] = item['checkedInAt'] || '';
    }
    if (Object.keys(change.fields).length || change.checks || change.personIds || change.lists) edited.push(change);
  }
  const order = listChange(before.map(item => item.id), after.map(item => item.id))?.order;
  const result = {
    added: after.filter(item => !previous.has(item.id)).map(item => structuredClone(item)),
    removed: before.filter(item => !next.has(item.id)).map(item => item.id), edited,
    ...(order ? { order } : {})
  };
  return result.added.length || result.removed.length || edited.length || order ? result : undefined;
}

function mergeCollection(current: Item[], change: CollectionChange): Item[] {
  const result = current.filter(item => !change.removed.includes(item.id)).map(item => structuredClone(item));
  const byId = new Map(result.map(item => [item.id, item]));
  for (const item of change.added) {
    if (byId.has(item.id)) continue;
    const copy = structuredClone(item);
    result.push(copy); byId.set(copy.id, copy);
  }
  for (const edit of change.edited) {
    const item = byId.get(edit.id);
    if (!item) continue; // An old editor must not resurrect a record deleted elsewhere.
    Object.assign(item, structuredClone(edit.fields));
    if (edit.checks) item['checks'] = mergeCollection((item['checks'] || []) as Item[], edit.checks);
    if (edit.personIds) item['personIds'] = mergeList((item['personIds'] || []) as string[], edit.personIds);
    for (const [field, diff] of Object.entries(edit.lists || {})) item[field] = mergeList((item[field] || []) as string[], diff);
  }
  if (!change.order) return result;
  return [...change.order.filter(id => byId.has(id)).map(id => byId.get(id)!), ...result.filter(item => !change.order!.includes(item.id))];
}

/** Compare with the last displayed state, so remote changes are never sent back as local edits. */
export function createCeremonyChange(before: CeremonyData, after: CeremonyData): CeremonyChange | null {
  const change: CeremonyChange = { collections: {} };
  for (const collection of collections) {
    const diff = collectionChange((before[collection] || []) as unknown as Item[], (after[collection] || []) as unknown as Item[], collection === 'people');
    if (diff) change.collections[collection] = diff;
  }
  change.phases = listChange(before.phases.filter(p => !isTransitPhase(p)), after.phases.filter(p => !isTransitPhase(p)));
  if (before.activeStageId !== after.activeStageId) change.activeStageId = after.activeStageId;
  return Object.keys(change.collections).length || change.phases || 'activeStageId' in change ? change : null;
}

/** Reapply the same intent to the latest server snapshot whenever Firebase retries a transaction. */
export function mergeCeremonyChange(current: CeremonyData, change: CeremonyChange): CeremonyData {
  const result = structuredClone(current);
  // Two devices may tap roll call together. A repeated activation must not reset a later move.
  const repeatedCheckIn = change.collections.people?.edited.some(edit => edit.fields['checkedIn'] === true && current.people.some(p => p.id === edit.id && p.checkedIn));
  if (repeatedCheckIn) return result;
  // A queued move from another device cannot reactivate someone whose roll call was cancelled.
  const blockedMove = change.collections.people?.edited.some(edit => {
    const person = current.people.find(p => p.id === edit.id);
    return (!person || !person.checkedIn) && !('checkedIn' in edit.fields) && movementFields.slice(0, -1).some(field => field in edit.fields);
  });
  if (blockedMove) return result;
  for (const collection of collections) {
    const diff = change.collections[collection];
    if (diff) (result[collection] as unknown as Item[]) = mergeCollection((result[collection] || []) as unknown as Item[], diff);
  }
  if (change.phases) result.phases = withTransitPhases(mergeList(result.phases.filter(p => !isTransitPhase(p)), change.phases));
  if ('activeStageId' in change) result.activeStageId = change.activeStageId ?? null;
  const people = new Set(result.people.map(p => p.id));
  result.stages.forEach(s => s.personIds = s.personIds.filter(id => people.has(id)));
  reconcileGroupFlows(result);
  const allStageIds = new Set(result.stages.map(s => s.id));
  result.contacts.forEach(c => { if (c.stageId && !allStageIds.has(c.stageId)) c.stageId = ''; });
  result.people.forEach(p => { if (p.activeScheduleId && !allStageIds.has(p.activeScheduleId)) p.activeScheduleId = ''; });
  if (result.activeStageId && !allStageIds.has(result.activeStageId)) result.activeStageId = null;
  return result;
}
