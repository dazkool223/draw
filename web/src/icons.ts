/** The hand-drawn icons and doodles. Every string here is fixed text of ours; nothing from a person goes in. */

const ICONS = {
  pen: '<path d="M4 20.3l1.2-5L16 4.3c1-.9 2.3-.8 3.2.1s1 2.2.1 3.2L8.7 18.7 4 20.3zM14 6.5l3.4 3.3M5.3 15.5l3.2 3"/>',
  eraser:
    '<path d="M4.3 14.2l9.5-9.5c.9-.8 1.9-.8 2.7 0l3.7 3.8c.8.8.8 1.8 0 2.6L12 19.5H8.5l-4.2-3c-.8-.8-.8-1.5 0-2.3zM9 9.5l6.3 6.5M12 19.7c3 .2 5.5.1 8.5-.2"/>',
  undo: '<path d="M8.5 4.5C7 6.5 5.5 8 3.8 9.3c2 1 4 2.5 5.4 4.4M4.5 9.3c5-.8 9.5-.6 12.5 1.7 4 3 3 8-1.5 8.7"/>',
  dots: '<path class="bold" d="M5 12.2h.1M12 11.8h.1M19 12.2h.1"/>',
  replay: '<path d="M7.5 5c4 2 8 4.5 11 7-3 2.8-7 5.2-11 7.2C7 14.5 7 9.5 7.5 5z"/>',
  skip: '<path fill="currentColor" d="M5 6c3 1.8 6 3.8 8.5 6C11 14.3 8 16.3 5 18c-.3-4-.3-8 0-12zM18 6c.2 4 .2 8 0 12"/>',
  clear:
    '<path d="M4.5 7c5-.4 10-.4 15 0M9 6.5C9 4.5 9.5 4 12 4s3 .5 3 2.5M6.5 7.3c.2 4.5.5 8.5 1.2 12.4 3 .5 5.8.5 8.6 0 .7-4 1-8 1.2-12.4M10.3 11l.3 5M13.7 11l-.3 5"/>',
  plus: '<path class="thick" d="M12 4.5c.2 5 .1 10-.1 15M4.5 12.1c5-.2 10-.2 15 0"/>',
  ticket:
    '<path d="M3.5 7c5.7-.4 11.3-.4 17 0 .2 1 .2 2 .1 3-2.3.4-2.3 3.7 0 4 .1 1 .1 2-.1 3-5.7.4-11.3.4-17 0-.2-1-.2-2-.1-3 2.3-.4 2.3-3.6 0-4-.1-1-.1-2 .1-3zM14 9v.1M14 12v.1M14 15v.1"/>',
  close: '<path d="M5.5 5.8c4 4 8.5 8.3 13 12.7M18.3 5.5C14 10 10 14 5.7 18.5"/>',
  crown:
    '<path d="M4.5 17.5C4 14 3.7 11 3.5 7.5c1.7 1.7 3.2 3 4.8 4C9.5 9.3 10.8 7 12 4.5c1.3 2.5 2.5 4.8 3.8 7 1.7-1 3.2-2.4 4.7-4-.2 3.5-.5 6.5-1 10-5 .5-10 .5-15 0z"/>',
  copy:
    '<g class="a"><path d="M9 8.5c3.5-.3 7-.3 10.5 0 .3 3.7.3 7.3 0 11-3.5.3-7 .3-10.5 0-.3-3.7-.3-7.3 0-11z"/><path d="M6 15.5l-1.5-.2c-.3-3.6-.3-7.2 0-10.8 3.5-.3 7-.3 10.5 0l.2 1.3"/></g><path class="b" d="M5 12.8c1.8 1.6 3.2 3.2 4.7 5.2C12.5 13 15.5 9 19.5 6"/>',
  share:
    '<path d="M12 15.5c-.2-4-.2-7.5 0-11.5M7.8 8C9.5 7 11 5.7 12 4c1 1.7 2.5 3 4.2 4M7.5 11.5l-2 .1c-.3 2.7-.2 5.5.1 8.2 4.3.4 8.5.4 12.8 0 .3-2.7.4-5.5.1-8.2l-2-.1"/>',
};

function svg(markup: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstChild as SVGSVGElement;
}

export const icon = (name: keyof typeof ICONS): SVGSVGElement => svg(`<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`);

/** A wavy stroke as thick as the size it stands for: 0 small, 1 medium, 2 large. */
export const squiggle = (size: number): SVGSVGElement =>
  svg(`<svg class="squiggle" viewBox="0 0 64 30" aria-hidden="true" style="stroke-width:${[3, 7, 13][size]}"><path d="M9 19C17 6 25 7 30 15s14 10 25-3"/></svg>`);

/** A few drawings for the welcome, the empty list and the messages about being full or offline. */
const DOODLES = {
  welcome:
    '<path d="M24 92c22-38 40-40 40-18s-24 30-24 10 30-34 46-22"/><path d="M118 40c18-14 46-12 54 8s-6 40-30 40c-8 0-14-2-20-6l-18 8 6-20c-6-10-4-22 8-30zM130 58v.2M150 58v.2M130 70c6 6 14 6 20 0"/><path stroke-dasharray="2 9" d="M20 118c46-6 120 4 180-3"/>',
  empty:
    '<path d="M22 104c30-46 52-48 50-18s-32 28-26 4 44-46 60-28-8 40-18 26 20-46 46-42"/><path d="M134 46l44-34 14 18-44 34-21 5zM171 17l14 19M134 46l14 18"/><path fill="currentColor" d="M127 69l8-2-5-7"/><path stroke-dasharray="2 9" d="M30 120c40-6 100 5 160-2"/>',
  full: '<path d="M62 30c32-4 64-4 96 0 3 26 3 52 0 78-32 4-64 4-96 0-3-26-3-52 0-78zM74 46c20 14 46-8 72 4M72 66c24-10 50 16 76-2M76 88c18-18 42 14 68-6"/><path stroke-dasharray="2 9" d="M28 122c46-6 110 4 164-3"/>',
  offline:
    '<path d="M70 92c-18 0-26-10-26-22s10-20 22-18c2-18 16-28 34-28s30 10 34 26c16-2 30 8 30 22s-12 22-28 20z"/><path d="M58 108L164 20"/><path stroke-dasharray="2 9" d="M30 120c40-6 100 5 160-2"/>',
};

export const doodle = (name: keyof typeof DOODLES): SVGSVGElement => svg(`<svg class="doodle" viewBox="0 0 220 130" aria-hidden="true">${DOODLES[name]}</svg>`);
