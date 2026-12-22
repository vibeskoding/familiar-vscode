'use strict';
// The theme of the diagram types that keep fixed colours of their own unless each is told otherwise (black text on a dark box, white
// swimlanes under light text). Added to the options of diagram-theme.js: the same tokens, nothing else.

/** Bright roles for marks that must stand out on the box in every theme kind (the series fills of a dark theme are too dim for text). */
const ACCENTS = Object.freeze(['dg-bar-border', 'dg-today', 'dg-axis-text', 'dg-section-text']);
/** The venn palette of the library has eight entries. */
const VENN_SETS = 8;
/** A colour as the style text may hold it (no quote, brace or semicolon). */
const CSS_COLOUR = /^[#\w(),.\s%-]+$/;

const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value));

function themeVariables(get) {
  const [text, line, fill, section, border, bg] = ['dg-text', 'dg-line', 'dg-node-fill', 'dg-section-fill', 'dg-node-border', 'dg-bg'].map(get);
  const venn = Object.fromEntries(Array.from({ length: VENN_SETS }, (_, i) => [`venn${i + 1}`, get(ACCENTS[i % ACCENTS.length])]));
  return {
    ...defined({
      ...venn,
      vennTitleTextColor: text,
      vennSetTextColor: text,
      // Railroad terminals.
      secondBkg: fill,
      archEdgeColor: line,
      archEdgeArrowColor: line,
      archGroupBorderColor: border,
      emSwimlaneBackgroundOdd: section,
      emSwimlaneBackgroundStroke: border,
      quadrantPointTextFill: get('dg-text-light'),
    }),
    // The page's policy refuses the library's style element while it measures, so a label is measured in the page's text size: a
    // smaller one is never cut off.
    treeView: defined({ labelColor: text, lineColor: line, labelFontSize: get('dg-axis-size') }),
    radar: defined({ axisColor: line, graticuleColor: get('dg-grid') }),
    cynefin: defined({ complexBg: fill, complicatedBg: section, chaoticBg: section, clearBg: fill, confusionBg: bg, boundaryColor: line, arrowColor: line, textColor: text, labelColor: text }),
    wardley: defined({ backgroundColor: bg, axisColor: line, axisTextColor: text, gridColor: get('dg-grid'), componentFill: fill, componentStroke: text, componentLabelColor: text, linkStroke: line, annotationStroke: line, annotationTextColor: text, annotationFill: fill }),
  };
}

/** What no variable reaches: the relations of a C4 diagram are written in a fixed dark colour, and a journey writes its box labels in the text colour on a series fill. */
function themeCss(get) {
  const safe = (name) => (CSS_COLOUR.test(get(name)) ? get(name) : '');
  const [text, line, light] = [safe('dg-text'), safe('dg-line'), safe('dg-text-light')];
  const rules = [];
  if (text) rules.push(`text[fill="#444444"] { fill: ${text}; }`);
  if (light) rules.push(`switch div, switch div.label { color: ${light}; }`);
  if (line) rules.push(`line[stroke="#444444"], path[stroke="#444444"] { stroke: ${line}; }`);
  return rules.join(' ');
}

/** The anchor names of a Wardley map are black and its drawing takes no style text: the colour is set in the SVG text itself. O(length). */
function recolourAnchors(svg, read) {
  const text = (read('dg-text') || '').trim();
  return CSS_COLOUR.test(text) ? svg.replace(/(class="wardley-node-label" fill=")#000"/g, `$1${text}"`) : svg;
}

/** `options` (diagram-theme.js `libraryOptions`) with the colours above; `read(name)` is the token reader. O(tokens). */
function extendOptions(options, read) {
  const get = (name) => (read(name) || '').trim();
  return {
    ...options,
    themeVariables: { ...options.themeVariables, ...themeVariables(get) },
    themeCSS: `${options.themeCSS} ${themeCss(get)}`,
  };
}

module.exports = { extendOptions, recolourAnchors };
