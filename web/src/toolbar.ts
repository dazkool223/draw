import { icon, squiggle } from './icons';
import { arrest, calm, move, slip, SPRING, stagger } from './motion';

export const COLOURS: Array<[string, string]> = [
  ['Black', '#000000'],
  ['Red', '#e53935'],
  ['Orange', '#fb8c00'],
  ['Yellow', '#fdd835'],
  ['Green', '#43a047'],
  ['Blue', '#1e88e5'],
  ['Purple', '#8e24aa'],
  ['Brown', '#6d4c41'],
];

// Canvas units out of 10,000. The largest eraser is bigger than the largest pen.
export const PEN_SIZES: Array<[string, number]> = [
  ['Small', 40],
  ['Medium', 100],
  ['Large', 220],
];
export const ERASER_SIZES: Array<[string, number]> = [
  ['Small', 250],
  ['Medium', 600],
  ['Large', 1200],
];

export interface ToolState {
  kind: 'pen' | 'eraser';
  colour: string;
  penWidth: number;
  eraserWidth: number;
}

function group(label: string, className = ''): HTMLElement {
  const g = document.createElement('div');
  g.className = `group ${className}`.trim();
  g.setAttribute('role', 'radiogroup');
  g.setAttribute('aria-label', label);
  return g;
}

function button(className: string, label?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  if (label) b.setAttribute('aria-label', label);
  return b;
}

function radio(name: string, pick: () => void, siblings: () => HTMLElement[]): HTMLButtonElement {
  const b = button('', name);
  b.setAttribute('role', 'radio');
  b.addEventListener('click', () => {
    siblings().forEach((s) => s.setAttribute('aria-checked', String(s === b)));
    pick();
  });
  return b;
}

function dab(colour: string): HTMLElement {
  const d = document.createElement('span');
  d.className = 'dab';
  d.style.setProperty('--c', colour);
  return d;
}

/** Draws a line in as if it were being made. */
function sketch(el: Element): void {
  el.querySelectorAll('path').forEach((p) => {
    p.setAttribute('pathLength', '1');
    const a = move(p, [{ strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDasharray: 1, strokeDashoffset: 0 }], 260);
    if (a) a.onfinish = () => p.removeAttribute('pathLength');
    else p.removeAttribute('pathLength');
  });
}

const wobble = (b: Element, frames: Keyframe[], ms = 320) => move(b.querySelector('svg'), frames, ms);

export interface Toolbar {
  setUndoEnabled(enabled: boolean): void;
  /** The replay button reads "Replay", or "Skip" while a replay is playing, when it is always in view. */
  setReplay(playing: boolean, enabled: boolean): void;
  /** Adds the Clear button, which only a drawing on the server has. `open` gets the button to return to. */
  addClear(open: (button: HTMLElement) => void): void;
  /** Closes the tray or the "more" menu. */
  close(): void;
}

/**
 * One row of tools. Colour and size open a tray above it, which stays until the person draws or
 * taps elsewhere; Replay and Clear wait behind "more".
 */
export function buildToolbar(host: HTMLElement, tool: ToolState, onUndo: () => void, onReplay: () => void): Toolbar {
  const tools = group('Tool', 'tools');
  const colours = group('Colour', 'colours');
  const penSizes = group('Pen size', 'sizes');
  const eraserSizes = group('Eraser size', 'sizes');
  const toolBtns: HTMLElement[] = [];
  const cBtns: HTMLElement[] = [];

  const colourBtn = button('colour');
  const sizeBtn = button('size');
  const dots = button('more', 'More');
  dots.append(icon('dots'));
  for (const b of [colourBtn, sizeBtn, dots]) {
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-controls', 'tray');
  }

  /** What the row shows of the choices made: the sizes for this tool, the colour and the size. */
  const show = () => {
    penSizes.hidden = tool.kind !== 'pen';
    eraserSizes.hidden = tool.kind !== 'eraser';
    tools.dataset.on = tool.kind;
    const colour = COLOURS.find(([, c]) => c === tool.colour)!;
    colourBtn.replaceChildren(dab(colour[1]));
    colourBtn.setAttribute('aria-label', `Colour: ${colour[0]}`);
    const sizes = tool.kind === 'pen' ? PEN_SIZES : ERASER_SIZES;
    const at = sizes.findIndex(([, w]) => w === (tool.kind === 'pen' ? tool.penWidth : tool.eraserWidth));
    sizeBtn.replaceChildren(squiggle(at));
    sizeBtn.setAttribute('aria-label', `Size: ${sizes[at][0]}`);
  };
  const mark = (btns: HTMLElement[], on: HTMLElement) => btns.forEach((s) => s.setAttribute('aria-checked', String(s === on)));

  const penBtn = radio(
    'Pen',
    () => {
      tool.kind = 'pen';
      show();
      wobble(penBtn, [{}, { rotate: '-14deg', translate: '-2px 1px' }, { rotate: '9deg', translate: '2px 0' }, {}]);
    },
    () => toolBtns,
  );
  const eraserBtn = radio(
    'Eraser',
    () => {
      tool.kind = 'eraser';
      show();
      wobble(eraserBtn, [{}, { translate: '-4px 1px' }, { translate: '4px 0' }, { translate: '-3px 1px' }, {}]);
    },
    () => toolBtns,
  );
  penBtn.append(icon('pen'));
  eraserBtn.append(icon('eraser'));
  toolBtns.push(penBtn, eraserBtn);
  mark(toolBtns, penBtn);
  tools.append(penBtn, eraserBtn);

  const undo = button('undo', 'Undo');
  undo.append(icon('undo'));
  undo.disabled = true;
  undo.addEventListener('click', () => {
    wobble(undo, [{}, { rotate: '-50deg' }, {}], 260);
    onUndo();
  });

  /** The chosen colour hops from the tray to the row. */
  const hop = (from: HTMLElement) => {
    const to = colourBtn.firstElementChild!.getBoundingClientRect();
    const a = from.getBoundingClientRect();
    const flying = from.cloneNode() as HTMLElement;
    flying.classList.add('fly');
    flying.style.left = `${a.left}px`;
    flying.style.top = `${a.top}px`;
    if (calm()) return;
    document.body.append(flying);
    const x = to.left - a.left;
    const y = to.top - a.top;
    const flight = move(flying, [{}, { translate: `${x / 2}px ${y / 2 - 34}px`, scale: '1.2' }, { translate: `${x}px ${y}px` }], 260, { easing: 'ease-in-out' });
    if (!flight) return flying.remove();
    flight.onfinish = () => {
      flying.remove();
      move(colourBtn.firstElementChild, [{ scale: '1.35' }, {}], 200, { easing: SPRING });
    };
  };

  for (const [name, value] of COLOURS) {
    const b = radio(
      name,
      () => {
        tool.colour = value;
        tool.kind = 'pen';
        mark(toolBtns, penBtn);
        show();
        move(b.firstElementChild, [{ scale: '.7' }, { scale: '1.15' }, {}], 220);
        hop(b.firstElementChild as HTMLElement);
      },
      () => cBtns,
    );
    b.className = 'swatch';
    b.append(dab(value));
    b.setAttribute('aria-checked', String(value === tool.colour));
    cBtns.push(b);
    colours.appendChild(b);
  }

  const fill = (g: HTMLElement, label: string, sizes: Array<[string, number]>, current: number, set: (w: number) => void) => {
    const btns: HTMLElement[] = [];
    sizes.forEach(([name, width], i) => {
      const b = radio(
        `${name} ${label}`,
        () => {
          set(width);
          show();
          sketch(b);
          sketch(sizeBtn);
        },
        () => btns,
      );
      b.className = 'size-choice';
      b.append(squiggle(i));
      b.setAttribute('aria-checked', String(width === current));
      btns.push(b);
      g.appendChild(b);
    });
  };
  fill(penSizes, 'pen', PEN_SIZES, tool.penWidth, (w) => (tool.penWidth = w));
  fill(eraserSizes, 'eraser', ERASER_SIZES, tool.eraserWidth, (w) => (tool.eraserWidth = w));
  show();

  // ---------------------------------------------------------------- the tray

  const tray = document.createElement('div');
  tray.id = 'tray';
  tray.hidden = true;
  tray.setAttribute('role', 'group');
  const choices = document.createElement('div');
  choices.id = 'choices';
  choices.append(colours, penSizes, eraserSizes);
  const menu = document.createElement('div');
  menu.id = 'menu';
  tray.append(choices, menu);

  let opener: HTMLButtonElement | null = null;

  const shut = () => {
    if (!opener) return;
    opener.setAttribute('aria-expanded', 'false');
    opener = null;
    tray.hidden = true;
    slip(tray, [{}, { opacity: 0, translate: '0 12px', scale: '.94' }], 130);
  };

  const toggle = (b: HTMLButtonElement, byKeyboard: boolean) => {
    if (opener === b) return shut();
    const more = b === dots;
    // Colour and size share the tray, so going from one to the other only points at the other part.
    const same = opener !== null && menu.hidden === !more;
    opener?.setAttribute('aria-expanded', 'false');
    opener = b;
    b.setAttribute('aria-expanded', 'true');
    const sizes = tool.kind === 'pen' ? penSizes : eraserSizes;
    if (same) stagger((b === sizeBtn ? sizes : colours).children, 14, { scale: '.8' });
    else {
      arrest(tray);
      choices.hidden = more;
      menu.hidden = !more;
      tray.setAttribute('aria-label', more ? 'More' : 'Colour and size');
      tray.hidden = false;
      move(tray, [{ opacity: 0, translate: '0 16px', scale: '.94' }, {}], 200, { easing: SPRING });
      stagger(more ? menu.children : [...colours.children, ...sizes.children], more ? 45 : 14);
    }
    // A keyboard or screen reader is taken into what has just opened.
    if (byKeyboard) {
      const part = more ? menu : b === sizeBtn ? sizes : colours;
      (part.querySelector<HTMLElement>('[aria-checked=true]') ?? part.querySelector<HTMLElement>('button:enabled'))?.focus();
    }
  };
  for (const b of [colourBtn, sizeBtn, dots]) b.addEventListener('click', (e) => toggle(b, e.detail === 0));

  // A tap anywhere else closes it. On the paper the same tap starts its line, which counts.
  document.addEventListener('pointerdown', (e) => {
    if (opener && !(e.target as Element).closest('#tray, .row, [data-replay]')) shut();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !opener) return;
    const back = opener;
    shut();
    back.focus();
  });

  // ---------------------------------------------------------------- replay, and Skip while it plays

  const above = document.createElement('div');
  above.id = 'above';
  above.append(tray);

  const replay = button('replay');
  replay.dataset.replay = '';
  replay.disabled = true;
  let playing = false;
  const label = () => {
    const word = playing ? 'Skip' : 'Replay';
    replay.setAttribute('aria-label', word);
    replay.classList.toggle('skip', playing);
    replay.classList.toggle('hand', playing);
    replay.replaceChildren(...(playing ? [word, icon('skip')] : [icon('replay'), word]));
  };
  label();
  menu.append(replay);
  replay.addEventListener('click', (e) => {
    if (!playing) shut();
    onReplay();
    // The button has moved, or its menu has closed: the keyboard goes where it can carry on.
    if (e.detail === 0 && opener === null) (playing ? replay : dots).focus({ preventScroll: true });
  });

  const row = document.createElement('div');
  row.className = 'row';
  row.append(tools, colourBtn, sizeBtn, undo, dots);
  host.append(above, row);

  return {
    setUndoEnabled: (on) => (undo.disabled = !on),
    addClear: (open) => {
      const clear = button('clear', 'Clear');
      clear.append(icon('clear'), 'Clear');
      clear.addEventListener('click', () => {
        shut();
        open(dots);
      });
      menu.append(clear);
    },
    setReplay: (now, enabled) => {
      if (now !== playing) {
        playing = now;
        const focused = document.activeElement === replay;
        if (now) above.prepend(replay);
        else menu.prepend(replay);
        label();
        if (now) move(replay, [{ opacity: 0, translate: '0 16px', scale: '.8' }, {}], 220, { easing: SPRING });
        if (focused) (now ? replay : dots).focus({ preventScroll: true });
      }
      replay.disabled = !now && !enabled;
    },
    close: shut,
  };
}
