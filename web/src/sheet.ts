import { move, slip, arrest, SPRING } from './motion';

/** A pull further than this closes the panel. */
const PULL_PX = 80;

/** Opens a panel from the bottom. The dialog is open, and modal, from the first moment. */
export function openSheet(dlg: HTMLDialogElement): void {
  arrest(dlg);
  dlg.style.translate = '';
  dlg.showModal();
  move(dlg, [{ translate: '0 60%', opacity: 0.4 }, {}], 260, { easing: 'cubic-bezier(.2, 1.15, .4, 1)' });
  move(dlg, [{ opacity: 0 }, {}], 200, { pseudoElement: '::backdrop' });
}

/**
 * Once for each panel: it can be closed by tapping outside it or by pulling its top edge down, and
 * however it closes it is seen slipping away.
 */
export function wireSheet(dlg: HTMLDialogElement): void {
  const outside = (e: MouseEvent) => {
    const r = dlg.getBoundingClientRect();
    return e.target === dlg && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right);
  };
  // Only a tap that began and ended outside: a finger that slid off the panel does not close it.
  let tap: { x: number; y: number } | null = null;
  dlg.addEventListener('pointerdown', (e) => (tap = outside(e) ? { x: e.clientX, y: e.clientY } : null));
  dlg.addEventListener('click', (e) => {
    if (tap && outside(e) && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10) dlg.close();
    tap = null;
  });

  let from: number | null = null;
  let pulled = 0;
  let left = 0;
  dlg.addEventListener('pointerdown', (e) => {
    const head = (e.target as Element).closest('.head');
    if (!head || (e.target as Element).closest('button')) return;
    from = e.clientY;
    pulled = 0;
    head.setPointerCapture(e.pointerId);
  });
  dlg.addEventListener('pointermove', (e) => {
    if (from === null) return;
    pulled = Math.max(0, e.clientY - from);
    dlg.style.translate = `0 ${pulled}px`;
  });
  const up = () => {
    if (from === null) return;
    from = null;
    if (pulled > PULL_PX) {
      left = pulled;
      dlg.close();
      return;
    }
    dlg.style.translate = '';
    move(dlg, [{ translate: `0 ${pulled}px` }, {}], 200, { easing: SPRING });
  };
  dlg.addEventListener('pointerup', up);
  dlg.addEventListener('pointercancel', up);

  dlg.addEventListener('close', () => {
    const start = left;
    left = 0;
    from = null;
    dlg.style.translate = '';
    // Opened again already: nothing is leaving.
    if (!dlg.open) slip(dlg, [{ translate: `0 ${start}px` }, { translate: `0 ${start + 260}px`, opacity: 0 }], 170);
  });
}
