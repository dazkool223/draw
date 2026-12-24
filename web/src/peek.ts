import { move } from './motion';
import { pal } from './pal';
import { hereText, type Person } from './presence';
import { icon } from './icons';

/** More friends than this are only counted. */
const SHOWN = 3;
/** How long a name shows when somebody arrives. */
const NAME_MS = 2200;
const BLINK_MS = 2600;

/**
 * The friends who have the drawing open, looking over a ledge above the toolbar. Tapping them opens
 * the People panel. Nicknames come from other people, so they only ever go in as text.
 */
export class Peek {
  private heads = new Map<string, HTMLElement>();
  private rest = document.createElement('span');
  /** Shown when somebody is drawing and it cannot be told who. */
  private someone = document.createElement('span');
  private blink = 0;

  constructor(private box: HTMLButtonElement) {
    this.rest.className = 'rest hand';
    this.someone.className = 'someone';
    this.someone.append(icon('pen'));
  }

  /** `drawing`: a line of somebody else is arriving. */
  show(people: Person[], drawing: boolean): void {
    const shown = people.slice(0, SHOWN);
    const wanted = new Set(shown.map((p) => p.id));
    for (const [id, head] of this.heads) {
      if (!wanted.has(id)) this.leave(id, head);
    }
    // With one friend here a line can only be theirs; with more, nobody is named.
    const busy = drawing && people.length === 1 ? people[0].id : null;
    let arrived = 0;
    for (const p of shown) {
      let head = this.heads.get(p.id);
      if (head?.classList.contains('leaving')) {
        head.classList.remove('leaving');
        head.getAnimations({ subtree: true }).forEach((a) => a.cancel());
      }
      if (!head) head = this.arrive(p, arrived++);
      const tag = head.querySelector('.nametag')!;
      if (tag.textContent !== p.nickname) tag.textContent = p.nickname;
      const was = head.classList.contains('busy');
      head.classList.toggle('busy', p.id === busy);
      if (!was && p.id === busy) move(head.querySelector('.pencil'), [{ rotate: '-10deg' }, { rotate: '12deg' }, { rotate: '-10deg' }], 300, { iterations: 9 });
    }
    this.rest.textContent = `+${people.length - SHOWN}`;
    if (people.length > SHOWN) this.box.append(this.rest);
    else this.rest.remove();
    if (drawing && people.length > 1) this.box.prepend(this.someone);
    else this.someone.remove();

    const names = people.map((p) => p.nickname);
    const who = busy ? `${names[0]} is drawing` : drawing && people.length ? 'Someone is drawing' : '';
    this.box.setAttribute('aria-label', [hereText(names), who, 'See everyone'].filter(Boolean).join('. '));
    this.tidy();
  }

  /** The drawing is left: everyone goes at once. */
  reset(): void {
    this.heads.clear();
    this.box.replaceChildren();
    this.tidy();
  }

  private arrive(p: Person, nth: number): HTMLElement {
    const head = pal(p.look);
    head.dataset.id = p.id;
    const tag = document.createElement('span');
    tag.className = 'nametag hand';
    head.append(tag);
    // Names that show together sit one above the other.
    head.style.setProperty('--i', String(nth));
    head.classList.add('new');
    setTimeout(() => head.classList.remove('new'), NAME_MS);
    this.heads.set(p.id, head);
    this.box.insertBefore(head, this.rest.parentNode ? this.rest : null);
    this.box.hidden = false;
    // Up a little, a look, and then all the way.
    move(head.querySelector('.face'), [{ transform: 'translateY(46px)' }, { transform: 'translateY(22px)', offset: 0.35 }, { transform: 'translateY(22px)', offset: 0.6 }, { transform: 'none' }], 620);
    return head;
  }

  /** Ducks down, then goes. */
  private leave(id: string, head: HTMLElement): void {
    if (head.classList.contains('leaving')) return;
    const gone = () => {
      if (this.heads.get(id) !== head || !head.classList.contains('leaving')) return;
      this.heads.delete(id);
      head.remove();
      this.tidy();
    };
    head.classList.add('leaving');
    head.classList.remove('busy', 'new');
    const a = move(head.querySelector('.face'), [{}, { transform: 'translateY(46px)' }], 220, { easing: 'ease-in', fill: 'forwards' });
    if (a) a.onfinish = gone;
    else gone();
  }

  private tidy(): void {
    this.box.hidden = !this.heads.size;
    if (this.box.hidden) {
      clearInterval(this.blink);
      this.blink = 0;
    } else {
      this.blink ||= window.setInterval(() => {
        const eyes = this.box.querySelectorAll('.eyes');
        if (!document.hidden && eyes.length) move(eyes[Math.floor(Math.random() * eyes.length)], [{}, { scale: '1 .1' }, {}], 170);
      }, BLINK_MS);
    }
  }
}
