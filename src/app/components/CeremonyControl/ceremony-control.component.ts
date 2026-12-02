import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { getApp } from 'firebase/app';
import { Auth, User, getAuth, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { Unsubscribe } from 'firebase/database';
import { RealTimeDataService } from 'src/service/real-time-data.service';
import { createDefaultCeremonyData } from './ceremony-control.defaults';
import { CeremonyMovementPreviewComponent } from './ceremony-movement-preview.component';
import { CeremonyPositionPickerComponent } from './ceremony-position-picker.component';
import { DEFAULT_PHASES, isTransitPhase, migrateCeremonyPhase, phaseLabel, withTransitPhases } from './ceremony-phases';
import { CeremonyMarkerMove, CeremonyStandingPosition, nextMovement, venuePointLabel } from './ceremony-movement';
import { CeremonyChange, createCeremonyChange, mergeCeremonyChange } from './ceremony-sync';
import { isCheckedIn, livePersonStatus } from './ceremony-attendance';
import { GROUP_FLOW_FIELDS, GroupFlowField, reconcileGroupFlows } from './ceremony-group-flows';

export type PersonStatus = '未確認' | '已到場' | '通行中' | '已就位' | '執行中' | '暫離';
export type ContactStatus = '未聯絡' | '待回覆' | '需再確認' | '已確認';
export type ContactCategory = '人' | '地' | '物';
export type Mode = 'prep' | 'live';
export type ParticipantKind = 'person' | 'delegation';
export type PrepTab = 'contacts' | 'people' | 'groups' | 'stages' | 'locations';
type EditorType = 'person' | 'bulk' | 'contact' | 'stage' | 'groupFlow' | 'location' | 'phases' | null;
interface PendingCeremonyWrite { change?: CeremonyChange; seed?: CeremonyData; replacement?: CeremonyData; }

export interface CeremonyPerson {
  id: string;
  kind: ParticipantKind;
  memberCount: number | null;
  name: string;
  role: string;
  ceremonyRole: string;
  group: string;
  branch: string;
  phone: string;
  checkedIn: boolean;
  checkedInAt: string;
  status: PersonStatus;
  confirmedLocation: string;
  destination: string;
  activeScheduleId: string;
  updatedAt: string;
  livePosition?: CeremonyStandingPosition | null;
  skippedGroupFlowIds?: string[];
}
export interface CeremonyContact {
  id: string;
  category: ContactCategory;
  title: string;
  contactName: string;
  contactInfo: string;
  question: string;
  due: string;
  status: ContactStatus;
  result: string;
  stageId: string;
}
export interface CeremonyCheck { id: string; text: string; done: boolean; }
export interface CeremonyStage {
  id: string;
  time: string;
  location: string;
  phase: string;
  positionX: number | null;
  positionY: number | null;
  title: string;
  personIds: string[];
  notes: string;
  checks: CeremonyCheck[];
  startedAt: string;
  endedAt: string;
  groupFlowId?: string;
  groupFlowOverrides?: GroupFlowField[];
}
export interface CeremonyGroupFlow extends Pick<CeremonyStage, 'id' | 'time' | 'location' | 'phase' | 'title' | 'notes' | 'checks'> { group: string; }
export interface CeremonyLocation { id: string; name: string; }
export interface CeremonyData {
  version: 1;
  people: CeremonyPerson[];
  contacts: CeremonyContact[];
  stages: CeremonyStage[];
  groupFlows?: CeremonyGroupFlow[];
  locations: CeremonyLocation[];
  phases: string[];
  activeStageId: string | null;
}

const defaultPhases = withTransitPhases(DEFAULT_PHASES);
const emptyData = (): CeremonyData => ({ version: 1, people: [], contacts: [], stages: [], groupFlows: [], locations: [], phases: [...defaultPhases], activeStageId: null });
const makeId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const personStatuses: PersonStatus[] = ['未確認', '已到場', '通行中', '已就位', '執行中', '暫離'];
const contactStatuses: ContactStatus[] = ['未聯絡', '待回覆', '需再確認', '已確認'];
const categories: ContactCategory[] = ['人', '地', '物'];
const accountStorageKey = 'ceremony-control-account-code-v2';
const modeStorageKey = 'ceremony-control-mode';
const accountCodePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function normalizeMemberCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function normalizeStandingPosition(value: unknown): CeremonyStandingPosition | null {
  if (!value || typeof value !== 'object') return null;
  const point = value as Partial<CeremonyStandingPosition>;
  if (typeof point.location !== 'string' || !point.location.trim()) return null;
  const coordinate = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null;
  return { location: point.location.trim(), positionX: coordinate(point.positionX), positionY: coordinate(point.positionY) };
}

/** Validate imported data and keep the JSON format independent of the UI. */
function normalizeData(value: unknown): CeremonyData {
  if (!value || typeof value !== 'object') throw new Error('資料格式不正確');
  const raw = value as Partial<CeremonyData>;
  if (raw.version !== 1 || [raw.people, raw.contacts, raw.stages, raw.groupFlows, raw.locations].some(item => item != null && !Array.isArray(item))) {
    throw new Error('資料格式不正確');
  }
  const people = raw.people || [];
  const contacts = raw.contacts || [];
  const stages = raw.stages || [];
  const locations = raw.locations || [];
  const data: CeremonyData = {
    version: 1,
    people: people.map((p): CeremonyPerson => ({
      id: String(p.id || makeId()), kind: p.kind === 'delegation' ? 'delegation' : 'person', memberCount: p.kind === 'delegation' ? normalizeMemberCount(p.memberCount) : null,
      name: String(p.name || ''), role: String(p.role || ''), ceremonyRole: String(p.ceremonyRole || ''), group: String(p.group || ''), branch: String(p.branch || ''), phone: String(p.phone || ''),
      checkedIn: p.checkedIn === true, checkedInAt: p.checkedIn === true ? String(p.checkedInAt || '') : '',
      status: (p.status as string) === '前往中' ? '通行中' : personStatuses.includes(p.status) ? p.status : '未確認', confirmedLocation: String(p.confirmedLocation || ''),
      destination: String(p.destination || ''), activeScheduleId: String(p.activeScheduleId || ''), updatedAt: String(p.updatedAt || ''), livePosition: normalizeStandingPosition(p.livePosition),
      skippedGroupFlowIds: Array.isArray(p.skippedGroupFlowIds) ? [...new Set(p.skippedGroupFlowIds.map(String))] : []
    })).filter(p => p.name),
    contacts: contacts.map(c => ({
      id: String(c.id || makeId()), category: categories.includes(c.category) ? c.category : '人', title: String(c.title || ''),
      contactName: String(c.contactName || ''), contactInfo: String(c.contactInfo || ''), question: String(c.question || ''),
      due: String(c.due || ''), status: contactStatuses.includes(c.status) ? c.status : '未聯絡',
      result: String(c.result || ''), stageId: String(c.stageId || '')
    })).filter(c => c.title),
    stages: stages.map(s => ({
      id: String(s.id || makeId()), time: String(s.time || ''), location: String(s.location || ''), phase: migrateCeremonyPhase(String(s.phase || defaultPhases[0])), title: String(s.title || ''),
      positionX: typeof s.positionX === 'number' && Number.isFinite(s.positionX) ? Math.max(0, Math.min(100, s.positionX)) : null,
      positionY: typeof s.positionY === 'number' && Number.isFinite(s.positionY) ? Math.max(0, Math.min(100, s.positionY)) : null,
      personIds: Array.isArray(s.personIds) ? s.personIds.map(String) : [], notes: String(s.notes || ''),
      checks: Array.isArray(s.checks) ? s.checks.map(c => ({ id: String(c.id || makeId()), text: String(c.text || ''), done: !!c.done })).filter(c => c.text) : [],
      startedAt: String(s.startedAt || ''), endedAt: String(s.endedAt || ''), groupFlowId: String(s.groupFlowId || ''),
      groupFlowOverrides: Array.isArray(s.groupFlowOverrides) ? [...new Set(s.groupFlowOverrides.filter(field => GROUP_FLOW_FIELDS.includes(field)))] : []
    })).filter(s => s.title || (s.location && s.personIds.length > 0)),
    groupFlows: (raw.groupFlows || []).map(flow => ({
      id: String(flow.id || makeId()), group: String(flow.group || '').trim(), time: String(flow.time || ''),
      location: String(flow.location || '').trim(), phase: migrateCeremonyPhase(String(flow.phase || defaultPhases[0])),
      title: String(flow.title || ''), notes: String(flow.notes || ''),
      checks: Array.isArray(flow.checks) ? flow.checks.map(check => ({ id: String(check.id || makeId()), text: String(check.text || ''), done: false })).filter(check => check.text) : []
    })).filter(flow => flow.group && flow.location),
    locations: locations.map(l => typeof l === 'string' ? { id: makeId(), name: l } : { id: String(l.id || makeId()), name: String(l.name || '') }).filter(l => l.name),
    phases: withTransitPhases(Array.isArray(raw.phases) && raw.phases.length ? raw.phases.map(String) : DEFAULT_PHASES),
    activeStageId: raw.activeStageId ? String(raw.activeStageId) : null
  };
  return reconcileGroupFlows(data);
}

@Component({
  selector: 'app-ceremony-control',
  standalone: true,
  imports: [CommonModule, FormsModule, CeremonyMovementPreviewComponent, CeremonyPositionPickerComponent],
  templateUrl: './ceremony-control.component.html',
  styleUrls: ['./ceremony-control.component.scss']
})
export class CeremonyControlComponent implements OnInit, OnDestroy {
  @Input() storageKey: string | null = 'ceremony-control-v1';
  @Input() cloudSync = true;
  @Input() initialData?: CeremonyData;
  @Output() dataChange = new EventEmitter<CeremonyData>();

  data: CeremonyData = emptyData();
  mode: Mode = 'prep';
  prepTab: PrepTab = 'people';
  liveTab: 'people' | 'transit' | 'flow' = 'people';
  contactCategory: ContactCategory | '全部' = '全部';
  contactSearch = '';
  peopleSearch = '';
  groupSearch = '';
  scheduleSearch = '';
  liveSearch = '';
  liveFilter: '全部' | '相關人員' | '未就位' | '未到' | '已啟用' = '全部';
  liveGroupFilter = '全部組別';
  focusedPersonId = '';
  private personScrollTimer?: ReturnType<typeof setTimeout>;
  notice = '';
  syncState: 'account' | 'loading' | 'migrate' | 'ready' | 'error' = 'loading';
  syncMessage = '';
  accountCode = '';
  accountInput = '';
  accountPanelOpen = false;
  currentUser: User | null = null;
  legacyData: CeremonyData | null = null;
  legacyDiffers = false;
  private auth!: Auth;
  private stopAuth?: Unsubscribe;
  private stopData?: Unsubscribe;
  private stopConnection?: Unsubscribe;
  private accountGeneration = 0;
  private syncError = false;
  private connected = false;
  private serverData: CeremonyData | null = null;
  private syncBaseline: CeremonyData | null = null;
  private writes: PendingCeremonyWrite[] = [];
  private writing = false;
  private cloudEventVersion = 0;
  private destroyed = false;
  private editingSnapshot: Record<string, unknown> | null = null;
  get canRetrySync(): boolean { return this.syncError && this.connected && this.writes.length > 0; }

  editorType: EditorType = null;
  editingId: string | null = null;
  @ViewChild(CeremonyMovementPreviewComponent) movementPreview?: CeremonyMovementPreviewComponent;
  personDraft = { kind: 'person' as ParticipantKind, memberCount: null as number | null, name: '', role: '', ceremonyRole: '', group: '', branch: '', phone: '' };
  bulkKind: ParticipantKind = 'person';
  bulkText = '';
  contactDraft: Omit<CeremonyContact, 'id'> = this.blankContact();
  stageDraft = { time: '', location: '', phase: defaultPhases[0], positionX: null as number | null, positionY: null as number | null, title: '', personIds: [] as string[], notes: '', checksText: '' };
  groupFlowDraftGroup = '';
  phaseDraftText = '';
  locationDraft = '';
  lastPersonChange: { id: string; before: CeremonyPerson; stageBefore?: CeremonyStage; stagesBefore?: CeremonyStage[]; groupStagesBefore?: CeremonyStage[] } | null = null;

  readonly categories = categories;
  readonly contactStatuses = contactStatuses;
  readonly liveFilters = ['全部', '未到', '已啟用', '未就位'] as const;
  readonly isCheckedIn = isCheckedIn;
  readonly livePersonStatus = livePersonStatus;
  get checkedInPeople(): CeremonyPerson[] { return this.data.people.filter(isCheckedIn); }
  get absentPeople(): CeremonyPerson[] { return this.data.people.filter(p => !isCheckedIn(p)); }
  focusRollCall(): void {
    this.liveSearch = '';
    this.liveGroupFilter = '全部組別';
    this.liveFilter = '未到';
    this.focusLiveControls();
  }
  readonly phaseLabel = phaseLabel;
  focusLiveControls(): void {
    this.liveTab = 'people';
    setTimeout(() => document.getElementById('live-person-controls')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  focusPerson(personId: string): void {
    if (this.mode !== 'live' || !this.data.people.some(p => p.id === personId)) return;
    this.liveTab = 'people';
    if (!this.livePeople.some(p => p.id === personId)) {
      this.liveSearch = '';
      this.liveFilter = '全部';
      this.liveGroupFilter = '全部組別';
    }
    this.focusedPersonId = personId;
    if (this.personScrollTimer !== undefined) clearTimeout(this.personScrollTimer);
    // Wait for the person tab and filtered cards to render before scrolling.
    this.personScrollTimer = setTimeout(() => {
      this.personScrollTimer = undefined;
      const card = document.getElementById(`live-person-${personId}`);
      if (!card) return;
      const search = document.getElementById('live-person-controls')?.querySelector<HTMLElement>('.live-search');
      card.style.scrollMarginTop = `${(search?.getBoundingClientRect().height || 0) + 12}px`;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    });
  }
  get editablePhases(): string[] { return this.data.phases.filter(p => !isTransitPhase(p)); }
  get nextPartyName(): string { return ['二', '三', '四', '五', '六', '七', '八', '九', '十'].map(n => `${n}次會`).find(p => !this.data.phases.includes(p)) || `${this.data.phases.filter(p => p.endsWith('次會')).length + 2}次會`; }
  addAfterparty(): void {
    const name = this.nextPartyName;
    this.data.phases = withTransitPhases([...this.editablePhases, name]);
    if (!this.data.locations.some(l => l.name === name)) this.data.locations.push({ id: makeId(), name });
    this.persist();
    this.setNotice(`已加入路上及${name}，可為每人設定新流程`);
  }

  constructor(private readonly realTimeData: RealTimeDataService, private readonly route: ActivatedRoute, private readonly router: Router) {}

  ngOnInit(): void {
    let hasInitialData = false;
    try {
      if (localStorage.getItem(modeStorageKey) === 'live') this.mode = 'live';
      const routeMode = this.route.snapshot.data['ceremonyMode'];
      if (routeMode === 'prep' || routeMode === 'live') this.mode = routeMode;
      if (this.initialData) { this.data = normalizeData(this.initialData); hasInitialData = true; }
      else if (this.storageKey && typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem(this.storageKey);
        if (saved) { this.data = normalizeData(JSON.parse(saved)); hasInitialData = true; }
      }
      if (this.data.people.length || this.data.contacts.length || this.data.stages.length || this.data.locations.length) {
        this.legacyData = structuredClone(this.data);
      }
    } catch {
      this.notice = '無法讀取舊資料；請確認備份檔。';
    }
    if (!this.cloudSync) {
      if (!hasInitialData) this.data = createDefaultCeremonyData();
      this.syncState = 'ready';
      return;
    }
    this.auth = getAuth(getApp());
    this.stopConnection = this.realTimeData.watchConnection(connected => {
      this.connected = connected;
      this.refreshSyncMessage();
    });
    this.stopAuth = onAuthStateChanged(this.auth, user => {
      if (!user) {
        signInAnonymously(this.auth).catch(error => {
          this.syncState = 'error';
          this.syncMessage = `無法建立裝置連線：${error.message}`;
        });
      } else void this.onIdentityReady(user);
    }, error => {
      this.syncState = 'error';
      this.syncMessage = `無法連接雲端：${error.message}`;
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopData?.(); this.stopAuth?.(); this.stopConnection?.();
    if (this.personScrollTimer !== undefined) clearTimeout(this.personScrollTimer);
  }

  setMode(mode: Mode): void {
    if (this.route.snapshot.data['ceremonyMode']) void this.router.navigate(['/ceremony-control', mode]);
    else this.mode = mode;
    try { localStorage.setItem(modeStorageKey, mode); } catch { /* The page still works without preference storage. */ }
  }

  createAccount(): void {
    if (!this.currentUser) return;
    if (this.writes.length) return this.setNotice('改動尚未同步完成，請完成同步後再切換帳號');
    if (this.accountCode && !confirm('建立新帳號代碼會切換到另一份場控資料，確定繼續？')) return;
    this.activateAccount(crypto.randomUUID(), true);
  }

  joinAccount(): void {
    const code = this.accountInput.trim().toLowerCase();
    if (!accountCodePattern.test(code)) { this.setNotice('帳號代碼格式不正確，請貼上完整代碼'); return; }
    if (code === this.accountCode) { this.accountPanelOpen = false; return; }
    if (this.writes.length) return this.setNotice('改動尚未同步完成，請完成同步後再切換帳號');
    if (code !== this.accountCode && this.accountCode && !confirm('切換帳號代碼後會顯示另一份場控資料，確定繼續？')) return;
    this.activateAccount(code);
  }

  openAccountPanel(): void {
    this.accountInput = '';
    this.accountPanelOpen = true;
  }

  async copyAccountCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.accountCode);
      this.setNotice('帳號代碼已複製，可貼到另一台裝置');
    } catch { this.setNotice('無法自動複製；請長按代碼後複製'); }
  }

  async shareAccountCode(): Promise<void> {
    if (navigator.share) {
      try {
        await navigator.share({ title: '交接典禮場控帳號代碼', text: this.accountCode });
        return;
      } catch (error) {
        if ((error as { name?: string }).name === 'AbortError') return;
      }
    }
    await this.copyAccountCode();
  }

  startDefault(): void {
    if (!this.accountCode) return;
    this.data = createDefaultCeremonyData();
    this.syncState = 'ready';
    this.persist();
  }

  async uploadLegacy(): Promise<void> {
    if (!this.currentUser || !this.accountCode || !this.legacyData) return;
    if (this.legacyDiffers && !confirm('這會以本機舊資料覆蓋雲端資料，確定繼續？')) return;
    this.data = structuredClone(this.legacyData);
    this.syncState = 'ready';
    this.persist(true);
    this.legacyDiffers = false;
  }

  exportLegacy(): void {
    if (this.legacyData) this.downloadData(this.legacyData, '交接典禮本機舊資料');
  }

  private async onIdentityReady(user: User): Promise<void> {
    if (this.currentUser?.uid === user.uid) return;
    this.currentUser = user;
    if (!user.isAnonymous) {
      try {
        const oldCloud = await this.realTimeData.readValue(`ceremonyControl/v1/${user.uid}`);
        if (oldCloud) this.legacyData = normalizeData(oldCloud);
      } catch { this.setNotice('舊版帳號資料未能自動讀取；可用 JSON 備份匯入'); }
    }
    const savedCode = localStorage.getItem(accountStorageKey)?.toLowerCase() || '';
    if (accountCodePattern.test(savedCode)) this.activateAccount(savedCode);
    else { this.syncState = 'account'; this.syncMessage = '建立或輸入帳號代碼即可開始'; }
  }

  private activateAccount(code: string, startWithDefaults = false): void {
    this.stopData?.();
    this.stopData = undefined;
    const generation = ++this.accountGeneration;
    this.accountCode = code;
    this.writes = [];
    this.writing = false;
    this.serverData = null;
    this.syncBaseline = null;
    this.syncError = false;
    this.accountPanelOpen = false;
    this.accountInput = '';
    localStorage.setItem(accountStorageKey, code);
    this.data = emptyData();
    this.lastPersonChange = null;
    this.syncState = 'loading';
    this.syncMessage = '正在載入雲端資料…';
    const path = this.cloudPath(code);
    let first = true;
    this.stopData = this.realTimeData.watchValue(path, value => {
      if (generation !== this.accountGeneration) return;
      try {
        this.cloudEventVersion++;
        if (value === null) {
          if (first && this.legacyData && !startWithDefaults) {
            this.data = structuredClone(this.legacyData);
            this.syncState = 'migrate';
            this.syncMessage = '找到此瀏覽器的舊資料，可上傳到雲端。';
          } else if (first) {
            this.data = createDefaultCeremonyData();
            this.syncState = 'loading';
            this.syncMessage = '正在建立場控資料…';
            first = false;
            this.persist();
          } else {
            this.serverData = null;
            this.renderCloudData();
          }
        } else {
          const incoming = normalizeData(value);
          this.serverData = incoming;
          this.renderCloudData();
          this.legacyDiffers = !!this.legacyData && JSON.stringify(this.legacyData) !== JSON.stringify(incoming);
          this.syncState = 'ready';
          this.refreshSyncMessage();
        }
      } catch {
        this.syncState = 'error';
        this.syncMessage = '雲端資料格式無法讀取；請勿編輯，並保留本機備份。';
      }
      first = false;
    }, error => {
      if (generation !== this.accountGeneration) return;
      this.syncState = 'error';
      this.syncMessage = `雲端讀取失敗：${error.message}`;
    });
  }

  private cloudPath(code: string): string { return `ceremonyControl/v2/${code}`; }

  private renderCloudData(): void {
    let visible = structuredClone(this.serverData || emptyData());
    for (const write of this.writes) {
      if (write.replacement) visible = structuredClone(write.replacement);
      else if (write.seed && !this.serverData) visible = structuredClone(write.seed);
      else if (write.change) visible = mergeCeremonyChange(visible, write.change);
    }
    if (JSON.stringify(visible) !== JSON.stringify(this.data)) {
      this.data = visible;
      this.lastPersonChange = null;
      if (!this.destroyed) this.dataChange.emit(structuredClone(this.data));
    }
    this.syncBaseline = structuredClone(this.data);
    this.cacheCloudData();
  }

  private refreshSyncMessage(): void {
    if (this.syncState !== 'ready') return;
    if (this.syncError) this.syncMessage = `同步失敗 · ${this.writes.length} 筆變更待重試`;
    else if (!this.connected) this.syncMessage = this.writes.length ? `離線 · ${this.writes.length} 筆變更等待同步，請保持頁面開啟` : '離線 · 重新連線後會自動同步';
    else this.syncMessage = this.writes.length ? `正在同步 ${this.writes.length} 筆變更…` : '已連線 · 即時同步';
  }

  retrySync(): void {
    this.syncError = false;
    this.refreshSyncMessage();
    void this.flushWrites();
  }

  private async flushWrites(): Promise<void> {
    if (this.writing || !this.writes.length) return;
    this.writing = true;
    const generation = this.accountGeneration;
    const code = this.accountCode;
    try {
      while (this.writes.length && generation === this.accountGeneration) {
        const write = this.writes[0];
        const eventVersion = this.cloudEventVersion;
        const saved = await this.realTimeData.transactValue(this.cloudPath(code), current => {
          if (write.seed) return current ?? structuredClone(write.seed);
          if (write.replacement) return structuredClone(write.replacement);
          if (current == null) return undefined;
          return mergeCeremonyChange(normalizeData(current), write.change!);
        });
        if (generation !== this.accountGeneration) return;
        // Firebase delivers value events before resolving the transaction. Keep any newer event.
        if (this.destroyed || eventVersion === this.cloudEventVersion) this.serverData = normalizeData(saved);
        this.writes.shift();
        this.renderCloudData();
        this.refreshSyncMessage();
      }
    } catch (error) {
      if (generation === this.accountGeneration) {
        this.syncError = true;
        if (this.writes[0]?.seed && this.syncState === 'loading') {
          this.syncState = 'error';
          this.syncMessage = '場控資料尚未建立，請重試同步';
        }
        this.refreshSyncMessage();
        this.setNotice(`雲端同步失敗，變更已保留，請重試或匯出備份：${error instanceof Error ? error.message : '未知錯誤'}`);
      }
    } finally {
      if (generation === this.accountGeneration) this.writing = false;
    }
  }

  private cacheCloudData(): void {
    if (!this.accountCode) return;
    try { localStorage.setItem(`ceremony-control-cloud-cache-${this.accountCode}`, JSON.stringify(this.data)); }
    catch { this.notice = '瀏覽器備份失敗；請匯出 JSON'; }
  }

  get quickLocations(): CeremonyLocation[] { return this.data.locations.slice(0, 3); }
  participantBadge(person: CeremonyPerson): string { return person.kind === 'delegation' ? `團體${person.memberCount ? ' · ' + person.memberCount + ' 人' : ''}` : ''; }
  participantSummary(people: CeremonyPerson[]): string {
    const delegations = people.filter(p => p.kind === 'delegation').length;
    const persons = people.length - delegations;
    return delegations ? `${persons} 人＋${delegations} 團` : `${persons} 人`;
  }
  get groupOptions(): string[] { return [...new Set([...this.data.people.map(p => p.group.trim()), ...(this.data.groupFlows || []).map(flow => flow.group)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant')); }
  groupFlows(group: string): CeremonyGroupFlow[] {
    return (this.data.groupFlows || []).filter(flow => flow.group === group).sort((a, b) => this.data.phases.indexOf(a.phase) - this.data.phases.indexOf(b.phase) || a.time.localeCompare(b.time));
  }
  get groupFlowMembers(): CeremonyPerson[] { return this.data.people.filter(person => person.group.trim() === this.groupFlowDraftGroup); }
  hasSkippedGroupFlows(person: CeremonyPerson): boolean { return this.groupFlows(person.group).some(flow => person.skippedGroupFlowIds?.includes(flow.id)); }
  restoreGroupFlows(person: CeremonyPerson): void {
    const ids = new Set(this.groupFlows(person.group).map(flow => flow.id));
    person.skippedGroupFlowIds = (person.skippedGroupFlowIds || []).filter(id => !ids.has(id));
    this.persist();
    this.setNotice(`${person.name}：已重新帶入移除的小組流程`);
  }
  groupFlowName(stage: CeremonyStage): string { return (this.data.groupFlows || []).find(flow => flow.id === stage.groupFlowId)?.group || ''; }
  hasGroupOverride(stage: CeremonyStage): boolean { return !!stage.groupFlowOverrides?.length || stage.positionX !== null || stage.positionY !== null; }
  get editingGroupStage(): CeremonyStage | undefined { return this.editorType === 'stage' ? this.data.stages.find(stage => stage.id === this.editingId && stage.groupFlowId) : undefined; }
  openGroupFlow(group: string, id: string | null = null): void {
    this.openEditor('groupFlow', id);
    this.groupFlowDraftGroup = group;
  }
  resetGroupStage(stage: CeremonyStage): void {
    const current = this.data.stages.find(item => item.id === stage.id && item.groupFlowId);
    if (!current) return;
    current.groupFlowOverrides = [];
    current.positionX = null;
    current.positionY = null;
    this.persist();
    this.setNotice('已恢復跟隨小組流程，個人執行進度保留');
  }
  get prepGroups(): { name: string; people: CeremonyPerson[] }[] {
    const term = this.groupSearch.trim().toLocaleLowerCase();
    return [...this.groupOptions, ''].map(name => ({
      name,
      people: this.data.people.filter(p => p.group === name && `${p.name} ${p.role} ${p.ceremonyRole} ${p.group}`.toLocaleLowerCase().includes(term))
        .sort((a, b) => Number(b.ceremonyRole === '組長') - Number(a.ceremonyRole === '組長') || a.name.localeCompare(b.name, 'zh-Hant'))
    })).filter(group => group.people.length > 0 || !term && this.groupFlows(group.name).length > 0);
  }
  get schedulePeople(): CeremonyPerson[] {
    const term = this.scheduleSearch.trim().toLocaleLowerCase();
    return this.data.people.filter(p => `${p.name} ${p.role} ${p.group} ${p.ceremonyRole}`.toLocaleLowerCase().includes(term));
  }
  personStages(personId: string): CeremonyStage[] {
    return this.data.stages.filter(s => s.personIds.includes(personId)).sort((a, b) => this.data.phases.indexOf(a.phase) - this.data.phases.indexOf(b.phase) || a.time.localeCompare(b.time));
  }
  nextPersonStage(personId: string): CeremonyStage | undefined { return this.personStages(personId).find(s => !s.endedAt); }
  openPersonStage(personId: string): void {
    this.openEditor('stage');
    this.stageDraft.personIds = [personId];
  }
  dispatchPersonStage(person: CeremonyPerson, stage: CeremonyStage): void {
    if (!stage.location) return this.setNotice('請先設定這筆流程的地點');
    this.updatePerson(person, '通行中', stage.location, stage);
  }
  arrivePersonStage(person: CeremonyPerson, stage: CeremonyStage): void {
    if (!stage.location) return this.setNotice('請先設定這筆流程的地點');
    this.updatePerson(person, '已到場', stage.location, stage);
  }
  moveMarker(move: CeremonyMarkerMove): void {
    if (move.mode !== this.mode) return;
    const person = this.data.people.find(p => p.id === move.personId);
    const point = normalizeStandingPosition(move);
    if (!person || !point || point.location !== '路上' && !this.data.locations.some(l => l.name === point.location)) return;
    if (this.mode === 'live') {
      if (!isCheckedIn(person)) return this.setNotice(`請先為${person.name}點名到場，再進行調度`);
      if (point.location === '路上') {
        const next = nextMovement(this.data, person);
        if (!next.destination) return this.setNotice(`${person.name}尚未設定下一站，請先新增地點或個人流程`);
        this.updatePerson(person, '通行中', next.destination, next.stage, point);
      } else {
        this.updatePerson(person, person.status !== '通行中' && person.confirmedLocation === point.location ? '已就位' : '已到場', point.location, undefined, point);
      }
      return;
    }
    if (!this.data.phases.includes(move.phase) || isTransitPhase(move.phase) || point.location === '路上') return this.setNotice('路上由下一站流程自動安排，請設定目的地的站位');
    const existing = this.personStages(person.id).filter(s => s.phase === move.phase && (!move.time || s.time <= move.time)).at(-1);
    if (!existing) {
      this.openPersonStage(person.id);
      Object.assign(this.stageDraft, point, { phase: move.phase, time: move.time });
      this.setNotice('站位已帶入，可直接儲存流程，時間與工作內容皆為選填');
      return;
    }
    this.lastPersonChange = { id: person.id, before: structuredClone(person), stagesBefore: structuredClone(this.data.stages) };
    if (existing.personIds.length > 1) {
      const ownStage = { ...structuredClone(existing), id: makeId(), personIds: [person.id], ...point };
      existing.personIds = existing.personIds.filter(id => id !== person.id);
      this.data.stages.push(ownStage);
    } else Object.assign(existing, point);
    this.persist();
    this.setNotice(`${person.name}：已儲存${move.phase}的站位 · ${point.location}`);
  }
  personLocation(person: CeremonyPerson): string {
    return [person.confirmedLocation, person.livePosition?.location === person.confirmedLocation ? venuePointLabel(person.livePosition) : ''].filter(Boolean).join(' · ') || '未確認';
  }
  get inTransitPeople(): CeremonyPerson[] { return this.checkedInPeople.filter(p => p.status === '通行中').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }

  liveTime(value: string): string {
    if (!value) return '尚未更新';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '時間不明';
    return `${date.toLocaleDateString('sv-SE') === this.today() ? '' : date.toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }) + ' '}${date.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`;
  }

  quickMove(person: CeremonyPerson, location: string): void {
    if (!location) return;
    this.updatePerson(person, '通行中', location);
  }

  get filteredContacts(): CeremonyContact[] {
    const term = this.contactSearch.trim().toLocaleLowerCase();
    return this.data.contacts.filter(c =>
      (this.contactCategory === '全部' || c.category === this.contactCategory) &&
      `${c.title} ${c.contactName} ${c.question}`.toLocaleLowerCase().includes(term)
    );
  }
  get filteredPeople(): CeremonyPerson[] {
    const term = this.peopleSearch.trim().toLocaleLowerCase();
    return this.data.people.filter(p => `${p.name} ${p.role} ${p.ceremonyRole} ${p.group} ${p.branch} ${p.phone}`.toLocaleLowerCase().includes(term));
  }
  get activeStage(): CeremonyStage | undefined { return this.data.stages.find(s => s.id === this.data.activeStageId); }
  get allFinished(): boolean { return this.data.stages.length > 0 && this.data.stages.every(s => !!s.endedAt); }
  get nextStage(): CeremonyStage | undefined {
    if (this.allFinished) return undefined;
    const index = this.activeStage ? this.data.stages.findIndex(s => s.id === this.data.activeStageId) : -1;
    return this.data.stages[index + 1];
  }
  get outstandingCount(): number { return this.data.contacts.filter(c => c.status !== '已確認').length; }
  get overdueCount(): number { return this.data.contacts.filter(c => c.status !== '已確認' && c.due && c.due < this.today()).length; }
  get unreadyCount(): number {
    const ids = new Set([...(this.activeStage?.personIds || []), ...(this.nextStage?.personIds || [])]);
    return this.data.people.filter(p => ids.has(p.id) && p.status !== '已就位' && p.status !== '執行中').length;
  }
  get unresolvedRelatedCount(): number {
    const ids = [this.activeStage?.id, this.nextStage?.id];
    return this.data.contacts.filter(c => c.status !== '已確認' && ids.includes(c.stageId)).length;
  }
  get livePeople(): CeremonyPerson[] {
    const term = this.liveSearch.trim().toLocaleLowerCase();
    const priority = (person: CeremonyPerson): number => this.activeStage?.personIds.includes(person.id) ? 0 : this.nextStage?.personIds.includes(person.id) ? 1 : 2;
    return this.data.people.filter(p => {
      const related = priority(p) < 2;
      return `${p.name} ${p.role} ${p.ceremonyRole} ${p.group} ${p.branch}`.toLocaleLowerCase().includes(term) &&
        (this.liveGroupFilter === '全部組別' || (this.liveGroupFilter === '未分組' ? !p.group : p.group === this.liveGroupFilter)) &&
        (this.liveFilter === '全部' || this.liveFilter === '未到' && !isCheckedIn(p) || this.liveFilter === '已啟用' && isCheckedIn(p) || this.liveFilter === '相關人員' && related || this.liveFilter === '未就位' && isCheckedIn(p) && p.status !== '已就位' && p.status !== '執行中');
    }).sort((a, b) => Number(isCheckedIn(b) && b.status === '通行中') - Number(isCheckedIn(a) && a.status === '通行中') || priority(a) - priority(b) || Number(b.ceremonyRole === '組長') - Number(a.ceremonyRole === '組長') || a.name.localeCompare(b.name, 'zh-Hant'));
  }

  personName(id: string): string { return this.data.people.find(p => p.id === id)?.name || '已刪除人員'; }
  stageName(id: string): string {
    const stage = this.data.stages.find(s => s.id === id);
    return stage ? stage.title || [phaseLabel(stage.phase), stage.time, stage.location].filter(Boolean).join(' · ') : '—';
  }
  personNames(ids: string[]): string { return ids.map(id => this.personName(id)).join('、') || '—'; }
  stageContacts(stageId: string): CeremonyContact[] { return this.data.contacts.filter(c => c.stageId === stageId && c.status !== '已確認'); }
  isRelated(person: CeremonyPerson): boolean { return !!(this.activeStage?.personIds.includes(person.id) || this.nextStage?.personIds.includes(person.id)); }
  relationLabel(person: CeremonyPerson): string { return this.activeStage?.personIds.includes(person.id) ? '目前環節' : this.nextStage?.personIds.includes(person.id) ? '下一環節' : ''; }
  trackById(_index: number, item: { id: string }): string { return item.id; }
  // prepGroups returns fresh objects; preserve the cards and their NgModel controls between checks.
  trackByGroup(_index: number, group: { name: string }): string { return group.name; }
  shortTime(value: string): string { return value ? new Date(value).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '尚未確認'; }
  today(): string { return new Date().toLocaleDateString('sv-SE'); }
  phoneHref(value: string): string { return `tel:${value.replace(/[^0-9+]/g, '')}`; }
  isPhone(value: string): boolean { return /^\+?[0-9\- ]+$/.test(value); }
  statusClass(value: string): string {
    if (['已確認', '已就位', '已完成'].includes(value)) return 'good';
    if (['通行中', '待回覆', '需再確認'].includes(value)) return 'warn';
    if (value === '暫離') return 'bad';
    if (value === '執行中') return 'info';
    return '';
  }

  openEditor(type: Exclude<EditorType, null>, id: string | null = null): void {
    this.notice = '';
    this.editorType = type;
    this.editingId = id;
    this.editingSnapshot = null;
    if (type === 'person') {
      const p = this.data.people.find(item => item.id === id);
      if (p) this.editingSnapshot = structuredClone(p) as unknown as Record<string, unknown>;
      this.personDraft = { kind: p?.kind || 'person', memberCount: p?.memberCount ?? null, name: p?.name || '', role: p?.role || '', ceremonyRole: p?.ceremonyRole || '', group: p?.group || '', branch: p?.branch || '', phone: p?.phone || '' };
    } else if (type === 'bulk') { this.bulkText = ''; this.bulkKind = 'person'; }
    else if (type === 'contact') {
      const c = this.data.contacts.find(item => item.id === id);
      if (c) this.editingSnapshot = structuredClone(c) as unknown as Record<string, unknown>;
      this.contactDraft = c ? { category: c.category, title: c.title, contactName: c.contactName, contactInfo: c.contactInfo, question: c.question, due: c.due, status: c.status, result: c.result, stageId: c.stageId } : this.blankContact();
    } else if (type === 'stage' || type === 'groupFlow') {
      const s = type === 'groupFlow' ? this.data.groupFlows?.find(item => item.id === id) : this.data.stages.find(item => item.id === id);
      if (s) this.editingSnapshot = structuredClone(s) as unknown as Record<string, unknown>;
      const personal = type === 'stage' ? s as CeremonyStage | undefined : undefined;
      this.groupFlowDraftGroup = type === 'groupFlow' ? (s as CeremonyGroupFlow | undefined)?.group || this.groupOptions[0] || '' : '';
      this.stageDraft = { time: s?.time || '', location: s?.location || '', phase: s?.phase || this.data.phases[0], positionX: personal?.positionX ?? null, positionY: personal?.positionY ?? null, title: s?.title || '', personIds: [...(personal?.personIds || [])], notes: s?.notes || '', checksText: s?.checks.map(c => c.text).join('\n') || '' };
    } else if (type === 'phases') { this.phaseDraftText = this.editablePhases.join('\n'); this.editingSnapshot = { phases: [...this.data.phases] }; }
    else this.locationDraft = '';
  }
  openDelegation(): void {
    this.openEditor('person');
    this.personDraft.kind = 'delegation';
    this.personDraft.group = '來賓團體';
  }
  closeEditor(): void { this.editorType = null; this.editingId = null; this.editingSnapshot = null; }
  private applyEditorFields(existing: object, fields: Record<string, unknown>): void {
    for (const [field, value] of Object.entries(fields)) {
      if (!this.editingSnapshot || JSON.stringify(this.editingSnapshot[field]) !== JSON.stringify(value)) Reflect.set(existing, field, value);
    }
  }
  toggleDraftPerson(id: string, checked: boolean): void {
    this.stageDraft.personIds = checked ? [...this.stageDraft.personIds, id] : this.stageDraft.personIds.filter(x => x !== id);
  }
  saveEditor(): void {
    const id = this.editingId;
    let addedDelegationId = '';
    if (this.editorType === 'person') {
      const name = this.personDraft.name.trim();
      const kind = this.personDraft.kind;
      if (!name) return this.setNotice(kind === 'delegation' ? '請填寫團體名稱' : '請填寫姓名');
      const memberCount = kind === 'delegation' ? normalizeMemberCount(this.personDraft.memberCount) : null;
      if (kind === 'delegation' && this.personDraft.memberCount != null && memberCount === null) return this.setNotice('團體人數請填正整數，或留空');
      if (kind === 'delegation' && this.data.people.some(p => p.id !== id && p.kind === kind && p.name === name)) return this.setNotice('已有同名團體，請編輯原資料或使用不同名稱');
      const existing = this.data.people.find(p => p.id === id);
      if (id && !existing) return this.setNotice('這筆人員／團體已在其他裝置刪除，請關閉編輯視窗');
      const fields = { kind, memberCount, name, role: this.personDraft.role.trim(), ceremonyRole: this.personDraft.ceremonyRole.trim(), group: this.personDraft.group.trim(), branch: this.personDraft.branch.trim(), phone: this.personDraft.phone.trim() };
      if (existing) this.applyEditorFields(existing, fields);
      else {
        const personId = makeId();
        this.data.people.push({ id: personId, ...fields, checkedIn: false, checkedInAt: '', status: '未確認', confirmedLocation: '', destination: '', activeScheduleId: '', updatedAt: '', livePosition: null });
        if (kind === 'delegation') addedDelegationId = personId;
      }
    } else if (this.editorType === 'bulk') {
      const lines = this.bulkText.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      if (!lines.length) return this.setNotice(this.bulkKind === 'delegation' ? '請貼上至少一個團體' : '請貼上至少一位人員');
      if (this.bulkKind === 'delegation' && lines.some(line => {
        const count = line.split(/[,，\t]/)[1]?.trim();
        return count && normalizeMemberCount(Number(count)) === null;
      })) return this.setNotice('團體人數請填正整數，或留空；名單尚未加入');
      let added = 0;
      for (const line of lines) {
        const parts = line.split(/[,，\t]/).map(x => x.trim());
        const [name, role = '', third = '', fourth = '', fifth = ''] = parts;
        if (this.bulkKind === 'delegation') {
          if (!name || this.data.people.some(p => p.kind === 'delegation' && p.name === name)) continue;
          const personId = makeId();
          this.data.people.push({ id: personId, kind: 'delegation', memberCount: normalizeMemberCount(Number(role)), name, role: '', ceremonyRole: '', group: '來賓團體', branch: '', phone: third, checkedIn: false, checkedInAt: '', status: '未確認', confirmedLocation: '', destination: '', activeScheduleId: '', updatedAt: '', livePosition: null });
          addedDelegationId = personId;
          added++;
          continue;
        }
        if (!name || this.data.people.some(p => p.kind !== 'delegation' && p.name === name && p.role === role)) continue;
        const group = parts.length >= 4 ? third : /^\+?[0-9()\-\s]{6,}$/.test(third) ? '' : third;
        const branch = parts.length >= 5 ? fourth : '';
        const phone = parts.length >= 5 ? fifth : parts.length >= 4 ? fourth : group ? '' : third;
        this.data.people.push({ id: makeId(), kind: 'person', memberCount: null, name, role, ceremonyRole: '', group, branch, phone, checkedIn: false, checkedInAt: '', status: '未確認', confirmedLocation: '', destination: '', activeScheduleId: '', updatedAt: '', livePosition: null });
        added++;
      }
      this.setNotice(this.bulkKind === 'delegation' ? `已加入 ${added} 個團體` : `已加入 ${added} 位人員`);
    } else if (this.editorType === 'contact') {
      const title = this.contactDraft.title.trim();
      if (!title) return this.setNotice('請填寫項目');
      const existing = this.data.contacts.find(c => c.id === id);
      if (id && !existing) return this.setNotice('這筆聯絡事項已在其他裝置刪除，請關閉編輯視窗');
      const fields = { ...this.contactDraft, title };
      if (existing) this.applyEditorFields(existing, fields);
      else this.data.contacts.push({ id: makeId(), ...fields });
    } else if (this.editorType === 'groupFlow') {
      const group = this.groupFlowDraftGroup.trim();
      const location = this.stageDraft.location.trim();
      if (!group || !this.groupOptions.includes(group) || !location) return this.setNotice('請指定組別與地點');
      if (!this.editablePhases.includes(this.stageDraft.phase)) return this.setNotice('請選擇有效的流程階段');
      const existing = this.data.groupFlows?.find(flow => flow.id === id);
      if (id && !existing) return this.setNotice('這筆小組流程已在其他裝置刪除，請關閉編輯視窗');
      const memberIds = this.groupFlowMembers.map(person => person.id);
      if (this.stageDraft.time && this.data.stages.some(stage => stage.groupFlowId !== id && stage.phase === this.stageDraft.phase && stage.time === this.stageDraft.time && stage.personIds.some(personId => memberIds.includes(personId)))) return this.setNotice('組員在同階段、同時間已有安排，請調整時間或編輯原流程');
      const previousChecks = new Map(existing?.checks.map(check => [check.text, check]));
      const checks = this.stageDraft.checksText.split(/\r?\n/).map(text => text.trim()).filter(Boolean).map(text => previousChecks.get(text) || { id: makeId(), text, done: false });
      const fields = { group, time: this.stageDraft.time, location, phase: this.stageDraft.phase, title: this.stageDraft.title.trim(), notes: this.stageDraft.notes, checks };
      const originalChecks = this.editingSnapshot?.['checks'] as CeremonyCheck[] | undefined;
      if (existing && originalChecks && this.stageDraft.checksText === originalChecks.map(check => check.text).join('\n')) fields.checks = existing.checks;
      if (existing) this.applyEditorFields(existing, fields);
      else (this.data.groupFlows ||= []).push({ id: makeId(), ...fields });
      if (!this.data.locations.some(item => item.name === location)) this.data.locations.push({ id: makeId(), name: location });
      this.setNotice(`${group}流程已儲存，自動套用到 ${this.participantSummary(this.groupFlowMembers)}；新加入的成員也會帶入`);
    } else if (this.editorType === 'stage') {
      const title = this.stageDraft.title.trim();
      if (!this.stageDraft.location.trim() || !this.stageDraft.personIds.length) return this.setNotice('請指定人員／團體與地點');
      if (!this.stageDraft.personIds.every(personId => this.data.people.some(p => p.id === personId))) return this.setNotice('請選擇有效的人員');
      if (this.stageDraft.time && this.data.stages.some(s => s.id !== id && s.phase === this.stageDraft.phase && s.time === this.stageDraft.time && s.personIds.some(personId => this.stageDraft.personIds.includes(personId)))) return this.setNotice('這位人員／團體在同階段、同時間已有安排，請調整時間或編輯原流程');
      const existing = this.data.stages.find(s => s.id === id);
      if (id && !existing) return this.setNotice('這筆流程已在其他裝置刪除，請關閉編輯視窗');
      if (existing?.groupFlowId) this.stageDraft.personIds = [...existing.personIds];
      const previousChecks = new Map(existing?.checks.map(c => [c.text, c]));
      const checks = this.stageDraft.checksText.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(text => previousChecks.get(text) || { id: makeId(), text, done: false });
      const fields = { time: this.stageDraft.time, location: this.stageDraft.location.trim(), phase: this.stageDraft.phase, positionX: this.stageDraft.positionX, positionY: this.stageDraft.positionY, title, personIds: [...this.stageDraft.personIds], notes: this.stageDraft.notes, checks };
      const originalChecks = this.editingSnapshot?.['checks'] as CeremonyCheck[] | undefined;
      if (existing && originalChecks && this.stageDraft.checksText === originalChecks.map(c => c.text).join('\n')) fields.checks = existing.checks;
      if (existing?.groupFlowId && this.editingSnapshot) {
        const overrides = GROUP_FLOW_FIELDS.filter(field => field === 'checks'
          ? this.stageDraft.checksText !== originalChecks?.map(check => check.text).join('\n')
          : JSON.stringify(this.editingSnapshot?.[field]) !== JSON.stringify(fields[field]));
        existing.groupFlowOverrides = [...new Set([...(existing.groupFlowOverrides || []), ...overrides])];
      }
      if (!this.data.locations.some(l => l.name === fields.location)) this.data.locations.push({ id: makeId(), name: fields.location });
      if (existing) this.applyEditorFields(existing, fields);
      else this.data.stages.push({ id: makeId(), ...fields, startedAt: '', endedAt: '' });
    } else if (this.editorType === 'phases') {
      const phases = withTransitPhases(this.phaseDraftText.split(/\r?\n/));
      if (!phases.length) return this.setNotice('請至少設定一個流程階段');
      const originalPhases = this.editingSnapshot?.['phases'] as string[] || this.data.phases;
      const removed = originalPhases.filter(p => !phases.includes(p) && (this.data.stages.some(s => s.phase === p) || this.data.groupFlows?.some(flow => flow.phase === p)));
      if (removed.length) return this.setNotice(`仍有人員流程使用「${removed.join('、')}」，請先修改那些流程的階段`);
      const phaseChange = createCeremonyChange({ ...this.data, phases: originalPhases }, { ...this.data, phases });
      if (phaseChange) this.data = mergeCeremonyChange(this.data, phaseChange);
    } else if (this.editorType === 'location') {
      const name = this.locationDraft.trim();
      if (!name) return this.setNotice('請填寫地點名稱');
      if (this.data.locations.some(l => l.name === name)) return this.setNotice('此地點已存在');
      this.data.locations.push({ id: makeId(), name });
    } else return;
    this.persist();
    this.closeEditor();
    if (addedDelegationId) this.movementPreview?.showDelegations(addedDelegationId);
  }

  deleteItem(type: 'person' | 'contact' | 'stage' | 'groupFlow' | 'location', id: string): void {
    const labels = { person: '人員', contact: '聯絡事項', stage: '流程環節', groupFlow: '小組流程', location: '地點' };
    if (!confirm(type === 'groupFlow' ? '確定刪除這筆小組流程？該組成員套用的這筆流程也會一併移除。' : `確定刪除這筆${labels[type]}？`)) return;
    if (type === 'person') {
      this.data.people = this.data.people.filter(p => p.id !== id);
      this.data.stages.forEach(s => s.personIds = s.personIds.filter(personId => personId !== id));
    } else if (type === 'contact') this.data.contacts = this.data.contacts.filter(c => c.id !== id);
    else if (type === 'groupFlow') this.data.groupFlows = (this.data.groupFlows || []).filter(flow => flow.id !== id);
    else if (type === 'stage') {
      const stage = this.data.stages.find(item => item.id === id);
      if (stage?.groupFlowId) this.data.people.filter(person => stage.personIds.includes(person.id)).forEach(person => {
        person.skippedGroupFlowIds = [...new Set([...(person.skippedGroupFlowIds || []), stage.groupFlowId!])];
      });
      this.data.stages = this.data.stages.filter(s => s.id !== id);
      this.data.contacts.forEach(c => { if (c.stageId === id) c.stageId = ''; });
      if (this.data.activeStageId === id) this.data.activeStageId = null;
    } else this.data.locations = this.data.locations.filter(l => l.id !== id);
    this.persist();
  }
  moveStage(id: string, offset: number): void {
    const index = this.data.stages.findIndex(s => s.id === id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= this.data.stages.length) return;
    [this.data.stages[index], this.data.stages[target]] = [this.data.stages[target], this.data.stages[index]];
    this.persist();
  }
  setCheck(stageId: string, checkId: string, done: boolean): void {
    const stage = this.data.stages.find(s => s.id === stageId);
    if (this.mode === 'live' && stage && !this.checkedInPeople.some(p => stage.personIds.includes(p.id))) return this.setNotice('請先點名到場，再更新檢查事項');
    const check = stage?.checks.find(c => c.id === checkId);
    if (!check) return;
    check.done = done;
    this.persist();
  }
  startStage(id: string): void {
    const stage = this.data.stages.find(s => s.id === id);
    if (!stage) return;
    const previous = this.activeStage;
    if (previous && previous.id !== id && previous.startedAt && !previous.endedAt) previous.endedAt = new Date().toISOString();
    stage.startedAt ||= new Date().toISOString();
    stage.endedAt = '';
    this.data.activeStageId = id;
    this.persist();
  }
  finishStage(id: string): void {
    const index = this.data.stages.findIndex(s => s.id === id);
    if (index < 0) return;
    const stage = this.data.stages[index];
    stage.startedAt ||= new Date().toISOString();
    stage.endedAt = new Date().toISOString();
    this.data.activeStageId = this.data.stages[index + 1]?.id || null;
    this.persist();
  }
  checkIn(person: CeremonyPerson): void {
    const current = this.data.people.find(p => p.id === person.id);
    if (!current || isCheckedIn(current)) return;
    const before = structuredClone(current);
    current.checkedIn = true;
    current.checkedInAt = new Date().toISOString();
    current.activeScheduleId = '';
    current.destination = '';
    current.livePosition = null;
    const location = this.data.locations.find(l => l.name === '會場')?.name || this.data.locations[0]?.name || '會場';
    this.updatePerson(current, '已到場', location);
    this.lastPersonChange = { id: current.id, before };
    this.movementPreview?.showCheckedInPerson(current.id);
    this.setNotice(`${current.name}已點名到場，已啟用調度`);
  }
  cancelCheckIn(person: CeremonyPerson): void {
    const current = this.data.people.find(p => p.id === person.id);
    if (!current || !isCheckedIn(current)) return;
    this.lastPersonChange = { id: current.id, before: structuredClone(current) };
    Object.assign(current, { checkedIn: false, checkedInAt: '', status: '未確認', confirmedLocation: '', destination: '', activeScheduleId: '', livePosition: null, updatedAt: new Date().toISOString() });
    this.persist();
    this.setNotice(`${current.name}已改回未到`);
  }
  updatePerson(person: CeremonyPerson, status: PersonStatus, destination?: string, scheduledStage?: CeremonyStage, standingPosition?: CeremonyStandingPosition): void {
    const current = this.data.people.find(p => p.id === person.id);
    if (!current) return;
    person = current;
    if (!isCheckedIn(person)) return this.setNotice(`請先為${person.name}點名到場，再進行調度`);
    let location = destination ?? person.destination ?? '';
    if (location === '__custom') {
      location = prompt('輸入地點名稱')?.trim() || '';
      if (!location) return;
    }
    if (status === '通行中' && !location) return this.setNotice('請先選擇目的地');
    this.lastPersonChange = { id: person.id, before: structuredClone(person) };
    const active = this.data.stages.find(s => s.id === person.activeScheduleId);
    const stage = scheduledStage || (status === '已到場' && active?.location === location ? active : undefined);
    if (stage) this.lastPersonChange.stageBefore = structuredClone(stage);
    if (location && !this.data.locations.some(l => l.name === location)) this.data.locations.push({ id: makeId(), name: location });
    person.status = status;
    person.updatedAt = new Date().toISOString();
    if (status === '通行中') {
      person.destination = location;
      person.activeScheduleId = stage?.id || '';
      if (stage) { stage.startedAt = person.updatedAt; stage.endedAt = ''; }
    }
    else if (status === '暫離') person.destination = '';
    else { person.confirmedLocation = destination || person.destination || person.confirmedLocation; person.destination = ''; }
    if (status !== '通行中') person.activeScheduleId = '';
    if (status === '已到場' && stage) stage.endedAt = person.updatedAt;
    const visibleLocation = status === '通行中' ? '路上' : person.confirmedLocation;
    person.livePosition = standingPosition || (person.livePosition?.location === visibleLocation ? person.livePosition : stage && status === '已到場' ? normalizeStandingPosition(stage) : visibleLocation ? { location: visibleLocation, positionX: null, positionY: null } : null);
    this.persist();
    this.setNotice(`${person.name}：${status} · ${status === '通行中' ? '下一站 ' + person.destination : this.personLocation(person)}`);
  }
  changePersonGroup(person: CeremonyPerson, selection: string): void {
    const group = selection === '__custom' ? prompt('輸入組別名稱')?.trim() : selection;
    if (group === undefined || group === null || group === person.group) return;
    this.lastPersonChange = { id: person.id, before: structuredClone(person), groupStagesBefore: structuredClone(this.data.stages.filter(stage => stage.groupFlowId && stage.personIds.includes(person.id))) };
    person.group = group;
    person.updatedAt = new Date().toISOString();
    this.persist();
    this.setNotice(`${person.name}：${group || '未分組'}`);
  }
  undoPerson(): void {
    if (!this.lastPersonChange) return;
    const index = this.data.people.findIndex(p => p.id === this.lastPersonChange?.id);
    if (index >= 0) this.data.people[index] = this.lastPersonChange.before;
    if (this.lastPersonChange.groupStagesBefore) {
      this.data.stages = this.data.stages.filter(stage => !stage.groupFlowId || !stage.personIds.includes(this.lastPersonChange!.id));
      this.data.stages.push(...this.lastPersonChange.groupStagesBefore);
    } else if (this.lastPersonChange.stagesBefore) this.data.stages = this.lastPersonChange.stagesBefore;
    else if (this.lastPersonChange.stageBefore) {
      const stageIndex = this.data.stages.findIndex(s => s.id === this.lastPersonChange?.stageBefore?.id);
      if (stageIndex >= 0) this.data.stages[stageIndex] = this.lastPersonChange.stageBefore;
    }
    this.lastPersonChange = null;
    this.persist();
    this.setNotice('已復原上一筆人員更新');
  }

  exportData(): void {
    this.downloadData(this.data, '交接典禮場控備份');
  }
  private downloadData(data: CeremonyData, prefix: string): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${prefix}-${this.today()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async importData(file?: File): Promise<void> {
    if (!file) return;
    try {
      const parsed = normalizeData(JSON.parse(await file.text()));
      if (!confirm('匯入備份會取代目前資料，確定繼續？')) return;
      this.data = parsed;
      this.lastPersonChange = null;
      this.persist(true);
      this.setNotice('備份已匯入');
    } catch (error) {
      this.setNotice(`匯入失敗：${error instanceof Error ? error.message : '未知錯誤'}`);
    }
  }

  private blankContact(): Omit<CeremonyContact, 'id'> {
    return { category: '人', title: '', contactName: '', contactInfo: '', question: '', due: '', status: '未聯絡', result: '', stageId: '' };
  }
  private persist(replace = false): void {
    // Send the operator's edits first; inherited copies are derived from the latest cloud state.
    const change = this.syncBaseline ? createCeremonyChange(this.syncBaseline, this.data) : null;
    reconcileGroupFlows(this.data);
    if (this.cloudSync && this.accountCode && this.currentUser) {
      this.cacheCloudData();
      const snapshot = structuredClone(this.data);
      if (replace) this.writes.push({ replacement: snapshot });
      else if (!this.syncBaseline) this.writes.push({ seed: snapshot });
      else if (change) this.writes.push({ change });
      this.syncBaseline = snapshot;
      this.syncError = false;
      this.refreshSyncMessage();
      void this.flushWrites();
    } else if (this.storageKey) {
      try { localStorage.setItem(this.storageKey, JSON.stringify(this.data)); }
      catch { this.setNotice('瀏覽器儲存失敗，請立即匯出備份'); }
    }
    this.dataChange.emit(structuredClone(this.data));
  }
  private setNotice(message: string): void { this.notice = message; }
}
