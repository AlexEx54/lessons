'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createDocument } = require('./helpers/lesson-dom.js');
const {
  SANDBOX,
  normalizeEmbeddedActivity,
  parseEmbedSource,
  sourceHint,
  renderEmbeddedActivity,
} = require('../assets/components/embedded-activity.js');
const Edits = require('../assets/lesson-template-edits.js');
const { STATIC_BLOCKS } = require('../assets/lesson-template-statics.js');
const { createControlCatalog } = require('../lib/lesson-templates/control-catalog.js');
const { validateTemplate } = require('../lib/lesson-templates/validate-template.js');

const WORDWALL_EMBED = '<iframe style="max-width:100%" src="https://wordwall.net/embed/0f1e2d3c?themeId=1&amp;templateId=5&amp;fontStackId=0" width="500" height="380" frameborder="0" allowfullscreen></iframe>';

function component(overrides = {}) {
  return { type: 'embeddedActivity', id: 'warm-up-game', title: ' Play the   game ', ...overrides };
}

test('normalizes the title and drops empty optional fields', () => {
  assert.deepEqual(normalizeEmbeddedActivity(component({ instruction: ' ', src: '', aspectRatio: null })), {
    type: 'embeddedActivity',
    id: 'warm-up-game',
    title: 'Play the game',
  });
  assert.deepEqual(normalizeEmbeddedActivity(component({
    instruction: ' Play  twice. ',
    src: ' https://example.com/quiz?a=1&b=2 ',
    aspectRatio: 1.31579,
  })), {
    type: 'embeddedActivity',
    id: 'warm-up-game',
    title: 'Play the game',
    instruction: 'Play twice.',
    src: 'https://example.com/quiz?a=1&b=2',
    aspectRatio: 1.316,
  });
});

test('rejects schema drift, a missing title and anything but an https source', () => {
  assert.throws(() => normalizeEmbeddedActivity(component({ type: 'videoPlayer' })), /kebab-case id/);
  assert.throws(() => normalizeEmbeddedActivity(component({ id: 'Warm Up' })), /kebab-case id/);
  assert.throws(() => normalizeEmbeddedActivity(component({ html: '<iframe>' })), /unsupported fields/);
  assert.throws(() => normalizeEmbeddedActivity(component({ title: ' ' })), /requires a title/);
  assert.throws(() => normalizeEmbeddedActivity(component({ instruction: 5 })), /instruction must be a string/);
  for (const src of ['http://example.com', 'javascript:alert(1)', 'https://', 'https://user:pass@example.com', '/api/x', 'example.com']) {
    assert.throws(() => normalizeEmbeddedActivity(component({ src })), /https URL/, src);
  }
  assert.throws(() => normalizeEmbeddedActivity(component({ src: `https://example.com/${'a'.repeat(2000)}` })), /https URL/);
  assert.throws(() => normalizeEmbeddedActivity(component({ aspectRatio: 10 })), /aspectRatio/);
  assert.throws(() => normalizeEmbeddedActivity(component({ aspectRatio: '4:3' })), /aspectRatio/);
});

test('takes the src and proportions from embed code, never its markup', () => {
  assert.deepEqual(parseEmbedSource(WORDWALL_EMBED), {
    src: 'https://wordwall.net/embed/0f1e2d3c?themeId=1&templateId=5&fontStackId=0',
    aspectRatio: 1.316,
  });
  // Unquoted attributes, percentage sizes and a wrapper around the frame.
  assert.deepEqual(
    parseEmbedSource('<div style="position:relative"><iframe width=100% height=600 src=https://learningapps.org/watch?app=1></iframe></div>'),
    { src: 'https://learningapps.org/watch?app=1' },
  );
  assert.deepEqual(parseEmbedSource('  https://quizlet.com/123/match/embed  '), { src: 'https://quizlet.com/123/match/embed' });
  assert.deepEqual(parseEmbedSource('   '), { src: '' });
  for (const text of ['<iframe src="http://example.com"></iframe>', '<div>no frame</div>', 'not a link', 'javascript:alert(1)']) {
    assert.throws(() => parseEmbedSource(text), /https:\/\/… или код встраивания/, text);
  }
});

test('hints at Wordwall page links, which cannot be embedded', () => {
  assert.match(sourceHint('https://wordwall.net/resource/12345/past-simple'), /Встроить/);
  assert.match(sourceHint('https://wordwall.net/ru/resource/12345'), /Встроить/);
  assert.equal(sourceHint('https://wordwall.net/embed/0f1e2d3c?themeId=1'), '');
  assert.equal(sourceHint('https://example.com/resource/1'), '');
});

function find(node, className) {
  return node.querySelector(`.${className}`);
}

function type(node, value) {
  if ('value' in node && node.tagName === 'TEXTAREA') node.value = value;
  else node.textContent = value;
  node.listeners.input.forEach(listener => listener({}));
}

test('renders a sandboxed frame with the stored proportions and a link to open it', () => {
  const doc = createDocument();
  const node = renderEmbeddedActivity(normalizeEmbeddedActivity(component({
    instruction: 'Play twice.',
    src: 'https://wordwall.net/embed/abc',
    aspectRatio: 1.316,
  })), {}, doc);
  assert.equal(node.dataset.componentId, 'warm-up-game');
  assert.equal(node.querySelector('h3').textContent, 'Play the game');
  assert.equal(find(node, 'embedded-activity__instruction').textContent, 'Play twice.');
  const frame = find(node, 'embedded-activity__frame');
  assert.equal(frame.style['--embedded-activity-ratio'], '1.316');
  const iframe = frame.querySelector('iframe');
  assert.equal(iframe.src, 'https://wordwall.net/embed/abc');
  assert.equal(iframe.attributes.sandbox, SANDBOX);
  assert.doesNotMatch(SANDBOX, /allow-top-navigation/);
  assert.equal(iframe.attributes.loading, 'lazy');
  const link = find(node, 'embedded-activity__open');
  assert.equal(link.href, 'https://wordwall.net/embed/abc');
  assert.equal(link.rel, 'noopener noreferrer');
  assert.equal(find(node, 'embedded-activity__edit'), null);
});

test('shows a placeholder until a source is added', () => {
  const node = renderEmbeddedActivity(component(), {}, createDocument());
  assert.equal(find(node, 'embedded-activity__empty').textContent, 'Упражнение пока не добавлено');
  assert.equal(node.querySelector('iframe'), null);
  assert.equal(find(node, 'embedded-activity__instruction'), null);
});

test('saves pasted embed code as src and proportions, clearing what was emptied', async () => {
  const saves = [];
  const dirty = [];
  const node = renderEmbeddedActivity(component({ instruction: 'Old', src: 'https://example.com/a', aspectRatio: 2 }), {
    onSave: async (changes, id) => { saves.push([changes, id]); },
    onDirtyChange: value => dirty.push(value),
  }, createDocument());
  find(node, 'embedded-activity__edit').click();
  const source = node.querySelector('textarea');
  assert.equal(source.value, 'https://example.com/a');

  type(source, 'https://wordwall.net/resource/1');
  assert.match(find(node, 'embedded-activity__note').textContent, /Встроить/);
  type(source, WORDWALL_EMBED);
  assert.equal(find(node, 'embedded-activity__note').hidden, true);
  type(find(node, 'embedded-activity__instruction'), '  ');
  assert.equal(dirty.at(-1), true);

  find(node, 'embedded-activity__save').click();
  await new Promise(setImmediate);
  assert.deepEqual(saves, [[{
    title: 'Play the game',
    instruction: null,
    src: 'https://wordwall.net/embed/0f1e2d3c?themeId=1&templateId=5&fontStackId=0',
    aspectRatio: 1.316,
  }, 'warm-up-game']]);
  assert.equal(dirty.at(-1), false);
  assert.equal(node.querySelector('textarea'), null);
  assert.equal(node.querySelector('iframe').src, 'https://wordwall.net/embed/0f1e2d3c?themeId=1&templateId=5&fontStackId=0');
});

test('keeps the proportions of an unchanged link and refuses an invalid source', async () => {
  const saves = [];
  const errors = [];
  const node = renderEmbeddedActivity(component({ src: 'https://example.com/a', aspectRatio: 2 }), {
    onSave: async (changes) => { saves.push(changes); },
    onError: message => errors.push(message),
  }, createDocument());
  find(node, 'embedded-activity__edit').click();
  type(node.querySelector('textarea'), 'http://example.com/a');
  assert.equal(find(node, 'embedded-activity__note').classList.contains('embedded-activity__note--error'), true);
  find(node, 'embedded-activity__save').click();
  await new Promise(setImmediate);
  assert.deepEqual(saves, []);
  assert.match(errors[0], /https:\/\//);

  type(node.querySelector('textarea'), 'https://example.com/a');
  find(node, 'embedded-activity__save').click();
  await new Promise(setImmediate);
  assert.deepEqual(saves, [{ title: 'Play the game', instruction: null, src: 'https://example.com/a', aspectRatio: 2 }]);
});

test('cancel restores the saved view without saving', () => {
  const dirty = [];
  const node = renderEmbeddedActivity(component(), {
    onSave: async () => { throw new Error('must not save'); },
    onDirtyChange: value => dirty.push(value),
  }, createDocument());
  find(node, 'embedded-activity__edit').click();
  type(node.querySelector('h3'), 'Other');
  node.querySelector('.embedded-activity__editor-actions').children[0].click();
  assert.equal(node.querySelector('h3').textContent, 'Play the game');
  assert.equal(node.querySelector('textarea'), null);
  assert.equal(dirty.at(-1), false);
});

test('component is wired into the lesson and template pages, its view and the class rules', () => {
  const root = path.join(__dirname, '..');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const { studentComponent } = require('../assets/class-rules.js');
  const component = { type: 'embeddedActivity', id: 'warm-up-game', title: 'Play', src: 'https://wordwall.net/embed/x' };
  assert.equal(studentComponent(component, {}), component);
  assert.match(read('assets/lesson-view.js'), /embeddedActivity: \['EmbeddedActivityComponent', 'renderEmbeddedActivity'\]/);
  assert.match(read('assets/lesson-editor.js'), /onSave: state\.draftStatus === 'review' \? saveEmbeddedActivity/);
  for (const page of ['lesson-editor.html', 'lesson-template-editor.html'].map(read)) {
    assert.match(page, /<script src="\/assets\/components\/embedded-activity\.js" defer><\/script>/);
    assert.match(page, /<link rel="stylesheet" href="\/assets\/components\/embedded-activity\.css" \/>/);
  }
});

test('a template holds the block as a static one, with or without its link', () => {
  const block = { id: 'practice-game', kind: 'static', component: { ...STATIC_BLOCKS.embeddedActivity.sample } };
  const template = {
    schemaVersion: 'lesson-template-v1',
    id: 'embed',
    title: 'Embed',
    inputs: { topic: { label: 'Тема' } },
    stages: [{ id: 'practice', title: 'Practice', blocks: [block] }],
  };
  const errors = () => validateTemplate(template, createControlCatalog([])).errors.map(error => error.message);
  assert.deepEqual(errors(), []);

  // The template editor saves what the block's editor sends: null clears a field.
  Edits.applyStaticChanges(block, { title: 'Play', instruction: null, src: 'https://wordwall.net/embed/x', aspectRatio: 1.5 });
  assert.deepEqual(block.component, { type: 'embeddedActivity', title: 'Play', src: 'https://wordwall.net/embed/x', aspectRatio: 1.5 });
  assert.deepEqual(errors(), []);
  assert.throws(() => Edits.applyStaticChanges(block, { src: 'http://wordwall.net/embed/x' }), /https URL/);
  assert.equal(block.component.src, 'https://wordwall.net/embed/x');

  block.component.src = 'javascript:alert(1)';
  assert.match(errors().join('\n'), /Блок practice-game: содержимое не подходит компоненту: EmbeddedActivity src must be an https URL/);
});
