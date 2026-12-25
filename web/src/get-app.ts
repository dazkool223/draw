/** Getting invited Android friends into the app, which has the widget. The browser and the app are separate people. */

import { inApp } from './bridge';
import { staying, stay } from './home-screen';
import { icon } from './icons';
import { copyText, showCode } from './invite';
import { h } from './screens';

/** The app's id and where to download it, from index.html, or null until there is an app. */
function app(): { id: string; link: string } | null {
  const m = /^([a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+) (https:\/\/\S+)$/.exec(document.querySelector<HTMLMetaElement>('meta[name="android-app"]')?.content ?? '');
  return m && { id: m[1], link: m[2] };
}

export const wantsApp = (): boolean => app() !== null && /Android/.test(navigator.userAgent) && !inApp() && !staying();

export function appScreen(code: string, goOn: () => void): HTMLElement {
  const { id, link } = app()!;
  const shown = showCode(code);
  const said = h('p', { class: 'hint', role: 'status' });
  const copy = h('button', { type: 'button', class: 'copy' }, icon('copy'), 'Copy code');
  copy.addEventListener('click', async () => {
    const worked = await copyText(shown);
    said.textContent = worked ? 'The code was copied.' : 'This page cannot copy here. Select the code and copy it by hand.';
    copy.classList.toggle('done', worked);
  });
  const browser = h('button', { type: 'button' }, 'Continue in the browser');
  browser.addEventListener('click', () => {
    stay();
    goOn();
  });
  // The app's id is also the scheme it listens to. Nothing happens on a phone without the app.
  const open = `intent://join/${code}#Intent;scheme=${id};package=${id};end`;
  return h('div', { class: 'page steps' },
    h('h1', { tabindex: '-1' }, 'Draw in the app'),
    h('p', null, 'You have been invited to a drawing. On Android, the app is the best place for it. It will get the home-screen widget later.'),
    h('ol', null,
      h('li', null, h('h2', null, 'Get the app'), h('p', null, 'Your phone will warn you, because the app does not come from a store.'), h('div', { class: 'actions' }, h('a', { class: 'button', href: link }, 'Download'))),
      h('li', null, h('h2', null, 'Open your invite in it'), h('div', { class: 'actions' }, h('a', { class: 'button primary', href: open }, 'Open in the app'))),
      h('li', null, h('h2', null, 'If that does not work'), h('p', null, 'Open the app, choose a nickname and paste this code.'),
        h('div', { class: 'coded' }, h('p', { class: 'invite-code', 'aria-label': 'Invite code' }, shown), copy), said),
    ),
    h('div', { class: 'stay' }, h('p', { class: 'hint' }, 'The browser and the app do not know each other, so choose one.'), browser),
  );
}
