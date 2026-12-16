'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { normalizeMatchWords, renderMatchWords } = require('../assets/components/match-words.js');
const model = require('../assets/components/exercise-state.js');
const { createDocument } = require('./helpers/lesson-dom.js');

function component(overrides = {}) {
  return {
    type: 'matchWords',
    id: 'target-vocabulary-match-words',
    title: 'Task 1 · Match the Words',
    instruction: 'Match the words with the pictures.',
    items: [{ id: 'hang-out', term: 'to hang out', imagePrompt: 'Friends spending time together' }],
    ...overrides,
  };
}

test('match words normalizes one to twelve items and preserves image URLs', () => {
  const normalized = normalizeMatchWords(component());
  assert.equal(normalized.items.length, 1);
  const withImage = component();
  withImage.items[0].imageSrc = ' /api/lesson-draft-assets/draft/image.png ';
  assert.equal(normalizeMatchWords(withImage).items[0].imageSrc, '/api/lesson-draft-assets/draft/image.png');

  const twelve = component({
    items: Array.from({ length: 12 }, (_, index) => ({
      id: `word-${index + 1}`, term: `Term ${index + 1}`, imagePrompt: `Prompt ${index + 1}`,
    })),
  });
  assert.equal(normalizeMatchWords(twelve).items.length, 12);
});

test('match words rejects malformed counts, text, and ids', () => {
  assert.throws(() => normalizeMatchWords(component({ type: 'other' })), /kebab-case id/);
  assert.throws(() => normalizeMatchWords(component({ title: ' ' })), /title/);
  assert.throws(() => normalizeMatchWords(component({ instruction: '' })), /instruction/);
  assert.throws(() => normalizeMatchWords(component({ items: [] })), /between 1 and 12/);
  assert.throws(() => normalizeMatchWords(component({
    items: Array.from({ length: 13 }, (_, index) => ({ id: `word-${index}`, term: 'Term', imagePrompt: 'Prompt' })),
  })), /between 1 and 12/);
  assert.throws(() => normalizeMatchWords(component({
    items: [{ id: 'Bad Id', term: 'Term', imagePrompt: 'Prompt' }],
  })), /unique kebab-case/);
  assert.throws(() => normalizeMatchWords(component({
    items: [{ id: 'same-id', term: 'One', imagePrompt: 'One' }, { id: 'same-id', term: 'Two', imagePrompt: 'Two' }],
  })), /unique kebab-case/);
  assert.throws(() => normalizeMatchWords(component({
    items: [{ id: 'empty-term', term: ' ', imagePrompt: 'Prompt' }],
  })), /item term/);
});

test('match words CSS defines correct image overlay, wrong feedback, drag ghost, and responsive grids', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'components', 'match-words.css'), 'utf8');
  assert.match(css, /match-words__feedback--correct/);
  assert.match(css, /match-words__feedback--wrong/);
  assert.match(css, /match-words__drag-ghost/);
  assert.match(css, /grid-template-columns: repeat\(5/);
  assert.match(css, /@media \(max-width: 820px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
});

test('teacher alone sees each picture\'s word on its drop zone until it is matched', () => {
  const source = component({ items: [
    { id: 'hang-out', term: 'to hang out', imagePrompt: 'Friends spending time together' },
    { id: 'chill', term: 'to chill', imagePrompt: 'A teenager resting on a sofa' },
  ] });
  const layout = { order: [1, 0], wordIds: ['word-a', 'word-b'], pictureIds: ['picture-a', 'picture-b'] };
  const presentation = model.presentation(source, layout);
  const render = viewerRole => renderMatchWords(source, { presentation, viewerRole, showImagePrompts: false }, createDocument());
  const labels = node => node.querySelectorAll('.match-words__drop-label')
    .map(label => [label.textContent, label.classList.contains('match-words__drop-label--hint')]);
  const teacher = render('teacher');
  assert.deepEqual(labels(teacher), [['to hang out', true], ['to chill', true]]);
  assert.deepEqual(labels(render('student')), [['Drop word here', false], ['Drop word here', false]]);
  teacher.updateState({ matches: { 'word-b': 'picture-b' } }, { feedback: false });
  assert.deepEqual(labels(teacher), [['to hang out', true], ['to chill', false]]);
  teacher.dispose();
});

test('lesson editor renders match words for the teacher', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'assets', 'lesson-editor.js'), 'utf8');
  assert.match(editor, /matchWords: .*viewerRole: 'teacher'/);
});
