(function initStudentHelp(root) {
  'use strict';
  // The green Student Help block: three columns of words, phrases and sentence starters.
  // Shared by the communication cards, one block per card, and the task cards, one for all of them.
  const markdown = root.SafeMarkdown || (typeof require === 'function' ? require('./safe-markdown.js') : null);
  const COLUMNS = [['vocabulary', 'Useful vocab'], ['phrases', 'Useful phrases'], ['sentenceStarters', 'Sentence starters']];
  function renderStudentHelp(help, doc = root.document) {
    const make = (tag, name, text) => {
      const node = doc.createElement(tag); node.className = name;
      if (text) node.textContent = text;
      return node;
    };
    const columns = make('div', 'student-help__columns');
    for (const [key, title] of COLUMNS) {
      const list = make('ul', 'student-help__list');
      for (const text of help[key]) {
        const line = make('li', 'safe-markdown');
        markdown.renderMarkdownInto(line, text, doc);
        list.append(line);
      }
      const column = make('section', 'student-help__column');
      column.append(make('h5', 'student-help__column-title', title), list);
      columns.append(column);
    }
    const section = make('section', 'student-help');
    section.append(make('h4', 'student-help__title', '✅ Student Help'), columns);
    return section;
  }
  const api = { COLUMNS, renderStudentHelp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StudentHelpComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
