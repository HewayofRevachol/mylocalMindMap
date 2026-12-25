export type LayoutType = 'logic_right' | 'mindmap_balanced';
export type NodeRole = 'normal' | 'summary_root';
export type NodeSide = 'left' | 'right' | null;
export type MasteryLevel = 0 | 1 | 2 | 3;

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  highlight?: string;
}

export interface Paragraph {
  runs: TextRun[];
}

export type RichContent = Paragraph[];

export interface MapMeta {
  id: string;
  title: string;
  root_id: string;
  layout_type: LayoutType;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface NodeEntity {
  id: string;
  map_id: string;
  parent_id: string | null;
  node_role: NodeRole;
  side: NodeSide;
  sort_order: number;
  content_json: string;
  collapsed: number;
  is_recall: number;
  mastery: MasteryLevel;
  style_json: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface BoundaryEntity {
  id: string;
  map_id: string;
  parent_id: string;
  start_node_id: string;
  end_node_id: string;
  label: string;
  style_json: string;
  deleted_at: number | null;
}

export interface SummaryEntity {
  id: string;
  map_id: string;
  parent_id: string;
  start_node_id: string;
  end_node_id: string;
  summary_root_id: string;
  style_json: string;
  deleted_at: number | null;
}

export interface RelationshipEntity {
  id: string;
  map_id: string;
  source_node_id: string;
  target_node_id: string;
  label: string;
  ctrl_json: string;
  style_json: string;
  deleted_at: number | null;
}

export interface NodeLinkEntity {
  id: string;
  map_id: string;
  source_node_id: string;
  target_node_id: string;
  label: string;
  created_at: number;
  deleted_at: number | null;
}

export interface SRSCardEntity {
  node_id: string;
  map_id: string;
  state: number;
  step: number;
  due: number;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  last_review: number | null;
}

export interface RatingPreview {
  rating: 1 | 2 | 3 | 4;
  label: string;
  due: number;
  interval_label: string;
}

export interface SRSQueueItem {
  card: SRSCardEntity;
  previews: RatingPreview[];
}

export interface MapSnapshot {
  map: MapMeta;
  nodes: NodeEntity[];
  boundaries: BoundaryEntity[];
  summaries: SummaryEntity[];
  relationships: RelationshipEntity[];
  node_links: NodeLinkEntity[];
  srs_cards: SRSCardEntity[];
}

export interface DocState {
  map: MapMeta;
  nodes: Record<string, NodeEntity>;
  boundaries: Record<string, BoundaryEntity>;
  summaries: Record<string, SummaryEntity>;
  relationships: Record<string, RelationshipEntity>;
  node_links: Record<string, NodeLinkEntity>;
  srs_cards: Record<string, SRSCardEntity>;
}

export interface MutationBatch {
  upserts: {
    nodes?: NodeEntity[];
    boundaries?: BoundaryEntity[];
    summaries?: SummaryEntity[];
    relationships?: RelationshipEntity[];
    node_links?: NodeLinkEntity[];
  };
  soft_deletes: {
    nodes?: string[];
    boundaries?: string[];
    summaries?: string[];
    relationships?: string[];
    node_links?: string[];
  };
}

export interface RelCtrlOffset {
  c1x?: number;
  c1y?: number;
  c2x?: number;
  c2y?: number;
}

/** Pure TS UUIDv7 generator for optimistic client-side IDs. */
export function generateId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const ts = Date.now();
  bytes[0] = (ts / 0x10000000000) & 0xff;
  bytes[1] = (ts / 0x100000000) & 0xff;
  bytes[2] = (ts / 0x1000000) & 0xff;
  bytes[3] = (ts / 0x10000) & 0xff;
  bytes[4] = (ts / 0x100) & 0xff;
  bytes[5] = ts & 0xff;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createPlainContent(text: string): string {
  const lines = text.split('\n');
  const paras: RichContent = lines.map((line) => ({
    runs: line.length > 0 ? [{ text: line }] : [],
  }));
  return JSON.stringify(paras);
}

export function parseRichContent(contentJson: string): RichContent {
  try {
    const parsed = JSON.parse(contentJson);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((p) => ({
        runs: Array.isArray(p?.runs) ? p.runs : [],
      }));
    }
  } catch {
    // fallback
  }
  return [{ runs: [{ text: '' }] }];
}

export function richContentToPlainText(contentJson: string): string {
  const paras = parseRichContent(contentJson);
  return paras.map((p) => p.runs.map((r) => r.text || '').join('')).join('\n');
}
