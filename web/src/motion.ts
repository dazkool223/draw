/**
 * The one way anything moves. Nothing plays for somebody who asked for less motion, or while this
 * person is drawing, and nothing repeats for ever, so that the start of a line can finish it all.
 */

export const SPRING = 'cubic-bezier(.3, 1.5, .5, 1)';

let inking = false;

export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Says whether this person has a line under the finger. Starting one ends whatever is still moving,
 * before the finger's place is measured; the class stops the style sheet's transitions as well.
 */
export function setInking(on: boolean): void {
  if (on === inking) return;
  inking = on;
  document.body.classList.toggle('inking', on);
  if (on) document.getAnimations().forEach((a) => a.finish());
}

export function move(el: Element | null, frames: Keyframe[], duration = 200, more: KeyframeAnimationOptions = {}): Animation | null {
  if (!el || inking || calm()) return null;
  return el.animate(frames, { duration, easing: 'ease-out', fill: 'backwards', ...more });
}

/** One after the other, a moment apart. */
export function stagger(els: Iterable<Element>, gap = 18, from: Keyframe = { opacity: 0, translate: '0 10px', scale: '.85' }): void {
  [...els].forEach((el, i) => move(el, [from, {}], 200, { delay: i * gap, easing: SPRING }));
}

/**
 * Lets something be seen going after it has already closed: its real state never waits for a
 * movement. The class keeps it on the screen, out of reach of the finger, until the movement ends.
 */
export function slip(el: HTMLElement, frames: Keyframe[], ms: number): void {
  const a = move(el, frames, ms, { easing: 'ease-in' });
  if (!a) return;
  el.classList.add('going');
  a.onfinish = a.oncancel = () => el.classList.remove('going');
}

/** Ends a leaving movement at once, for something that is opening again. */
export function arrest(el: HTMLElement): void {
  el.classList.remove('going');
  el.getAnimations().forEach((a) => a.cancel());
}
