import './style.css';
import { Document } from './document';
import { CanvasView, type Pen } from './canvas-view';
import { buildToolbar } from './toolbar';

const pen: Pen = { colour: '#000000', width: 100 };
const paper = document.getElementById('paper')!;
buildToolbar(document.getElementById('toolbar')!, pen);
new CanvasView(paper, new Document(), () => pen);

// Safari ignores user-scalable=no; block pinch zoom explicitly (touch-action covers double-tap).
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(t, (e) => e.preventDefault());
}
// Size the square paper to the largest square that fits the stage.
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
