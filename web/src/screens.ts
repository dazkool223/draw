/** The screens around the canvas. Plain DOM; names from people only ever go in through textContent. */

import { doodle, icon } from './icons';
import { move, stagger } from './motion';

type Kid = Node | string;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean> | null,
  ...kids: Kid[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (typeof v === 'boolean') el.toggleAttribute(k, v);
    else el.setAttribute(k, v);
  }
  el.append(...kids);
  return el;
}

/** A name or nickname trimmed, or null unless it has 1 to 40 characters, counted as the database counts them. */
export function cleanName(raw: string): string | null {
  const name = raw.trim();
  const length = [...name].length;
  return length >= 1 && length <= 40 ? name : null;
}

export const NAME_RULE = 'Use 1 to 40 characters.';

/** Resolves to an error message to show, or null when it worked. */
type Submit = (value: string) => Promise<string | null>;

function field(label: string, id: string, hint: string, value = ''): { box: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { id, type: 'text', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done', 'aria-describedby': `${id}-hint` });
  input.value = value;
  return { box: h('div', { class: 'field' }, h('label', { for: id }, label), input, h('p', { id: `${id}-hint`, class: 'hint' }, hint)), input };
}

/**
 * A one-field form: validates the name, disables itself while the request runs and shows what went
 * wrong. With `plus` the button is a + beside the field, named by `button`.
 */
function nameForm(label: string, id: string, hint: string, button: string, submit: Submit, value = '', plus = false): HTMLFormElement {
  const { box, input } = field(label, id, hint, value);
  const error = h('p', { class: 'error', role: 'alert' });
  const go = plus ? h('button', { type: 'submit', class: 'primary ib', 'aria-label': button }, icon('plus')) : h('button', { type: 'submit', class: 'primary' }, button);
  const form = h('form', { novalidate: true }, box, error);
  if (plus) {
    const entry = h('div', { class: 'entry' });
    input.before(entry);
    entry.append(input, go);
    // The + turns when there is something to make, and back when there is not.
    let full = false;
    input.addEventListener('input', () => {
      const now = input.value.trim() !== '';
      if (now !== full) move(go.firstElementChild, now ? [{ rotate: '-90deg' }, { rotate: '12deg' }, {}] : [{ rotate: '60deg' }, {}], 260);
      full = now;
    });
  } else form.append(go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = cleanName(input.value);
    error.textContent = name ? '' : NAME_RULE;
    if (!name) return;
    go.disabled = input.disabled = true;
    const problem = await submit(name);
    go.disabled = input.disabled = false;
    // On success the screen is about to be replaced, so there is nothing more to show.
    error.textContent = problem ?? '';
  });
  return form;
}

function page(...kids: Kid[]): HTMLElement {
  const title = kids.find((k): k is HTMLHeadingElement => k instanceof HTMLHeadingElement);
  if (title) title.tabIndex = -1;
  return h('div', { class: 'page' }, ...kids);
}

export function loadingScreen(text: string): HTMLElement {
  return page(h('h1', null, text));
}

export function messageScreen(title: string, text: string, actions: Array<[label: string, run: () => void]>, mood?: 'full' | 'offline'): HTMLElement {
  return page(
    ...(mood ? [doodle(mood)] : []),
    h('h1', null, title),
    h('p', null, text),
    h('div', { class: 'actions' }, ...actions.map(([label, run], i) => {
      const b = h('button', { type: 'button', class: i === 0 ? 'primary' : '' }, label);
      b.addEventListener('click', run);
      return b;
    })),
  );
}

export function nicknameScreen(opts: { current?: string; intro?: string; submit: Submit; cancel?: () => void }): HTMLElement {
  const first = opts.current === undefined;
  const form = nameForm('Nickname', 'nickname', 'Your friends will see this. It does not need to be your real name.', first ? 'Continue' : 'Save', opts.submit, opts.current ?? '');
  const kids: Kid[] = [...(first ? [doodle('welcome')] : []), h('h1', null, first ? 'Choose a nickname' : 'Change nickname'), ...(opts.intro ? [h('p', null, opts.intro)] : []), form, ...(first ? [h('p', { class: 'hint recorded' }, RECORDED)] : [])];
  if (opts.cancel) {
    const cancel = h('button', { type: 'button' }, 'Cancel');
    cancel.addEventListener('click', opts.cancel);
    kids.push(h('div', { class: 'actions' }, cancel));
  }
  return page(...kids);
}

/** The app is too old. Its lines wait on the phone until it is updated. */
export function updateScreen(link: string | null): HTMLElement {
  return page(
    h('h1', null, 'Please update'),
    h('p', null, 'This version of the app is too old for the test server. Lines that were not sent yet are kept on this phone and sent after the update.'),
    link ? h('div', { class: 'actions' }, h('a', { class: 'button primary', href: link }, 'Get the new version')) : h('p', null, 'Ask the owner for the new version.'),
  );
}

/** What the measurements hold, in the words of the person they are about. */
const RECORDED =
  'For this test the page records how fast lines appear, how long drawings take to open, and errors. With each it notes the page version, your type of phone and a random ID for this browser. It never records your nickname, drawing names or anything you draw. The owner sees the records, and they are deleted after 30 days.';

/** The database enforces this; here it only decides what the list says. */
const MAX_DRAWINGS = 20;

export interface DrawingRow {
  id: string;
  name: string;
  created_at: string;
}

export function listScreen(opts: {
  nickname: string;
  drawings: DrawingRow[];
  /** How many of them this person made, which is what the limit counts. */
  made: number;
  /** Only approved people may make drawings; the database enforces it and the page only explains it. */
  approved: boolean;
  /** Said above the list when something has just worked. */
  confirmation: string;
  useCode: Submit;
  open: (id: string) => void;
  create: Submit;
  changeNickname: () => void;
}): HTMLElement {
  const change = h('button', { type: 'button', class: 'ib', 'aria-label': 'Change nickname' }, icon('pen'));
  change.addEventListener('click', opts.changeNickname);
  const list = h('ul', { class: 'drawings', 'aria-label': 'Your drawings' });
  for (const d of opts.drawings) {
    const made = new Date(d.created_at);
    const year = made.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    const date = made.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year });
    const b = h('button', { type: 'button' }, h('span', { class: 'name hand' }, d.name), h('span', { class: 'date' }, date));
    b.addEventListener('click', () => opts.open(d.id));
    list.append(h('li', null, b));
  }
  const code = codeForm(opts.useCode, !opts.approved);
  // The count only matters near the limit, so it stays out of the way before that.
  const left = MAX_DRAWINGS - opts.made;
  const hint = left <= 5 ? `Up to 40 characters. You can make ${left} more.` : 'Up to 40 characters.';
  const empty = h(
    'div',
    { class: 'empty' },
    doodle('empty'),
    h('h2', null, 'A fresh sketchbook'),
    h('p', null, opts.approved ? 'Name your first drawing above to start it, then invite a friend.' : 'Join a friend\'s drawing with the code they send you.'),
  );
  // Somebody not approved has only the code to go by, so it comes first; for others it follows the drawings.
  const content = page(
    h('h1', null, 'Your drawings'),
    h('p', { class: 'who' }, 'You are ', h('strong', null, opts.nickname), ' ', change),
    ...(opts.confirmation ? [h('p', { class: 'confirmation' }, opts.confirmation)] : []),
    !opts.approved
      ? h('p', { class: 'limit' }, 'Drawings are made by people the owner has approved. You can join a friend\'s drawing with the code they send you.')
      : left > 0
      ? nameForm('Name for a new drawing', 'new-drawing', hint, 'Create drawing', opts.create, '', true)
      : h('div', { class: 'limit' }, doodle('full'), h('p', null, `You have made ${MAX_DRAWINGS} drawings, which is the most for this test. You can still open and change them.`)),
    ...(opts.approved ? [] : [code]),
    opts.drawings.length ? list : empty,
    ...(opts.approved ? [code] : []),
    // People who chose their nickname before this was recorded find it here.
    h('details', { class: 'recorded' }, h('summary', null, 'What this test records'), h('p', { class: 'hint' }, RECORDED)),
  );
  // Once the list is on the page its sheets settle into place.
  queueMicrotask(() => stagger(opts.drawings.length ? list.children : empty.children, 40, { opacity: 0, translate: '0 18px', rotate: '-1.5deg' }));
  return content;
}

/**
 * One field for both kinds of code. It is open for people who cannot make drawings yet, and folded
 * away for those who can, since creating is what they mostly do.
 */
function codeForm(submit: Submit, open: boolean): HTMLElement {
  const input = h('input', { id: 'code', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-describedby': 'code-hint' });
  // Not role=alert: the page already has one alert, the name form's, and a second would make which is which unclear.
  const error = h('p', { class: 'error', 'aria-live': 'assertive' });
  const go = h('button', { type: 'submit', class: open ? 'primary' : '' }, 'Use code');
  const form = h(
    'form',
    { novalidate: true },
    h('div', { class: 'field' },
      h('label', { for: 'code' }, 'Code'),
      input,
      h('p', { id: 'code-hint', class: 'hint' }, 'An invite from a friend, a whole invite link, or an approval code from the owner.')),
    error,
    go,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.value.trim()) {
      error.textContent = 'Type or paste a code first.';
      return;
    }
    go.disabled = input.disabled = true;
    const problem = await submit(input.value);
    go.disabled = input.disabled = false;
    error.textContent = problem ?? '';
    if (!problem) input.value = '';
  });
  if (open) return h('section', { class: 'code', 'aria-label': 'Use a code' }, h('h2', null, 'Have a code?'), form);
  const box = h('details', { class: 'code' }, h('summary', null, icon('ticket'), 'Use a code'), form);
  return box;
}
