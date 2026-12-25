import './style.css';
import { mountEditor } from './editor';
import { startApp } from './app';

// Android friends get the app by a link, so Chrome does not offer to install this page.
addEventListener('beforeinstallprompt', (e) => e.preventDefault());

const editor = mountEditor();

// ?local is today's canvas on its own: nothing is saved and nothing goes over the network.
if (new URLSearchParams(location.search).has('local')) document.getElementById('app')!.hidden = false;
else startApp(editor);
