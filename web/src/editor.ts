import { Document, type Stroke } from './document';
import { CanvasView } from './canvas-view';
import type { Moment } from './clock';
import { move, setInking } from './motion';
import type { LineHooks } from './line-sender';
import { buildToolbar, type Toolbar, type ToolState } from './toolbar';
import { UndoStack } from './undo';
import { mountStats, recordRaw } from './stats';

/** What the page does about lines the person finishes and takes back. The canvas itself knows no network. */
export interface EditorHooks {
  /** Each part of a finished line, after it is on the canvas. */
  onStroke?: (stroke: Stroke) => void;
  /** A line was undone: all its parts are already off the canvas. */
  onUndo?: (group: string) => void;
  /** The line under the finger, as it grows. */
  line?: LineHooks;
  /** The person drew, or used a button that shows the whole drawing. */
  onInterrupt?: () => void;
  /** Another person's line that is measured has appeared. */
  onAppeared?: (began: Moment) => void;
}

export interface Editor {
  doc: Document;
  view: CanvasView;
  undoStack: UndoStack;
  hooks: EditorHooks;
  refresh(): void;
  addClear: Toolbar['addClear'];
  closeTray(): void;
}

/** Builds the canvas and toolbar inside the page's #paper and #toolbar. */
export function mountEditor(): Editor {
  const tool: ToolState = { kind: 'pen', colour: '#000000', penWidth: 100, eraserWidth: 600 };
  const doc = new Document();
  const undoStack = new UndoStack();
  const hooks: EditorHooks = {};

  const refresh = () => {
    toolbar.setUndoEnabled(undoStack.canUndo && !view.drawing);
    toolbar.setReplay(view.replaying, doc.strokes.length > 0 && !view.drawing);
  };

  const view = new CanvasView(document.getElementById('paper')!, doc, {
    getPen: () => ({
      kind: tool.kind,
      colour: tool.colour,
      width: tool.kind === 'pen' ? tool.penWidth : tool.eraserWidth,
    }),
    onFinish: (group, raw) => {
      undoStack.push(group);
      recordRaw(group, raw);
    },
    onDrawingChange: () => {
      setInking(view.drawing);
      refresh();
    },
    onReplayChange: () => refresh(),
    onInterrupt: () => hooks.onInterrupt?.(),
    line: {
      start: (s) => hooks.line?.start(s),
      point: (x, y, t) => hooks.line?.point(x, y, t),
      end: (x, y, parts) => hooks.line?.end(x, y, parts),
      abort: () => hooks.line?.abort(),
    },
    onAppeared: (began) => hooks.onAppeared?.(began),
  });

  const toolbar = buildToolbar(
    document.getElementById('toolbar')!,
    tool,
    () => {
      // Undoing in the middle of a stroke would be ambiguous, so it waits until the finger lifts.
      if (view.drawing) return;
      view.interrupt();
      const group = undoStack.pop();
      if (group) {
        doc.removeGroup(group);
        hooks.onUndo?.(group);
        move(document.getElementById('paper'), [{}, { translate: '-6px 0' }, { translate: '2px 0' }, {}], 200);
      }
      refresh();
    },
    () => {
      const playing = view.replaying;
      view.interrupt();
      if (!playing) view.startReplay();
    },
  );
  doc.onChange((c) => {
    // Only a line this person drew is an 'add'. Lines from the database arrive as a 'merge' and are never saved again.
    if (c.type === 'add') hooks.onStroke?.(c.stroke);
    refresh();
  });
  mountStats(doc);

  // Safari ignores user-scalable=no; block pinch zoom explicitly (touch-action covers double-tap).
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(t, (e) => e.preventDefault());
  }
  // Size the square paper to the largest square that fits the stage.
  const paper = document.getElementById('paper')!;
  const stage = document.getElementById('stage')!;
  function fit(w: number, h: number): void {
    const s = Math.floor(Math.min(w, h));
    paper.style.width = paper.style.height = `${Math.max(s, 0)}px`;
  }
  new ResizeObserver(([e]) => fit(e.contentRect.width, e.contentRect.height)).observe(stage);
  const cs = getComputedStyle(stage);
  fit(
    stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
  );

  return { doc, view, undoStack, hooks, refresh, addClear: toolbar.addClear, closeTray: toolbar.close };
}
