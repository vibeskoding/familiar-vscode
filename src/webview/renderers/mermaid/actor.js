'use strict';
// The library draws the person of a sequence diagram (`actor`) in fixed measures, twice the height of the other participants' boxes,
// whatever the layout says. The figure is made as tall as a box, its name moves up under it and its lifeline starts below the name.

const FIGURE = /<g class="actor-man actor-top"[^>]*>[\s\S]*?<\/g>/g;
const HEAD = /<circle[^>]*\bcx="([\d.]+)"[^>]*\bcy="([\d.-]+)"[^>]*\br="([\d.]+)"/;
/** The library's figure, head to feet, and where its lifeline starts below the actor's own top. */
const FIGURE_HEIGHT = 65;
const LIFELINE_START = 80;
/** The head's centre below the actor's top. */
const HEAD_OFFSET = 10;
/** The height the figure gets (a participant box's), the middle of its name below the figure's top, and where the lifeline starts. */
const HEIGHT = 30;
const NAME_AT = 40;
const LIFELINE_AT = 50;

/** The SVG text of a sequence diagram with every person figure in proportion. O(actors x length). */
function fitActorFigures(svg) {
  if (!svg.includes('actor-man actor-top')) return svg;
  const scale = HEIGHT / FIGURE_HEIGHT;
  const lifelines = [];
  const out = svg.replace(FIGURE, (figure) => {
    const head = HEAD.exec(figure);
    if (!head) return figure;
    const [cx, cy, r] = head.slice(1).map(Number);
    const top = cy - r;
    lifelines.push({ x: head[1], from: cy - HEAD_OFFSET + LIFELINE_START, to: top + LIFELINE_AT });
    const transform = ` transform="matrix(${scale} 0 0 ${scale} ${cx * (1 - scale)} ${top * (1 - scale)})"`;
    return figure.replace(/<(line|circle)\b/g, `<$1${transform}`).replace(/(<text\b[^>]*?\by=")[\d.-]+(")/, `$1${top + NAME_AT}$2`);
  });
  return lifelines.reduce((text, { x, from, to }) => text.replace(new RegExp(`(<line [^>]*x1="${x}" y1=")${from}("[^>]*class="actor-line)`), `$1${to}$2`), out);
}

module.exports = { fitActorFigures };
