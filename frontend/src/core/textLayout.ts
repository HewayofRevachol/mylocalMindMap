import { parseRichContent, type NodeEntity, type TextRun } from './schema';

export interface PositionedSegment {
  text: string;
  x: number;
  width: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  highlight: string;
}

export interface LayoutTextLine {
  y: number;
  width: number;
  segments: PositionedSegment[];
}

export interface NodeTextMetrics {
  cacheKey: string;
  fontSize: number;
  lineHeight: number;
  paddingX: number;
  paddingY: number;
  contentWidth: number;
  contentHeight: number;
  boxWidth: number;
  boxHeight: number;
  lines: LayoutTextLine[];
  plainText: string;
}

const FONT_FAMILY =
  '"Inter", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif';
const CODE_FONT = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

export function buildFontString(size: number, bold: boolean, italic: boolean, code: boolean): string {
  const style = italic ? 'italic ' : '';
  const weight = bold ? '700 ' : '400 ';
  const fam = code ? CODE_FONT : FONT_FAMILY;
  const fz = code ? Math.max(11, size - 1) : size;
  return `${style}${weight}${fz}px ${fam}`;
}

export class TextLayoutCache {
  private ctx: CanvasRenderingContext2D | null = null;
  private cache = new Map<string, NodeTextMetrics>();

  private getCtx(): CanvasRenderingContext2D | null {
    if (!this.ctx && typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      this.ctx = c.getContext('2d');
    }
    return this.ctx;
  }

  public getMetrics(node: NodeEntity, depth: number): NodeTextMetrics {
    const isRoot = depth === 0 && node.node_role !== 'summary_root';
    const isPrimary = depth === 1 && node.node_role !== 'summary_root';
    const fontSize = isRoot ? 18 : isPrimary ? 15 : 13.5;
    const lineHeight = Math.round(fontSize * 1.48);
    const paddingX = isRoot ? 22 : isPrimary ? 16 : 12;
    const paddingY = isRoot ? 13 : isPrimary ? 9 : 7;
    const maxTextWidth = isRoot ? 340 : 280;
    const cacheKey = `${node.content_json}|${fontSize}|${node.node_role}|${node.is_recall}`;

    const cached = this.cache.get(node.id);
    if (cached && cached.cacheKey === cacheKey) {
      return cached;
    }

    const metrics = this.computeMetrics(
      node.content_json,
      cacheKey,
      fontSize,
      lineHeight,
      paddingX,
      paddingY,
      maxTextWidth,
      isRoot,
    );
    this.cache.set(node.id, metrics);
    return metrics;
  }

  public getPlainText(node: NodeEntity): string {
    const existing = this.cache.get(node.id);
    if (existing && existing.cacheKey.startsWith(node.content_json + '|')) {
      return existing.plainText;
    }
    const paras = parseRichContent(node.content_json);
    return paras.map((p) => p.runs.map((r) => r.text || '').join('')).join('\n');
  }

  public pruneUnused(activeIds: Set<string>): void {
    for (const id of this.cache.keys()) {
      if (!activeIds.has(id)) this.cache.delete(id);
    }
  }

  private computeMetrics(
    contentJson: string,
    cacheKey: string,
    fontSize: number,
    lineHeight: number,
    paddingX: number,
    paddingY: number,
    maxTextWidth: number,
    isRoot: boolean,
  ): NodeTextMetrics {
    const ctx = this.getCtx();
    const paras = parseRichContent(contentJson);
    const lines: LayoutTextLine[] = [];
    const plainLines: string[] = [];

    const measure = (text: string, run: TextRun): number => {
      if (!text) return 0;
      if (!ctx) return text.length * fontSize * 0.65;
      ctx.font = buildFontString(fontSize, !!run.bold || isRoot, !!run.italic, !!run.code);
      const extra = run.code ? 6 : 0;
      return ctx.measureText(text).width + extra;
    };

    for (const para of paras) {
      const paraText = para.runs.map((r) => r.text || '').join('');
      plainLines.push(paraText);

      if (para.runs.length === 0 || paraText.length === 0) {
        lines.push({ y: lines.length * lineHeight, width: 0, segments: [] });
        continue;
      }

      let curSegments: PositionedSegment[] = [];
      let curX = 0;

      const flushLine = () => {
        lines.push({ y: lines.length * lineHeight, width: curX, segments: curSegments });
        curSegments = [];
        curX = 0;
      };

      for (const run of para.runs) {
        const text = run.text || '';
        if (!text) continue;
        // Tokenize by spaces or CJK chars for crisp wrapping
        const tokens = text.match(/(\s+|[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+|[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])/g) ?? [text];
        let buf = '';
        let bufW = 0;

        const pushBuf = () => {
          if (!buf) return;
          curSegments.push({
            text: buf,
            x: curX,
            width: bufW,
            bold: !!run.bold || isRoot,
            italic: !!run.italic,
            underline: !!run.underline,
            strike: !!run.strike,
            code: !!run.code,
            highlight: run.highlight || '',
          });
          curX += bufW;
          buf = '';
          bufW = 0;
        };

        for (const tok of tokens) {
          const w = measure(tok, run);
          if (curX + bufW + w > maxTextWidth && (curX > 0 || bufW > 0)) {
            pushBuf();
            flushLine();
            if (tok.trim() === '') continue;
          }
          buf += tok;
          bufW += w;
        }
        pushBuf();
      }
      flushLine();
    }

    if (lines.length === 0) {
      lines.push({ y: 0, width: 0, segments: [] });
    }
    const contentWidth = Math.max(40, ...lines.map((l) => l.width));
    const contentHeight = Math.max(lineHeight, lines.length * lineHeight);
    return {
      cacheKey,
      fontSize,
      lineHeight,
      paddingX,
      paddingY,
      contentWidth,
      contentHeight,
      boxWidth: Math.ceil(contentWidth + paddingX * 2),
      boxHeight: Math.ceil(contentHeight + paddingY * 2),
      lines,
      plainText: plainLines.join('\n'),
    };
  }
}
