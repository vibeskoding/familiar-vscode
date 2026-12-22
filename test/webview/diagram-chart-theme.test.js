'use strict';
// The chart palette of the diagram theme (gantt, pie, journey, timeline, git graph, quadrant, xy chart, state, class, ER, requirement): which Mermaid
// variables are set from which tokens, the contrast of text on every bar, slice and section in the dark and light kinds, and the colour rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { themeVariables, chartVariables, libraryOptions } = require('../../src/webview/diagram-theme');
const { contrast, parseColour, readableOn } = require('../../src/webview/diagram-colour');
const { readerFor } = require('./diagram-kinds');

const KINDS = ['dark', 'light'];
const BOX = { dark: '#1C1D1E', light: '#F1F1F1' };
const SERIES = Array.from({ length: 6 }, (_, i) => `dg-s${i + 1}`);

test('the measured dark gantt values reach the Mermaid variables (spec-diff3, LC-370 to LC-379)', () => {
  const v = themeVariables(readerFor('dark'), true);
  assert.equal(v.taskBkgColor, '#2D455F');
  assert.equal(v.taskBorderColor, '#57A3F8');
  assert.equal(v.todayLineColor, '#EF8773');
  assert.equal(v.gridColor, '#262729');
  assert.equal(v.sectionBkgColor, '#1D1E1F');
  assert.equal(v.altSectionBkgColor, '#1C1D1E');
  assert.equal(v.critBorderColor, '#EF8773');
  assert.equal(v.activeTaskBorderColor, '#57A3F8');
  assert.equal(v.taskTextColor, '#BFBFBF');
  assert.equal(v.taskTextOutsideColor, '#BFBFBF');
  assert.equal(v.axisTextColor, '#9D9D9E');
});

test('every chart family is set in both kinds: gantt, pie 12, scale 12, git 8, journey 8, quadrants 4, state, class, ER, requirement, xy chart', () => {
  for (const kind of KINDS) {
    const v = themeVariables(readerFor(kind), kind === 'dark');
    const need = ['taskBkgColor', 'activeTaskBkgColor', 'doneTaskBkgColor', 'critBkgColor', 'todayLineColor', 'gridColor', 'sectionBkgColor', 'altSectionBkgColor', 'excludeBkgColor',
      'pieStrokeColor', 'pieTitleTextColor', 'pieSectionTextColor', 'quadrantPointFill', 'quadrantTitleFill', 'stateBkg', 'transitionColor', 'compositeBackground', 'classText',
      'attributeBackgroundColorOdd', 'requirementBackground', 'relationColor', 'faceColor', 'commitLabelColor', 'actor0', 'actor5'];
    for (let i = 0; i < 12; i += 1) need.push(`pie${i + 1}`, `cScale${i}`, `cScaleLabel${i}`, `cScaleInv${i}`);
    for (let i = 0; i < 8; i += 1) need.push(`git${i}`, `gitBranchLabel${i}`, `fillType${i}`);
    for (let i = 1; i <= 4; i += 1) need.push(`quadrant${i}Fill`, `quadrant${i}TextFill`);
    for (const name of need) assert.ok(v[name], `${kind}: ${name}`);
    assert.ok(v.xyChart.plotColorPalette.split(',').length >= 4, `${kind}: xy palette`);
    assert.equal(v.pieTitleTextSize, '14px', 'pie text sizes follow the diagram font size, not the library 25 px');
  }
});

test('a theme change re-draws with new values: the same function gives other colours for another reader', () => {
  const dark = themeVariables(readerFor('dark'), true);
  const light = themeVariables(readerFor('light'), false);
  assert.notEqual(dark.sectionBkgColor, light.sectionBkgColor);
  assert.equal(dark.darkMode, true);
  assert.equal(light.darkMode, false);
  assert.notDeepEqual(libraryOptions(readerFor('dark'), true), libraryOptions(readerFor('light'), false), 'the page cache key (the options) differs, so a theme change draws again');
});

test('text on every bar, slice and section reaches 4.5:1 in the dark and light kinds', () => {
  for (const kind of KINDS) {
    const read = readerFor(kind);
    const v = themeVariables(read, kind === 'dark');
    const fills = [['task', 'taskBkgColor', 'taskTextColor'], ['active', 'activeTaskBkgColor', 'activeTaskTextColor'], ['done', 'doneTaskBkgColor', 'doneTaskTextColor'], ['crit', 'critBkgColor', 'critTextColor']];
    for (const [name, fill, text] of fills) assert.ok(contrast(v[fill], v[text]) >= 4.5, `${kind} ${name} bar: ${v[fill]} with ${v[text]} = ${contrast(v[fill], v[text]).toFixed(2)}`);
    for (const name of SERIES) {
      const fill = read(name);
      const text = readableOn(fill, read('dg-text-light'), read('dg-text-dark'));
      assert.ok(contrast(fill, text) >= 4.5, `${kind} ${name} ${fill} with ${text}: ${contrast(fill, text).toFixed(2)}`);
    }
    for (let i = 0; i < 12; i += 1) assert.ok(contrast(v[`cScale${i}`], v[`cScaleLabel${i}`]) >= 4.5, `${kind} scale ${i}`);
    for (let i = 1; i <= 4; i += 1) assert.ok(contrast(v[`quadrant${i}Fill`], v[`quadrant${i}TextFill`]) >= 4.5, `${kind} quadrant ${i}`);
    for (let i = 0; i < 8; i += 1) assert.ok(contrast(v[`git${i}`], v[`gitBranchLabel${i}`]) >= 4.5, `${kind} git ${i}`);
    assert.ok(contrast(v.pieSectionTextColor, v.pie1) >= 4.5 && contrast(v.pieSectionTextColor, v.pie6) >= 4.5, `${kind} pie section text`);
  }
});

test('the edges of the chart read against the box: bar border, today line and critical border 3:1; axis and section text 4.5:1; the grid stays faint (under 1.5:1)', () => {
  for (const kind of KINDS) {
    const v = themeVariables(readerFor(kind), kind === 'dark');
    const box = readerFor(kind)('dg-bg') || BOX[kind];
    for (const name of ['taskBorderColor', 'todayLineColor', 'critBorderColor']) assert.ok(contrast(v[name], box) >= 3, `${kind} ${name} ${v[name]} on ${box}: ${contrast(v[name], box).toFixed(2)}`);
    for (const name of ['axisTextColor', 'sectionTextColor', 'taskTextOutsideColor']) assert.ok(contrast(v[name], box) >= 4.5, `${kind} ${name}: ${contrast(v[name], box).toFixed(2)}`);
  }
  const dark = themeVariables(readerFor('dark'), true);
  assert.ok(contrast(dark.gridColor, '#1C1D1E') < 1.5, 'the dark grid is very faint');
});

test('one coherent palette in the dark kind: fills in the steel-blue and neutral family or the coral, emphasis blue, edges neutral, today and critical coral (never terracotta, pure red or the library grey)', () => {
  const read = readerFor('dark');
  const rgb = (name) => parseColour(read(name));
  for (const name of [...SERIES, 'dg-bar-fill', 'dg-bar-active-fill', 'dg-bar-done-fill', 'dg-crit-fill']) {
    const [r, g, b] = rgb(name);
    const bluish = b >= r && b >= g - 8;
    const coral = r > b && r - g < 40 && r < 120;
    assert.ok(bluish || coral || Math.max(r, g, b) - Math.min(r, g, b) < 24, `${name} ${read(name)} is steel blue, a neutral or the dark coral`);
  }
  const [br, bg, bb] = rgb('dg-bar-border');
  assert.ok(bb > 200 && bb > br + 80, 'the emphasis border is a bright blue');
  for (const name of ['dg-today', 'dg-crit-border']) {
    const [r, g, b] = rgb(name);
    assert.ok(r > 200 && g > 90 && g < 170 && b > 90 && b < 170, `${name} ${read(name)} is the warm coral, not pure red`);
    assert.notEqual(read(name).toUpperCase(), '#D97757', 'not terracotta');
  }
  assert.equal(read('dg-grid'), '#262729');
});

test('chartVariables leaves out what no token gives (a reader with nothing returns an empty set, so the library defaults stay)', () => {
  assert.deepEqual(chartVariables(() => ''), { pieOpacity: '1', packet: {} });
});

test('readableOn picks the stronger text; a colour it cannot read gets the light text; contrast is symmetric and 21 for black on white', () => {
  assert.equal(readableOn('#2D455F', '#BFBFBF', '#1F1F1F'), '#BFBFBF');
  assert.equal(readableOn('#E0E0E0', '#BFBFBF', '#1F1F1F'), '#1F1F1F');
  assert.equal(readableOn('var(--x)', '#BFBFBF', '#1F1F1F'), '#BFBFBF');
  assert.equal(readableOn('rgb(45, 69, 95)', '#BFBFBF', '#1F1F1F'), '#BFBFBF');
  assert.ok(Math.abs(contrast('#000000', '#FFFFFF') - 21) < 0.01);
  assert.equal(contrast('#123456', '#654321'), contrast('#654321', '#123456'));
  assert.equal(contrast('nope', '#fff'), 0);
  assert.deepEqual(parseColour('rgba(1, 2, 3, 0.5)'), [1, 2, 3]);
  assert.deepEqual(parseColour('#abc'), [170, 187, 204]);
  assert.equal(parseColour('#12345'), undefined);
});
