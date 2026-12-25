/** Getting iPhone friends onto their Home Screen, where Safari does not delete their sign-in after a quiet week. */

import { icon } from './icons';
import { copyText, showCode } from './invite';
import { h } from './screens';

const STAY_KEY = 'draw.safari';

/** An iPhone or iPad. An iPad calls itself a Mac, but no Mac has a touch screen. */
const apple = (): boolean => /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Opened from the Home Screen, and not in a browser. */
const opened = (): boolean => (navigator as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;

export const onHomeScreen = (): boolean => apple() && opened();

let chosen = false;

/** Whether this person chose the browser. They are not asked again in this tab, also after a reload. */
export function staying(): boolean {
  try {
    chosen ||= sessionStorage.getItem(STAY_KEY) !== null;
  } catch {
    // Storage is blocked: the choice holds until the page is reloaded.
  }
  return chosen;
}

export const wantsSteps = (): boolean => apple() && !opened() && !staying();

export function stay(): void {
  chosen = true;
  try {
    sessionStorage.setItem(STAY_KEY, '1');
  } catch {
    // As above.
  }
}

/** The steps for somebody who opened an invite, with the code to take along: the Home Screen page starts without it. */
export function stepsScreen(code: string, goOn: () => void): HTMLElement {
  const shown = showCode(code);
  const said = h('p', { class: 'hint', role: 'status' });
  const copy = h('button', { type: 'button', class: 'primary copy' }, icon('copy'), 'Copy code');
  let ticked = 0;
  copy.addEventListener('click', async () => {
    const worked = await copyText(shown);
    said.textContent = worked ? 'The code was copied.' : 'This page cannot copy here. Select the code and copy it by hand.';
    copy.classList.toggle('done', worked);
    clearTimeout(ticked);
    ticked = window.setTimeout(() => copy.classList.remove('done'), 1800);
  });

  const other = h('div', { class: 'stay' });
  const ask = h('button', { type: 'button' }, 'Continue in the browser');
  ask.addEventListener('click', () => {
    const back = h('button', { type: 'button', class: 'primary' }, 'Back to the steps');
    const yes = h('button', { type: 'button' }, 'Continue anyway');
    back.addEventListener('click', () => {
      other.replaceChildren(ask);
      ask.focus();
    });
    yes.addEventListener('click', () => {
      stay();
      goOn();
    });
    other.replaceChildren(
      h('p', { role: 'alert' }, 'If you do not come back for a week, Safari may forget you. You then need a new invite, and lines that were not sent yet are lost.'),
      h('div', { class: 'actions' }, back, yes),
    );
    back.focus();
  });
  other.append(ask);

  return h('div', { class: 'page steps' },
    h('h1', { tabindex: '-1' }, 'Put this on your Home Screen'),
    h('p', null, 'You have been invited to a drawing. Open it from your Home Screen, so that you do not lose it after a quiet week.'),
    h('ol', null,
      h('li', null, h('h2', null, 'Copy your code'), h('div', { class: 'coded' }, h('p', { class: 'invite-code', 'aria-label': 'Invite code' }, shown), copy), said),
      h('li', null,
        h('h2', null, 'Add this page'),
        h('p', null, 'Tap Share ', icon('share'), ' and then ', h('strong', null, 'Add to Home Screen'), '. If you see ', h('strong', null, 'Open as Web App'), ', leave it on.'),
        h('p', { class: 'hint' }, 'No Share button? Tap ••• first. Add to Home Screen is further down the list. If it is not there, open the link in Safari.')),
      h('li', null, h('h2', null, 'Open it from there'), h('p', null, 'Tap Doodly there, choose a nickname and paste the code.')),
    ),
    h('p', { class: 'hint' }, 'Already on your Home Screen? Copy the code and open it from there.'),
    other,
  );
}
