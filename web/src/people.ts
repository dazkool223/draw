import { icon } from './icons';
import { stagger } from './motion';
import { looks, pal } from './pal';
import { h } from './screens';
import { inviteLink, rememberInvite, rememberedInvite, showCode, type MadeInvite } from './invite';
import type { Here } from './presence';
import { authed, db, rpc, say, unwrap } from './server';
import { openSheet } from './sheet';

interface Person {
  id: string;
  nickname: string;
  creator: boolean;
}

interface Opts {
  canvas: string;
  me: string;
  drawingName: string;
  /** The button that opened the panel, which gets the focus back. */
  opener: HTMLElement;
  /** Who else has the drawing open; the panel marks them and keeps the marks up to date while it is open. */
  here: Here | null;
}

const dialog = () => document.getElementById('people') as HTMLDialogElement;

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const same = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/** Closes the panel, if it is open. */
export function closePeople(): void {
  if (dialog().open) dialog().close();
}

/**
 * The panel of everyone in a drawing, with the invite for its creators. It is a real dialog, so the
 * page behind it is inert: focus stays inside, Escape closes it, and nothing can be drawn meanwhile.
 * Saving goes on behind it.
 */
export function openPeople(o: Opts): void {
  const dlg = dialog();
  const body = h('div', { class: 'people-body' });
  const close = h('button', { type: 'button', class: 'ib', 'aria-label': 'Close' }, icon('close'));
  close.addEventListener('click', () => dlg.close());
  const heading = h('h2', { id: 'people-title', tabindex: '-1' }, 'People');
  dlg.setAttribute('aria-labelledby', 'people-title');
  dlg.replaceChildren(h('div', { class: 'head' }, heading, close), body);
  const stop = o.here?.subscribe(() => markHere(body, o.here!));
  dlg.addEventListener(
    'close',
    () => {
      stop?.();
      // The friends on the ledge may all have gone meanwhile; the button in the bar is still there.
      (o.opener.hidden ? document.getElementById('people-btn')! : o.opener).focus();
    },
    { once: true },
  );
  openSheet(dlg);
  heading.focus();
  void load(o, body, dlg);
}

async function load(o: Opts, body: HTMLElement, dlg: HTMLDialogElement): Promise<void> {
  body.replaceChildren(h('p', null, 'Loading…'));
  try {
    const members = await authed(async () =>
      unwrap(await db().from('draw_members').select('user_id,role,joined_at').eq('canvas_id', o.canvas).order('joined_at')),
    );
    const names = await authed(async () =>
      unwrap(await db().from('draw_profiles').select('id,nickname').in('id', members.map((m) => m.user_id))),
    );
    const nick = new Map<string, string>(names.map((p) => [p.id, p.nickname]));
    const people: Person[] = members.map((m) => ({ id: m.user_id, nickname: nick.get(m.user_id) ?? '?', creator: m.role === 'creator' }));
    const mayInvite = people.some((p) => p.id === o.me && p.creator);
    const invite = mayInvite
      ? (await authed(async () =>
          unwrap(await db().from('draw_invites').select('canvas_id,created_at,expires_at').eq('canvas_id', o.canvas).limit(1)),
        ))[0] ?? null
      : null;
    if (!dlg.open) return;
    body.replaceChildren(peopleList(people, o.me), ...(mayInvite ? [invitePart(o, body, dlg, invite)] : []));
    if (o.here) markHere(body, o.here);
    stagger(body.querySelectorAll('.people li, .actions > *, .coded'), 28, { opacity: 0, translate: '0 14px' });
  } catch (e) {
    if (!dlg.open) return;
    const again = h('button', { type: 'button' }, 'Try again');
    again.addEventListener('click', () => void load(o, body, dlg));
    body.replaceChildren(h('p', { class: 'error' }, say(e)), again);
  }
}

function peopleList(people: Person[], me: string): HTMLElement {
  const list = h('ul', { class: 'people', 'aria-label': 'People in this drawing' });
  const look = looks(people.map((p) => p.id));
  for (const p of people) {
    const face = pal(look.get(p.id)!);
    const li = h('li', { 'data-id': p.id }, face, h('span', { class: 'nick hand' }, p.nickname));
    // The crown and the dot are seen; the words behind them are read out.
    if (p.creator) li.append(h('span', { class: 'sr' }, 'creator'));
    if (p.id === me) {
      li.append(h('span', { class: 'you' }, 'you'));
      face.append(h('i', { class: 'dot', 'aria-hidden': 'true' }));
    } else {
      // Faded until seen to be here.
      li.classList.add('off');
    }
    if (p.creator) li.append(icon('crown'));
    list.append(li);
  }
  return list;
}

/** Brightens each person who is here now, with a green dot, and fades those who left. */
function markHere(body: HTMLElement, here: Here): void {
  for (const li of body.querySelectorAll<HTMLElement>('.people li[data-id]')) {
    // This person's own row is always bright.
    if (li.querySelector('.you')) continue;
    const word = li.querySelector('.here');
    const now = here.has(li.dataset.id ?? '');
    li.classList.toggle('off', !now);
    if (now && !word) {
      li.append(h('span', { class: 'sr here' }, 'here now'));
      li.querySelector('.pal')!.append(h('i', { class: 'dot', 'aria-hidden': 'true' }));
    } else if (!now) {
      word?.remove();
      li.querySelector('.dot')?.remove();
    }
  }
}

interface Row {
  created_at: string;
  expires_at: string;
}

function invitePart(o: Opts, body: HTMLElement, dlg: HTMLDialogElement, row: Row | null): HTMLElement {
  const part = h('section', { class: 'invite', 'aria-label': 'Invite' }, h('h3', null, 'Invite a friend'));
  const note = h('p', { class: 'hint', role: 'status' });
  const error = h('p', { class: 'error', role: 'alert' });
  // A second tap would replace the invite the first one is about to show.
  let making = false;
  const make = async () => {
    if (making) return;
    making = true;
    error.textContent = '';
    try {
      const rows = (await authed(() => rpc('draw_new_invite', { canvas: o.canvas }))) as MadeInvite[];
      rememberInvite(o.canvas, rows[0]);
      if (dlg.open) body.replaceChildren(...[...body.children].slice(0, 1), invitePart(o, body, dlg, rows[0]));
    } catch (e) {
      error.textContent = say(e);
    } finally {
      making = false;
    }
  };
  const makeButton = (label: string, run: () => void, primary = true) => {
    const b = h('button', { type: 'button', class: primary ? 'primary' : '' }, label);
    b.addEventListener('click', run);
    return b;
  };

  const mine = rememberedInvite(o.canvas);
  const live = row && Date.parse(row.expires_at) > Date.now();
  if (row && live && mine && same(mine.created_at, row.created_at)) {
    const link = inviteLink(mine.code);
    const copyCode = h('button', { type: 'button', class: 'ib copy', 'aria-label': 'Copy code' }, icon('copy'));
    part.append(
      h('p', null, 'Give your friend this code or link. It runs out on ', h('strong', null, when(row.expires_at)), '.'),
      h('div', { class: 'coded' }, h('p', { class: 'invite-code', 'aria-label': 'Invite code' }, showCode(mine.code)), copyCode),
      h('p', { class: 'link', 'aria-label': 'Invite link' }, link),
    );
    const actions = h('div', { class: 'actions' });
    let ticked = 0;
    const copy = async (text: string, what: string, from: HTMLElement) => {
      try {
        if (!navigator.clipboard || !isSecureContext) throw new Error('no clipboard');
        await navigator.clipboard.writeText(text);
        note.textContent = `The ${what} was copied.`;
        // The icon on the button that was tapped is a tick for a moment.
        actions.parentElement?.querySelectorAll('.copy').forEach((b) => b.classList.toggle('done', b === from));
        clearTimeout(ticked);
        ticked = window.setTimeout(() => from.classList.remove('done'), 1800);
      } catch {
        note.textContent = `This page cannot copy here. Select the ${what} above and copy it by hand.`;
      }
    };
    const copyLink = makeButton('Copy link', () => void copy(link, 'link', copyLink));
    copyLink.classList.add('copy');
    copyLink.prepend(icon('copy'));
    copyCode.addEventListener('click', () => void copy(showCode(mine.code), 'code', copyCode));
    actions.append(copyLink);
    if (typeof navigator.share === 'function') {
      const share = h('button', { type: 'button', 'aria-label': 'Share' }, icon('share'));
      share.addEventListener('click', () => {
        navigator.share({ title: 'Join my drawing', text: `Join my drawing "${o.drawingName}"`, url: link }).catch(() => {});
      });
      actions.append(share);
    }
    part.append(actions, note);
  } else if (row && live) {
    part.append(h('p', null, 'An invite was made on another phone or browser, so its code cannot be shown here. It runs out on ', h('strong', null, when(row.expires_at)), '.'));
  } else if (row) {
    part.append(h('p', null, 'The invite has run out.'));
  } else {
    part.append(h('p', null, 'Nobody can join yet. Make an invite and send it to a friend.'));
  }

  const action = h('div', { class: 'actions' });
  if (!row) {
    action.append(makeButton('Make an invite', () => void make()));
  } else {
    const ask = makeButton('Make a new invite', () => {
      action.replaceChildren(
        h('p', null, 'The old invite and its link will stop working. Make a new one?'),
        makeButton('Yes, make a new invite', () => void make()),
        makeButton('Keep the old one', () => action.replaceChildren(ask), false),
      );
    }, false);
    action.append(ask);
  }
  part.append(action, error);
  return part;
}
