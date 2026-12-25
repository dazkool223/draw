import assert from 'node:assert/strict';
import { test } from 'node:test';
import { after, chosen, readSaved, target, UNSET, widgetIn, words, type Answer, type Saved } from '../src/widget-rules.ts';

const CANVAS = '0b7e6f0e-1111-4222-8333-444455556666';
const shown: Saved = { state: 'shown', canvas: CANVAS, name: 'Sky', revision: 5, png: 'AAAA' };
const answer = (state: Answer['state'], more: Partial<Answer> = {}): Answer => ({ state, name: null, revision: null, png: null, ...more });

test('a new picture replaces the one before, and nothing newer keeps it', () => {
  assert.deepEqual(after(chosen(CANVAS, 'Sky'), answer('ok', { name: 'Sea', revision: 7, png: 'BBBB' })), { ...shown, name: 'Sea', revision: 7, png: 'BBBB' });
  assert.deepEqual(after(shown, answer('same', { name: 'Sea', revision: 5 })), { ...shown, name: 'Sea' });
  assert.equal(after(shown, answer('ok')), shown);
});

test('without a connection everything stays', () => {
  for (const s of [shown, UNSET, chosen(CANVAS, 'Sky')]) assert.equal(after(s, null), s);
  assert.equal(after(shown, answer('something new' as Answer['state'])), shown);
});

test('a closed drawing loses its picture and asks for another', () => {
  const s = after(shown, answer('closed'));
  assert.deepEqual([s.state, s.png, s.canvas], ['closed', null, null]);
  assert.equal(target(s, 12, 'app.x'), 'app.x://widget/12');
  // Later checks do not bring anything back.
  assert.equal(after(s, answer('ok', { revision: 9, png: 'CCCC' })), s);
});

test('a key that stopped working hides the picture but remembers the choice', () => {
  const s = after(shown, answer('no_key'));
  assert.deepEqual([s.state, s.png, s.canvas, target(s, 12, 'app.x')], ['unknown', null, CANVAS, null]);
  assert.equal(after(s, answer('ok', { revision: 5, png: 'AAAA' })).state, 'shown');
});

test('a cleared drawing is empty, and shows again after a restore', () => {
  const s = after(shown, answer('empty', { name: 'Sky' }));
  assert.deepEqual([s.state, s.revision, s.png], ['empty', 0, null]);
  assert.equal(after(s, answer('none')).state, 'unmade');
  assert.equal(after(s, answer('ok', { revision: 5, png: 'AAAA' })).png, 'AAAA');
});

test('every state without a picture has its own words and a place to go', () => {
  const states = [UNSET, chosen(CANVAS, 'Sky'), after(shown, answer('none')), after(shown, answer('empty')), after(shown, answer('closed')), after(shown, answer('no_key'))];
  assert.equal(new Set(states.map((s) => words(s).line)).size, states.length);
  assert.equal(target(shown, 1, 'app.x'), `app.x://d/${CANVAS}`);
});

test('a widget link names one widget', () => {
  assert.equal(widgetIn('app.x://widget/12', 'app.x'), 12);
  for (const bad of [null, '', 'app.x://widget/', 'app.x://widget/-1', 'app.x://widget/1/2', 'app.x://d/12', 'other://widget/12', 'app.x://widget/12345678901']) assert.equal(widgetIn(bad, 'app.x'), null, String(bad));
});

test('a damaged record counts as nothing chosen', () => {
  assert.deepEqual(readSaved(JSON.stringify(shown)), shown);
  for (const bad of ['', 'null', '7', '{"state":"shown"', '{}']) assert.deepEqual(readSaved(bad), UNSET, bad);
});
