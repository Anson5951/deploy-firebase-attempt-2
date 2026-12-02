import type { CeremonyData } from './ceremony-control.component';
import { DEFAULT_PHASES, withTransitPhases } from './ceremony-phases';

// Leaders and command roles: 42-43 first preparation meeting, attachment 1.
// The remaining 21 members were randomly assigned once, three per group.
const defaultRoster = [
  {
    "name": "陳敬行",
    "role": "會長",
    "group": "攝影組",
    "ceremonyRole": "組員"
  },
  {
    "name": "李冠勇",
    "role": "輔導會長",
    "group": "攝影組",
    "ceremonyRole": "組員"
  },
  {
    "name": "蕭丞軒",
    "role": "會務副會長",
    "group": "獎品組",
    "ceremonyRole": "組長"
  },
  {
    "name": "黃世庭",
    "role": "組務副會長",
    "group": "獎品組",
    "ceremonyRole": "組員"
  },
  {
    "name": "彭健庭",
    "role": "法制顧問",
    "group": "編輯組",
    "ceremonyRole": "組員"
  },
  {
    "name": "解浩辰",
    "role": "秘書長",
    "group": "",
    "ceremonyRole": "總幹事"
  },
  {
    "name": "林詠淳",
    "role": "財務長",
    "group": "財務組",
    "ceremonyRole": "組長"
  },
  {
    "name": "朱昌偉",
    "role": "常務監事",
    "group": "財務組",
    "ceremonyRole": "組員"
  },
  {
    "name": "林郁鈞",
    "role": "監事",
    "group": "",
    "ceremonyRole": "副總幹事"
  },
  {
    "name": "曾家豪",
    "role": "監事",
    "group": "場地組",
    "ceremonyRole": "組長"
  },
  {
    "name": "李惠如",
    "role": "理事",
    "group": "典儀組",
    "ceremonyRole": "組長"
  },
  {
    "name": "林裕軒",
    "role": "理事",
    "group": "攝影組",
    "ceremonyRole": "組長"
  },
  {
    "name": "葉子恩",
    "role": "理事",
    "group": "編輯組",
    "ceremonyRole": "組長"
  },
  {
    "name": "葉宗憲",
    "role": "會員",
    "group": "財務組",
    "ceremonyRole": "組員"
  },
  {
    "name": "游輝騰",
    "role": "會員",
    "group": "接待組",
    "ceremonyRole": "組員"
  },
  {
    "name": "彭思豪",
    "role": "會員",
    "group": "編輯組",
    "ceremonyRole": "組員"
  },
  {
    "name": "洪欣毅",
    "role": "會員",
    "group": "編輯組",
    "ceremonyRole": "組員"
  },
  {
    "name": "沈育新",
    "role": "會員",
    "group": "典儀組",
    "ceremonyRole": "組員"
  },
  {
    "name": "洪嘉良",
    "role": "會員",
    "group": "典儀組",
    "ceremonyRole": "組員"
  },
  {
    "name": "蔡達昇",
    "role": "會員",
    "group": "接待組",
    "ceremonyRole": "組員"
  },
  {
    "name": "吳宗綸",
    "role": "會員",
    "group": "獎品組",
    "ceremonyRole": "組員"
  },
  {
    "name": "陳旻聖",
    "role": "會員",
    "group": "獎品組",
    "ceremonyRole": "組員"
  },
  {
    "name": "陳鶴文",
    "role": "會員",
    "group": "場地組",
    "ceremonyRole": "組員"
  },
  {
    "name": "藍英文",
    "role": "會員",
    "group": "場地組",
    "ceremonyRole": "組員"
  },
  {
    "name": "蔡育展",
    "role": "會員",
    "group": "場地組",
    "ceremonyRole": "組員"
  },
  {
    "name": "陳億成",
    "role": "會員",
    "group": "財務組",
    "ceremonyRole": "組員"
  },
  {
    "name": "羅富壬",
    "role": "會員",
    "group": "攝影組",
    "ceremonyRole": "組員"
  },
  {
    "name": "梁育興",
    "role": "會員",
    "group": "接待組",
    "ceremonyRole": "組員"
  },
  {
    "name": "何昱璟",
    "role": "會員",
    "group": "接待組",
    "ceremonyRole": "組長"
  },
  {
    "name": "曾樊",
    "role": "會員",
    "group": "典儀組",
    "ceremonyRole": "組員"
  }
];

const makeId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Create an independent copy for a new account; existing data stays account-specific. */
export function createDefaultCeremonyData(): CeremonyData {
  return {
    version: 1,
    people: defaultRoster.map(person => ({
      id: makeId(), kind: 'person', memberCount: null, ...person, branch: '', phone: '', checkedIn: false, checkedInAt: '', status: '未確認',
      confirmedLocation: '', destination: '', activeScheduleId: '', updatedAt: '', livePosition: null
    })),
    contacts: [], stages: [], groupFlows: [],
    locations: ['會場', '二次會'].map(name => ({ id: makeId(), name })),
    phases: withTransitPhases(DEFAULT_PHASES),
    activeStageId: null
  };
}
