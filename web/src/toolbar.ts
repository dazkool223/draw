import type { Pen } from './canvas-view';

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

// Canvas units out of 10,000.
export const SIZES: Array<[string, number]> = [
  ['Small', 40],
  ['Medium', 100],
  ['Large', 220],
];

function group(label: string): HTMLElement {
  const g = document.createElement('div');
  g.className = 'group';
  g.setAttribute('role', 'radiogroup');
  g.setAttribute('aria-label', label);
  return g;
}

function radio(name: string, onPick: () => void, siblings: () => HTMLElement[]): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', name);
  b.addEventListener('click', () => {
    siblings().forEach((s) => s.setAttribute('aria-checked', String(s === b)));
    onPick();
  });
  return b;
}

export function buildToolbar(host: HTMLElement, pen: Pen): void {
  const colours = group('Colour');
  const sizes = group('Pen size');
  const cBtns: HTMLElement[] = [];
  const sBtns: HTMLElement[] = [];

  for (const [name, value] of COLOURS) {
    const b = radio(name, () => (pen.colour = value), () => cBtns);
    b.className = 'swatch';
    b.style.setProperty('--c', value);
    b.setAttribute('aria-checked', String(value === pen.colour));
    cBtns.push(b);
    colours.appendChild(b);
  }
  for (const [name, width] of SIZES) {
    const b = radio(`${name} pen`, () => (pen.width = width), () => sBtns);
    b.className = 'size';
    b.style.setProperty('--d', `${6 + (width / 220) * 18}px`);
    b.setAttribute('aria-checked', String(width === pen.width));
    sBtns.push(b);
    sizes.appendChild(b);
  }
  host.append(colours, sizes);
}
