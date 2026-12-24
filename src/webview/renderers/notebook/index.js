'use strict';
// WP7: notebook preview of an `ipynb` fence. It starts at the source (trust 'click'); nothing in a notebook is run.
const { parseNotebook } = require('./model');
const { notebookNode } = require('./view');

module.exports = {
  name: 'notebook',
  interprets: true,
  detect: require('./detect'),
  trust: 'click',
  preview: {
    render: async (source, { env }) => {
      const notebook = parseNotebook(source);
      // Required here: markdown.js itself requires the registry, which requires this file.
      const { createRenderer } = require('../../markdown');
      return { node: await notebookNode(notebook, env, createRenderer(env.t)) };
    },
  },
};
