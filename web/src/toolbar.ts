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

function radio(name: string, pick: () => void, siblings: () => HTMLElement[]): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', name);
  b.addEventListener('click', () => {
    siblings().forEach((s) => s.setAttribute('aria-checked', String(s === b)));
    pick();
  });
  return b;
}

export interface Toolbar {
  setUndoEnabled(enabled: boolean): void;
  /** The replay button reads "Replay", or "Skip" while a replay is playing. */
  setReplay(playing: boolean, enabled: boolean): void;
  /** Adds the Clear button, which only a drawing on the server has. */
  addClear(open: (button: HTMLElement) => void): void;
}

export function buildToolbar(host: HTMLElement, tool: ToolState, onUndo: () => void, onReplay: () => void): Toolbar {
  const tools = group('Tool');
  const colours = group('Colour', 'colours');
  const penSizes = group('Pen size');
  const eraserSizes = group('Eraser size');
  const toolBtns: HTMLElement[] = [];
  const cBtns: HTMLElement[] = [];

  const showSizes = () => {
    penSizes.hidden = tool.kind !== 'pen';
    eraserSizes.hidden = tool.kind !== 'eraser';
  };
  const mark = (btns: HTMLElement[], on: HTMLElement) => btns.forEach((s) => s.setAttribute('aria-checked', String(s === on)));

  const penBtn = radio('Pen', () => ((tool.kind = 'pen'), showSizes()), () => toolBtns);
  const eraserBtn = radio('Eraser', () => ((tool.kind = 'eraser'), showSizes()), () => toolBtns);
  penBtn.className = 'tool pen';
  eraserBtn.className = 'tool eraser';
  toolBtns.push(penBtn, eraserBtn);
  mark(toolBtns, penBtn);
  tools.append(penBtn, eraserBtn);

  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'action undo';
  undo.setAttribute('aria-label', 'Undo');
  undo.disabled = true;
  undo.addEventListener('click', onUndo);

  const replay = document.createElement('button');
  replay.type = 'button';
  replay.className = 'action replay';
  replay.setAttribute('aria-label', 'Replay');
  replay.disabled = true;
  replay.addEventListener('click', onReplay);
  const actions = document.createElement('div');
  actions.className = 'group';
  actions.append(undo, replay);

  for (const [name, value] of COLOURS) {
    const b = radio(
      name,
      () => {
        tool.colour = value;
        tool.kind = 'pen';
        mark(toolBtns, penBtn);
        showSizes();
      },
      () => cBtns,
    );
    b.className = 'swatch';
    b.style.setProperty('--c', value);
    b.setAttribute('aria-checked', String(value === tool.colour));
    cBtns.push(b);
    colours.appendChild(b);
  }

  const fill = (g: HTMLElement, label: string, sizes: Array<[string, number]>, current: number, set: (w: number) => void) => {
    const btns: HTMLElement[] = [];
    for (const [name, width] of sizes) {
      const b = radio(`${name} ${label}`, () => set(width), () => btns);
      b.className = 'size';
      b.style.setProperty('--d', `${8 + Math.sqrt(width / 1200) * 22}px`);
      b.setAttribute('aria-checked', String(width === current));
      btns.push(b);
      g.appendChild(b);
    }
  };
  fill(penSizes, 'pen', PEN_SIZES, tool.penWidth, (w) => (tool.penWidth = w));
  fill(eraserSizes, 'eraser', ERASER_SIZES, tool.eraserWidth, (w) => (tool.eraserWidth = w));
  showSizes();

  const row = document.createElement('div');
  row.className = 'row';
  row.append(tools, actions, penSizes, eraserSizes);
  host.append(row, colours);
  return {
    setUndoEnabled: (on) => (undo.disabled = !on),
    addClear: (open) => {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'action clear';
      clear.setAttribute('aria-label', 'Clear');
      clear.addEventListener('click', () => open(clear));
      actions.append(clear);
    },
    setReplay: (playing, enabled) => {
      replay.setAttribute('aria-label', playing ? 'Skip' : 'Replay');
      replay.classList.toggle('skip', playing);
      replay.disabled = !playing && !enabled;
    },
  };
}
