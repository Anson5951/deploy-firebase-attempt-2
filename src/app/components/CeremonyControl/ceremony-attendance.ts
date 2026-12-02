import type { CeremonyPerson } from './ceremony-control.component';

/** Attendance must be explicitly confirmed, including for records created before roll call existed. */
export const isCheckedIn = (person: CeremonyPerson): boolean => person.checkedIn === true;
export const livePersonStatus = (person: CeremonyPerson): string => isCheckedIn(person) ? person.status : '未到';
