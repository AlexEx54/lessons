(function initCommunicationTask(root) {
  'use strict';
  const markdown = root.SafeMarkdown || (typeof require === 'function' ? require('./safe-markdown.js') : null);
  const studentHelp = root.StudentHelpComponent || (typeof require === 'function' ? require('./student-help.js') : null);
  function renderCommunicationTask(task, doc = root.document) {
    const make = (tag, className, text) => {
      const node = doc.createElement(tag); node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const rich = (tag, text) => {
      const node = make(tag, 'safe-markdown');
      markdown.renderMarkdownInto(node, text, doc); return node;
    };
    const section = make('section', 'communication-task');
    section.append(make('h3', 'communication-task__title', task.title));
    const body = make('div', 'communication-task__body');
    const tasks = make('div', 'communication-task__tasks');
    const questions = make('section', 'communication-task__panel');
    questions.append(make('h4', '', '💬 Questions'));
    const list = make('ol', 'communication-task__questions');
    task.questions.forEach(text => list.append(rich('li', text)));
    questions.append(list);
    const mini = make('section', 'communication-task__panel');
    mini.append(make('h4', '', '🎯 Mini-task'), rich('div', task.miniTask.text));
    if (task.miniTask.example) {
      const example = rich('div', task.miniTask.example);
      example.classList.add('communication-task__example'); mini.append(example);
    }
    tasks.append(questions, mini);
    body.append(tasks, studentHelp.renderStudentHelp(task.help, doc)); section.append(body); return section;
  }
  const api = { renderCommunicationTask };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CommunicationTaskComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
