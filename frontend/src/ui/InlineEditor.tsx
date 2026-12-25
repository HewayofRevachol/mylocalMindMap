import { useEffect, useRef } from 'react';
import { Editor, type JSONContent } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import HardBreak from '@tiptap/extension-hard-break';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Underline from '@tiptap/extension-underline';
import Strike from '@tiptap/extension-strike';
import Highlight from '@tiptap/extension-highlight';
import Code from '@tiptap/extension-code';
import History from '@tiptap/extension-history';
import { parseRichContent, type Paragraph as CoreParagraph, type TextRun } from '../core/schema';

export interface InlineEditorProps {
  nodeId: string;
  initialContentJson: string;
  screenX: number;
  screenY: number;
  worldWidth: number;
  worldHeight: number;
  paddingX: number;
  paddingY: number;
  fontSize: number;
  lineHeight: number;
  borderRadius: number;
  scale: number;
  isRoot: boolean;
  isSummaryRoot: boolean;
  autofocusMode: 'all' | 'end';
  onCommit: (contentJson: string, addChildAfter?: boolean) => void;
  onCancel: () => void;
}

function richContentToTiptapDoc(contentJson: string): JSONContent {
  const paras = parseRichContent(contentJson);
  return {
    type: 'doc',
    content: paras.map((p) => {
      const children: JSONContent[] = [];
      for (const r of p.runs) {
        if (!r.text) continue;
        const marks: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
        if (r.bold) marks.push({ type: 'bold' });
        if (r.italic) marks.push({ type: 'italic' });
        if (r.underline) marks.push({ type: 'underline' });
        if (r.strike) marks.push({ type: 'strike' });
        if (r.code) marks.push({ type: 'code' });
        if (r.highlight) marks.push({ type: 'highlight', attrs: { color: r.highlight } });
        children.push({
          type: 'text',
          text: r.text,
          ...(marks.length > 0 ? { marks } : {}),
        });
      }
      return {
        type: 'paragraph',
        ...(children.length > 0 ? { content: children } : {}),
      };
    }),
  };
}

function tiptapDocToRichContent(doc: JSONContent): string {
  const paras: CoreParagraph[] = [];
  for (const node of doc.content ?? []) {
    if (node.type !== 'paragraph') continue;
    let currentRuns: TextRun[] = [];
    for (const child of node.content ?? []) {
      if (child.type === 'hardBreak') {
        paras.push({ runs: currentRuns });
        currentRuns = [];
        continue;
      }
      if (child.type === 'text' && child.text) {
        const run: TextRun = { text: child.text };
        for (const m of child.marks ?? []) {
          if (m.type === 'bold') run.bold = true;
          if (m.type === 'italic') run.italic = true;
          if (m.type === 'underline') run.underline = true;
          if (m.type === 'strike') run.strike = true;
          if (m.type === 'code') run.code = true;
          if (m.type === 'highlight') run.highlight = String(m.attrs?.color || '#fef08a');
        }
        currentRuns.push(run);
      }
    }
    paras.push({ runs: currentRuns });
  }
  if (paras.length === 0) paras.push({ runs: [] });
  return JSON.stringify(paras);
}

export function InlineEditor(props: InlineEditorProps) {
  const {
    nodeId,
    initialContentJson,
    screenX,
    screenY,
    worldWidth,
    worldHeight,
    paddingX,
    paddingY,
    fontSize,
    lineHeight,
    borderRadius,
    scale,
    isRoot,
    isSummaryRoot,
    autofocusMode,
    onCommit,
    onCancel,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const finishedRef = useRef(false);

  const commitNow = (addChildAfter = false) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const ed = editorRef.current;
    const json = ed ? tiptapDocToRichContent(ed.getJSON()) : initialContentJson;
    onCommit(json, addChildAfter);
  };

  const cancelNow = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCancel();
  };

  useEffect(() => {
    finishedRef.current = false;
    const el = hostRef.current;
    if (!el) return;

    const editor = new Editor({
      element: el,
      extensions: [
        Document,
        Paragraph,
        Text,
        HardBreak,
        Bold,
        Italic,
        Underline,
        Strike,
        Highlight.configure({ multicolor: true }),
        Code,
        History,
      ],
      content: richContentToTiptapDoc(initialContentJson),
      autofocus: autofocusMode,
      editorProps: {
        handleKeyDown: (_view, event) => {
          if (event.isComposing || event.keyCode === 229) return false;
          if (event.key === 'Escape') {
            event.preventDefault();
            cancelNow();
            return true;
          }
          if (event.key === 'Tab') {
            event.preventDefault();
            commitNow(true);
            return true;
          }
          if (event.key === 'Enter') {
            if (event.shiftKey || event.altKey) {
              // Insert explicit multiline paragraph break
              event.preventDefault();
              editor.commands.splitBlock();
              return true;
            }
            event.preventDefault();
            commitNow(false);
            return true;
          }
          const mod = event.ctrlKey || event.metaKey;
          if (mod && event.shiftKey && event.key.toLowerCase() === 'h') {
            event.preventDefault();
            editor.chain().focus().toggleHighlight({ color: '#fef08a' }).run();
            return true;
          }
          return false;
        },
      },
    });
    editorRef.current = editor;
    return () => {
      editor.destroy();
      editorRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  const runFmt = (fn: (ed: Editor) => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (editorRef.current) fn(editorRef.current);
  };

  const maxWorldW = (isRoot ? 340 : 280) + paddingX * 2;
  const boxCls = `inline-editor-box${isRoot ? ' is-root' : isSummaryRoot ? ' is-summary' : ''}`;

  return (
    <div
      className="inline-editor-wrap"
      data-editor-overlay="true"
      style={{
        left: screenX,
        top: screenY,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="inline-editor-toolbar">
        <button className="inline-fmt-btn" title="加粗 Ctrl+B" onMouseDown={runFmt((ed) => ed.chain().focus().toggleBold().run())}>
          B
        </button>
        <button className="inline-fmt-btn" title="斜体 Ctrl+I" onMouseDown={runFmt((ed) => ed.chain().focus().toggleItalic().run())}>
          <i>I</i>
        </button>
        <button className="inline-fmt-btn" title="下划线 Ctrl+U" onMouseDown={runFmt((ed) => ed.chain().focus().toggleUnderline().run())}>
          <u>U</u>
        </button>
        <button className="inline-fmt-btn" title="删除线" onMouseDown={runFmt((ed) => ed.chain().focus().toggleStrike().run())}>
          <s>S</s>
        </button>
        <button
          className="inline-fmt-btn"
          title="高亮 Ctrl+Shift+H"
          onMouseDown={runFmt((ed) => ed.chain().focus().toggleHighlight({ color: '#fef08a' }).run())}
        >
          高亮
        </button>
        <button className="inline-fmt-btn" title="行内代码 Ctrl+E" onMouseDown={runFmt((ed) => ed.chain().focus().toggleCode().run())}>
          {'</>'}
        </button>
        <button className="inline-fmt-btn" title="确认 Enter" onMouseDown={(e) => { e.preventDefault(); commitNow(false); }}>
          ✓
        </button>
      </div>
      <div
        ref={hostRef}
        className={boxCls}
        style={{
          minWidth: worldWidth,
          minHeight: worldHeight,
          maxWidth: maxWorldW,
          padding: `${paddingY}px ${paddingX}px`,
          fontSize: `${fontSize}px`,
          lineHeight: `${lineHeight}px`,
          fontWeight: isRoot ? 700 : 400,
          borderRadius: `${borderRadius}px`,
          transform: `scale(${scale})`,
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as HTMLElement | null;
          if (next && next.closest('[data-editor-overlay="true"]')) return;
          commitNow(false);
        }}
      />
    </div>
  );
}
