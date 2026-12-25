import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forBrowser, isCanvas, placeIn, readMessage, script } from '../src/messages.ts';

const KEY = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CANVAS = '0b7e6f0e-1111-4222-8333-444455556666';

test('only the messages on the list are read', () => {
  for (const m of [{ type: 'ready' }, { type: 'leave' }, { type: 'key', key: KEY }, { type: 'picture', canvas: CANVAS }]) assert.deepEqual(readMessage(JSON.stringify(m)), m);
  for (const m of [{ type: 'key' }, { type: 'key', key: KEY.toLowerCase() }, { type: 'key', key: 7 }, { type: 'picture', canvas: '../x' }, { type: 'picture' }])
    assert.equal(readMessage(JSON.stringify(m)), null, JSON.stringify(m));
  assert.deepEqual(readMessage('{"type":"ready","key":"x"}'), { type: 'ready' });
  for (const t of ['', 'ready', 'null', '7', '{}', '{"type":"open"}', '{"type":["ready"]}']) assert.equal(readMessage(t), null, t);
});

test('links into the app open a drawing or an invite', () => {
  const at = (link: string | null) => placeIn(link, 'com.example.drawing');
  assert.equal(at('com.example.drawing://join/ABCD2345'), '#/join/ABCD2345');
  assert.equal(at('com.example.drawing://join/ABCD2345/'), '#/join/ABCD2345');
  assert.equal(at('com.example.drawing://d/0b7e6f0e-1111-4222-8333-444455556666'), '#/d/0b7e6f0e-1111-4222-8333-444455556666');
  for (const bad of [null, '', 'https://example.com/#/join/ABCD2345', 'com.example.drawing://', 'com.example.drawing://join/', 'comXexample.drawing://join/ABCD2345',
    'com.example.drawing://join/a");alert(1)//', 'com.example.drawing://join/ABCD/more', 'com.example.drawing://other/ABCD'])
    assert.equal(at(bad), null, String(bad));
});

test('a message is handed over as plain data', () => {
  let got: unknown;
  const window = { fromApp: (m: unknown) => void (got = m) };
  new Function('window', script({ type: 'open', hash: '#/d/"\'</script>' }))(window);
  assert.deepEqual(got, { type: 'open', hash: '#/d/"\'</script>' });
  new Function('window', script({ type: 'back' }))({});
});

test('only https links reach the browser', () => {
  assert.equal(forBrowser('https://example.com/a.apk'), true);
  for (const bad of ['http://example.com', 'intent://x', 'file:///sdcard/x', 'javascript:alert(1)', 'about:blank']) assert.equal(forBrowser(bad), false, bad);
});

test('any other page is not the canvas', () => {
  const page = 'https://drawing.example.com/';
  for (const ok of [page, `${page}#/d/1`, 'about:blank', 'data:text/html;charset=utf-8;base64,']) assert.equal(isCanvas(ok, page), true, ok);
  for (const bad of ['', 'https://example.com/', `${page}other`, 'https://drawing.example.com.evil.test/', 'http://drawing.example.com/']) assert.equal(isCanvas(bad, page), false, bad);
});
