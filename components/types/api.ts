export interface VpsInterface {
  rxBytesPerSecond?: number;
  txBytesPerSecond?: number;
  rxBytesTotal?: number;
  txBytesTotal?: number;
}

export interface VpsNetwork {
  sampledAt?: string;
  rxBytesPerSecond?: number;
  txBytesPerSecond?: number;
  interfaces?: Record<string, VpsInterface>;
}

export interface VpsFilesystem {
  name?: string;
  usedBytes?: number;
  totalBytes?: number;
}

export interface VpsMonitor {
  id?: string;
  target?: string;
  protocol?: string;
  port?: number;
  intervalSeconds?: number;
  updatedAt?: string;
  enabled?: boolean;
  responseMs?: number;
  averageResponseMs1h?: number;
  minimumResponseMs1h?: number;
  maximumResponseMs1h?: number;
  packetLossPercent1h?: number;
}

export interface VpsNode {
  id: string;
  name?: string;
  status?: string;
  updatedAt?: string;
  cpuModel?: string;
  cpuPercent?: number;
  memoryUsedBytes?: number;
  memoryTotalBytes?: number;
  memoryPercent?: number;
  diskUsedBytes?: number;
  diskTotalBytes?: number;
  diskPercent?: number;
  uptimeSeconds?: number;
  os?: string;
  kernel?: string;
  cores?: number;
  threads?: number;
  loadAverage?: number[];
  agentVersion?: string;
  swapUsedBytes?: number;
  swapTotalBytes?: number;
  temperaturesCelsius?: Record<string, number>;
  cpuBreakdown?: Record<string, number>;
  cpuCorePercents?: number[];
  filesystems?: VpsFilesystem[];
  diskIo?: Record<string, number>;
  network?: VpsNetwork;
  monitors?: VpsMonitor[];
}

export interface VpsSnapshot {
  version: number;
  generatedAt: string;
  nodes: VpsNode[];
}

export interface VpsPatchNode {
  id: string;
  fields: Record<string, unknown>;
  unset: string[];
  nested?: [Array<string | number>, unknown?][];
}

export interface VpsPatch {
  baseVersion: number;
  version: number;
  generatedAt: string;
  removed: string[];
  upsert: VpsPatchNode[];
  order?: string[];
}

export interface MemoTag {
  name: string;
  count: number;
}

export interface MemoAttachment {
  url?: string;
  type?: string;
  filename?: string;
}

export interface Memo {
  name: string;
  content?: string;
  createTime?: string;
  updateTime?: string;
  pinned?: boolean;
  tags?: string[];
  attachments?: MemoAttachment[];
}

export interface MemosResponse {
  memos: Memo[];
  nextPageToken?: string;
}

export interface MemosTagsResponse {
  tags: MemoTag[];
}

export interface MemosCalendarResponse {
  month: string;
  days: Record<string, number>;
  firstDate?: string;
  lastDate?: string;
}

export interface StatusCheck {
  status?: number;
  ping?: number;
  time?: string;
}

export interface StatusMonitor {
  id?: string | number;
  name?: string;
  status?: number;
  uptime24h?: number;
  ping?: number;
  message?: string;
}

export interface StatusGroup {
  name?: string;
  monitorList?: StatusMonitor[];
}

export interface StatusNotice {
  title?: string;
  name?: string;
  message?: string;
  description?: string;
}

export interface StatusData {
  autoRefreshInterval?: string | number;
  overall?: { label?: string };
  summary?: { up?: number; total?: number };
  publicGroupList?: StatusGroup[];
  heartbeatList?: Record<string, StatusCheck[]>;
  maintenanceList?: StatusNotice[];
}

export interface IncidentItem {
  type?: string;
  message?: string;
  timestamp?: string;
}

export interface IncidentResponse {
  current: IncidentItem[];
  history: IncidentItem[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface RecentTrack {
  name?: string;
  trackId?: string;
  playedAt?: number | string;
  artists?: string[];
  album?: string;
  image?: string;
  url?: string;
}

export interface RecentTracksResponse {
  tracks: RecentTrack[];
  before?: number | string | null;
  hasMore?: boolean;
}

export interface NowPlayingTrack {
  id?: string;
  name: string;
  artists?: string[];
  artist?: string;
  album?: string;
  image?: string;
  url?: string;
  playedAt?: number;
  nowplaying?: boolean;
  playbackStale?: boolean;
  playbackSource?: string;
  progressMs?: number;
  durationMs?: number;
  contextUrl?: string;
  contextType?: string;
  shuffle?: boolean;
  repeat?: string;
}

export interface SmokeSource {
  id: string;
  name?: string;
}

export interface SmokeTarget {
  id: string;
  title?: string;
  menu?: string;
  sources?: string[];
}

export interface SmokeChartDefinition {
  id: string;
  title?: string;
  menu?: string;
  metric: string;
}

export interface SmokeManifest {
  targets: SmokeTarget[];
  sources: SmokeSource[];
  pings: number;
  step: number;
  presentation?: { charts?: SmokeChartDefinition[] };
}

export interface SmokeSample {
  source: string;
  available?: boolean;
  lossPercent?: number | null;
}

export interface SmokeSummary {
  samples: SmokeSample[];
  charts?: Record<string, { target: string; source: string }[]>;
  generatedAt?: number;
}

export interface SmokeSeries {
  start: number;
  step: number;
  rows: number[][];
}

export interface SmokeHistoryResponse {
  series?: SmokeSeries[];
}

export interface DevProject {
  name: string;
  note: string;
  href: string;
}

export type DevGroup = [string, DevProject[]];
