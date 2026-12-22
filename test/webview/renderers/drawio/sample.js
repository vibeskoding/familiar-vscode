'use strict';
// Draw.io sources for the tests: a flowchart, a UML class and ER page, a library page, and a compressed two-page file.
const zlib = require('zlib');

const cell = (id, attrs, geometry) => `<mxCell id="${id}" ${attrs} parent="1">${geometry}</mxCell>`;
const vertex = (id, value, style, x, y, w, h) => cell(id, `value="${value}" style="${style}" vertex="1"`, `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`);
const edge = (id, value, style, source, target) => cell(id, `value="${value}" style="${style}" edge="1" source="${source}" target="${target}"`, '<mxGeometry relative="1" as="geometry"/>');
const model = (cells) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('')}</root></mxGraphModel>`;

const FLOWCHART = model([
  vertex('a', 'Start', 'ellipse;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;', 140, 20, 120, 50),
  vertex('b', 'Is the &lt;br&gt;cache warm?', 'rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;', 120, 120, 160, 90),
  vertex('c', 'Read database', 'shape=cylinder3;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;', 340, 130, 100, 80),
  vertex('d', 'Return value', 'rounded=1;whiteSpace=wrap;html=1;', 140, 270, 120, 50),
  vertex('e', 'Report', 'shape=document;whiteSpace=wrap;html=1;', 340, 270, 100, 60),
  edge('f', '', 'edgeStyle=orthogonalEdgeStyle;rounded=1;', 'a', 'b'),
  edge('g', 'no', 'edgeStyle=orthogonalEdgeStyle;', 'b', 'c'),
  edge('h', 'yes', 'edgeStyle=orthogonalEdgeStyle;', 'b', 'd'),
  edge('i', '', 'edgeStyle=orthogonalEdgeStyle;dashed=1;endArrow=open;exitX=0.5;exitY=1;entryX=1;entryY=0.5;', 'c', 'd'),
]);

const CLASSES = model([
  vertex('k', 'User', 'swimlane;fontStyle=1;childLayout=stackLayout;startSize=26;', 40, 40, 160, 86),
  `<mxCell id="k1" value="+ id: string" style="text;strokeColor=none;fillColor=none;align=left;spacingLeft=4;" vertex="1" parent="k"><mxGeometry y="26" width="160" height="30" as="geometry"/></mxCell>`,
  `<mxCell id="k2" value="+ login(): void" style="text;strokeColor=none;fillColor=none;align=left;spacingLeft=4;" vertex="1" parent="k"><mxGeometry y="56" width="160" height="30" as="geometry"/></mxCell>`,
  vertex('l', 'Order', 'swimlane;startSize=26;', 320, 40, 160, 60),
  edge('m', '1..*', 'endArrow=ERmany;startArrow=ERmandOne;endFill=0;', 'k', 'l'),
  vertex('n', 'Actor', 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;', 60, 180, 30, 60),
  vertex('o', 'Cloud', 'ellipse;shape=cloud;whiteSpace=wrap;', 150, 170, 140, 90),
  vertex('p', 'Server', 'shape=cube;whiteSpace=wrap;size=14;fillColor=#e1d5e7;strokeColor=#9673a6;', 320, 180, 90, 70),
  vertex('q', '', 'shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.lambda;verticalLabelPosition=bottom;verticalAlign=top;fillColor=#ED7100;strokeColor=#ffffff;', 440, 180, 60, 60),
  vertex('r', 'Note: retries are idempotent', 'shape=note;whiteSpace=wrap;size=16;fillColor=#fff2cc;', 40, 280, 150, 70),
  vertex('s', 'Store', 'shape=step;perimeter=stepPerimeter;whiteSpace=wrap;', 220, 290, 130, 50),
]);

const compressed = (xml) => zlib.deflateRawSync(encodeURIComponent(xml)).toString('base64');
const PAGES = `<mxfile host="app.diagrams.net"><diagram id="1" name="Flow">${compressed(FLOWCHART)}</diagram><diagram id="2" name="Ünïcode 図">${compressed(CLASSES)}</diagram></mxfile>`;
const PLAIN = `<?xml version="1.0"?>\n<mxfile><diagram name="Flow">${FLOWCHART}</diagram></mxfile>`;

module.exports = { FLOWCHART, CLASSES, PAGES, PLAIN, model, vertex, edge, compressed };
