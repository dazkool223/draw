import './style.css';
import { Document } from './document';
import { CanvasView } from './canvas-view';
import { buildToolbar, type ToolState } from './toolbar';
import { UndoStack } from './undo';

const tool: ToolState = { kind: 'pen', colour: '#000000', penWidth: 100, eraserWidth: 600 };
const doc = new Document();
const undoStack = new UndoStack();

const refresh = () => toolbar.setUndoEnabled(undoStack.canUndo && !view.drawing);

const view = new CanvasView(document.getElementById('paper')!, doc, {
  getPen: () => ({
    kind: tool.kind,
    colour: tool.colour,
    width: tool.kind === 'pen' ? tool.penWidth : tool.eraserWidth,
  }),
  onFinish: (s) => undoStack.push(s.id),
  onDrawingChange: () => refresh(),
});

const toolbar = buildToolbar(document.getElementById('toolbar')!, tool, () => {
  // Undoing in the middle of a stroke would be ambiguous, so it waits until the finger lifts.
  if (view.drawing) return;
  const id = undoStack.pop();
  if (id) doc.remove(id);
  refresh();
});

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
