/**
 * A friend's little character: a head cut off by a ledge, with two hands holding on. Its colour and
 * hair come only from the ids of the members, in the order they joined, so every phone shows the
 * same one.
 */

const TINTS = ['#f3cb5c', '#9cc3f5', '#f7b3a1', '#a9dba0', '#d4bbf2', '#f6bd85'];
const HAIR = [
  '<circle class="hair" cx="22" cy="6.5" r="5"/><path class="hair" d="M7.5 25C8 13 15 9.5 22 9.5S36 13 36.5 25C31 21 27 17 24 14.5 19 19.5 13 22.5 7.5 25z"/>',
  '<path class="hair" d="M9 21C10 12 14 10 17 9.8L15.5 5l5 3.5L22 3l3 5.5 5-3-1.5 5c4 1.7 6 5 6.5 10.5-8-5.5-18-5.5-26 0z"/>',
  '<path class="hair" d="M7.5 24C7 13 14 8.5 22 8.5S37 13 36.5 24c-2-4-4-6-6.5-7.5-5 1.5-12 1.5-17 .2-2.5 1.8-4.5 4-5.5 7.3z"/>',
  '<g class="hair"><circle cx="9.5" cy="21" r="5"/><circle cx="12.5" cy="14" r="5"/><circle cx="19" cy="10" r="5"/><circle cx="26" cy="10" r="5"/><circle cx="32" cy="14" r="5"/><circle cx="34.5" cy="21" r="5"/></g>',
];

/** FNV-1a: small, and the same everywhere. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export interface Look {
  tint: number;
  hair: number;
}

/**
 * How each member looks. The id picks a colour, and somebody who joined later takes the next free
 * one, so no two share a colour until all are taken. A new member never changes the others.
 */
export function looks(joined: string[]): Map<string, Look> {
  const used = TINTS.map(() => 0);
  return new Map(
    joined.map((id) => {
      const h = hash(id.toLowerCase());
      const least = Math.min(...used);
      let tint = h % TINTS.length;
      while (used[tint] > least) tint = (tint + 1) % TINTS.length;
      used[tint]++;
      return [id, { tint, hair: (h >>> 8) % HAIR.length }];
    }),
  );
}

export function pal({ tint, hair }: Look): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = 'pal';
  el.dataset.look = `${tint}-${hair}`;
  el.style.setProperty('--f', TINTS[tint]);
  // Fixed markup of ours: nothing of the id or the nickname goes into it.
  el.innerHTML = `<svg class="face" viewBox="0 0 44 44" aria-hidden="true"><path class="skin" d="M22 10.5c9 0 14 6.5 14 15.5 0 8-3 14-6 20H14c-3-6-6-12-6-20 0-9 5-15.5 14-15.5z"/>${HAIR[hair]}<g class="eyes"><circle class="white" cx="16.5" cy="27" r="4.2"/><circle class="white" cx="27.5" cy="27" r="4.2"/><g class="look"><circle class="eye" cx="16.5" cy="27.3" r="2.2"/><circle class="eye" cx="27.5" cy="27.3" r="2.2"/></g></g><path d="M19.5 34.5c1.6 1.5 3.4 1.5 5 0"/><g class="pencil"><path d="M36 41L32.5 21" stroke="#f3cb5c" stroke-width="5"/><path d="M32.5 21l-.7-4" stroke-width="3"/></g><path class="skin" d="M2.5 46c-.5-5 1-7.5 4-7.5s4.5 2.5 4 7.5zM33.5 46c-.5-5 1-7.5 4-7.5s4.5 2.5 4 7.5z"/></svg>`;
  return el;
}
