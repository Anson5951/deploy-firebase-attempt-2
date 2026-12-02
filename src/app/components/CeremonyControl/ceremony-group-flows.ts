import type { CeremonyData, CeremonyGroupFlow, CeremonyStage } from './ceremony-control.component';

export const GROUP_FLOW_FIELDS = ['time', 'location', 'phase', 'title', 'notes', 'checks'] as const;
export type GroupFlowField = typeof GROUP_FLOW_FIELDS[number];

/** Stable IDs let every device derive the same individual schedule without duplicate copies. */
export function groupMemberStageId(flowId: string, personId: string): string {
  return `group-flow:${flowId}:${personId}`;
}

function inheritedChecks(flow: CeremonyGroupFlow, stage: CeremonyStage): CeremonyStage['checks'] {
  return flow.checks.map(check => {
    const id = `${stage.id}:${check.id}`;
    return { id, text: check.text, done: stage.checks.find(item => item.id === id)?.done || false };
  });
}

/** Apply group plans while keeping each member's progress, position and explicit overrides. */
export function reconcileGroupFlows(data: CeremonyData): CeremonyData {
  const flows = data.groupFlows || [];
  const byId = new Map(flows.map(flow => [flow.id, flow]));
  const people = new Map(data.people.map(person => [person.id, person]));
  data.people.forEach(person => {
    if (person.skippedGroupFlowIds) person.skippedGroupFlowIds = person.skippedGroupFlowIds.filter(id => byId.has(id));
  });
  data.stages = data.stages.filter(stage => {
    if (!stage.groupFlowId) return true;
    const flow = byId.get(stage.groupFlowId);
    const person = people.get(stage.personIds[0]);
    return !!flow && !!person && stage.personIds.length === 1 && person.group.trim() === flow.group && !person.skippedGroupFlowIds?.includes(flow.id);
  });
  const existing = new Map(data.stages.filter(stage => stage.groupFlowId).map(stage => [groupMemberStageId(stage.groupFlowId!, stage.personIds[0]), stage]));
  for (const flow of flows) {
    for (const person of data.people) {
      if (person.group.trim() !== flow.group || person.skippedGroupFlowIds?.includes(flow.id)) continue;
      const id = groupMemberStageId(flow.id, person.id);
      let stage = existing.get(id);
      if (!stage) {
        stage = { id, groupFlowId: flow.id, groupFlowOverrides: [], personIds: [person.id],
          time: '', location: '', phase: '', title: '', notes: '', checks: [],
          positionX: null, positionY: null, startedAt: '', endedAt: '' };
        data.stages.push(stage);
        existing.set(id, stage);
      }
      for (const field of GROUP_FLOW_FIELDS) {
        if (stage.groupFlowOverrides?.includes(field)) continue;
        if (field === 'checks') stage.checks = inheritedChecks(flow, stage);
        else stage[field] = flow[field];
      }
    }
  }
  // Removing a group plan or changing group must also release its live references.
  const stageIds = new Set(data.stages.map(stage => stage.id));
  data.people.forEach(person => { if (person.activeScheduleId && !stageIds.has(person.activeScheduleId)) person.activeScheduleId = ''; });
  data.contacts.forEach(contact => { if (contact.stageId && !stageIds.has(contact.stageId)) contact.stageId = ''; });
  if (data.activeStageId && !stageIds.has(data.activeStageId)) data.activeStageId = null;
  return data;
}
