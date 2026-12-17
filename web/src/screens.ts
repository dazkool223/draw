/** The screens around the canvas. Plain DOM; names from people only ever go in through textContent. */

type Kid = Node | string;

function h<K extends keyof HTMLElementTagNameMap>(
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

/** A one-field form: validates the name, disables itself while the request runs and shows what went wrong. */
function nameForm(label: string, id: string, hint: string, button: string, submit: Submit, value = ''): HTMLFormElement {
  const { box, input } = field(label, id, hint, value);
  const error = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { type: 'submit', class: 'primary' }, button);
  const form = h('form', { novalidate: true }, box, error, go);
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

export function messageScreen(title: string, text: string, actions: Array<[label: string, run: () => void]>): HTMLElement {
  return page(
    h('h1', null, title),
    h('p', null, text),
    h('div', { class: 'actions' }, ...actions.map(([label, run], i) => {
      const b = h('button', { type: 'button', class: i === 0 ? 'primary' : '' }, label);
      b.addEventListener('click', run);
      return b;
    })),
  );
}

export function nicknameScreen(opts: { current?: string; submit: Submit; cancel?: () => void }): HTMLElement {
  const first = opts.current === undefined;
  const form = nameForm('Nickname', 'nickname', 'Your friends will see this. It does not need to be your real name.', first ? 'Continue' : 'Save', opts.submit, opts.current ?? '');
  const kids: Kid[] = [h('h1', null, first ? 'Choose a nickname' : 'Change nickname'), form];
  if (opts.cancel) {
    const cancel = h('button', { type: 'button' }, 'Cancel');
    cancel.addEventListener('click', opts.cancel);
    kids.push(h('div', { class: 'actions' }, cancel));
  }
  return page(...kids);
}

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
  open: (id: string) => void;
  create: Submit;
  changeNickname: () => void;
}): HTMLElement {
  const change = h('button', { type: 'button' }, 'Change nickname');
  change.addEventListener('click', opts.changeNickname);
  const list = h('ul', { class: 'drawings', 'aria-label': 'Your drawings' });
  for (const d of opts.drawings) {
    const b = h('button', { type: 'button' }, h('span', { class: 'name' }, d.name), h('span', { class: 'date' }, new Date(d.created_at).toLocaleDateString()));
    b.addEventListener('click', () => opts.open(d.id));
    list.append(h('li', null, b));
  }
  // The count only matters near the limit, so it stays out of the way before that.
  const left = MAX_DRAWINGS - opts.made;
  const hint = left <= 5 ? `Up to 40 characters. You can make ${left} more.` : 'Up to 40 characters.';
  return page(
    h('h1', null, 'Your drawings'),
    h('p', { class: 'who' }, 'You are ', h('strong', null, opts.nickname), '. ', change),
    left > 0
      ? nameForm('Name for a new drawing', 'new-drawing', hint, 'Create drawing', opts.create)
      : h('p', { class: 'limit' }, `You have made ${MAX_DRAWINGS} drawings, which is the most for this test. You can still open and change them.`),
    opts.drawings.length ? list : h('p', { class: 'empty' }, 'You have no drawings yet. Give your first one a name above to start.'),
  );
}
