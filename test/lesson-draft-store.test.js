'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createSentenceCorrectionAnswerKey } = require('../assets/components/sentence-correction.js');
const { openDatabase } = require('../lib/db.js');
const {
  completeLessonDraft,
  createLessonDraft,
  failLessonDraft,
  findLessonDraft,
  listLessonDrafts,
  publishLessonDraft,
  retryLessonDraft,
} = require('../lib/lesson-draft-store.js');
const { updateDraftAudio, updateDraftComponent, updateDraftPicture } = require('./helpers/draft-edits.js');
const { createUser } = require('../lib/user-store.js');

function admin(database, suffix) {
  return createUser({
    email: `admin-${suffix}@example.com`,
    displayName: `Admin ${suffix}`,
    passwordHash: 'unused',
    role: 'admin',
  }, database);
}

test('lesson drafts are isolated by owner and sorted by latest update', () => {
  const database = openDatabase(':memory:');
  const firstAdmin = admin(database, 'one');
  const secondAdmin = admin(database, 'two');
  const older = createLessonDraft({ ownerAdminId: firstAdmin.id, topic: 'Older', template: 'template-1' }, database);
  const newer = createLessonDraft({ ownerAdminId: firstAdmin.id, topic: 'Newer', template: 'template-1' }, database);
  createLessonDraft({ ownerAdminId: secondAdmin.id, topic: 'Private', template: 'template-1' }, database);
  database.prepare('UPDATE lesson_drafts SET updated_at = ? WHERE id = ?')
    .run('2026-01-01T00:00:00.000Z', older.id);
  database.prepare('UPDATE lesson_drafts SET updated_at = ? WHERE id = ?')
    .run('2026-02-01T00:00:00.000Z', newer.id);

  assert.deepEqual(listLessonDrafts(firstAdmin.id, database).map(item => item.topic), ['Newer', 'Older']);
  assert.equal(findLessonDraft(older.id, secondAdmin.id, database), null);
  assert.equal(listLessonDrafts(secondAdmin.id, database).length, 1);
  database.close();
});

test('lesson draft lifecycle only allows the supported transitions', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'lifecycle');
  const readyDraft = createLessonDraft({ ownerAdminId: owner.id, topic: 'Ready', template: 'template-1' }, database);
  const ready = completeLessonDraft(readyDraft.id, owner.id, { meta: { title: 'Ready lesson' } }, database);
  assert.equal(ready.status, 'review');
  assert.deepEqual(ready.content, { meta: { title: 'Ready lesson' } });
  assert.throws(() => failLessonDraft(ready.id, owner.id, 'Late failure', database), /нельзя перевести/);
  const published = publishLessonDraft(ready.id, owner.id, database);
  assert.equal(published.status, 'published');
  assert.ok(published.publishedAt);

  const failedDraft = createLessonDraft({ ownerAdminId: owner.id, topic: 'Retry', template: 'template-1' }, database);
  assert.equal(failLessonDraft(failedDraft.id, owner.id, 'Provider error', database).status, 'failed');
  assert.equal(retryLessonDraft(failedDraft.id, owner.id, database).status, 'generating');
  assert.throws(() => retryLessonDraft(failedDraft.id, owner.id, database), /только для черновика с ошибкой/);
  database.close();
});

test('teacher note content can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'note-owner');
  const outsider = admin(database, 'note-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Notes', template: 'template-1' }, database);
  const lesson = {
    stages: [{
      id: 'warm-up',
      content: [{ type: 'teacherNote', id: 'note-1', text: 'Original' }],
    }],
  };
  const ready = completeLessonDraft(pending.id, owner.id, lesson, database);
  database.prepare('UPDATE lesson_drafts SET updated_at = ? WHERE id = ?')
    .run('2020-01-01T00:00:00.000Z', ready.id);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'note-1',
    changes: { text: '  **Updated**\n\n- One\n- Two  ' },
  }, database);
  assert.equal(updated.content.stages[0].content[0].text, '**Updated**\n\n- One\n- Two');
  assert.notEqual(updated.updatedAt, '2020-01-01T00:00:00.000Z');
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'teacherNote', componentId: 'note-1',
    changes: { text: 'Foreign' },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'missing',
    changes: { text: 'Missing' },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'note-1',
    changes: { text: '   ' },
  }, database), /не может быть пустым/);

  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'note-1',
    changes: { text: 'Too late' },
  }, database), /только черновик на проверке/);
  database.close();
});

test('teacher note update rejects malformed content and duplicate component ids', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'invalid-notes');
  const malformedDraft = createLessonDraft({ ownerAdminId: owner.id, topic: 'Malformed', template: 'template-1' }, database);
  completeLessonDraft(malformedDraft.id, owner.id, { stages: [{ content: {} }] }, database);
  assert.throws(() => updateDraftComponent({
    id: malformedDraft.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'note-1',
    changes: { text: 'Text' },
  }, database), /повреждена/);

  const duplicateDraft = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate', template: 'template-1' }, database);
  completeLessonDraft(duplicateDraft.id, owner.id, {
    stages: [
      { content: [{ type: 'teacherNote', id: 'same-note', text: 'One' }] },
      { content: [{ type: 'teacherNote', id: 'same-note', text: 'Two' }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicateDraft.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'same-note',
    changes: { text: 'Text' },
  }, database), /несколько/);
  database.close();
});

test('composite teacher note update edits custom text and keeps only its own blocks', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'composite-note');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Composite', template: 'template-1' }, database);
  const blocks = [{
    type: 'teacherNoteBlock', id: 'first-block', title: 'First', titleColor: '#6545F5', icon: 'audio', text: 'One',
  }, {
    type: 'teacherNoteBlock', id: 'second-block', title: 'Second', titleColor: '#20A85B', icon: 'chat', text: 'Two',
  }];
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{ type: 'teacherNote', id: 'composite-note', blocks }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'composite-note',
    changes: { text: ' My own note ', retainedBlockIds: ['second-block'] },
  }, database).content.stages[0].content[0];
  assert.equal(updated.text, 'My own note');
  assert.deepEqual(updated.blocks, [blocks[1]]);

  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'composite-note',
    changes: { text: 'Text', retainedBlockIds: ['unknown-block'] },
  }, database), /неизвестный подблок/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'composite-note',
    changes: { text: '', retainedBlockIds: [] },
  }, database), /текст или хотя бы один подблок/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'composite-note',
    changes: { text: 'Text', retainedBlockIds: ['second-block', 'second-block'] },
  }, database), /повторяющиеся/);
  database.close();
});

test('teacher note sub-blocks change icon, color and tip; new sub-blocks are added after the kept ones', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'styled-note');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Styled', template: 'template-1' }, database);
  const first = {
    type: 'teacherNoteBlock', id: 'first-block', title: 'First', titleColor: '#6545F5', icon: 'audio', text: 'One', tip: { text: 'Hint' },
  };
  const second = { type: 'teacherNoteBlock', id: 'second-block', title: 'Second', titleColor: '#20A85B', icon: 'chat', text: 'Two' };
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{ type: 'teacherNote', id: 'styled-note', blocks: [first, second] }] }],
  }, database);
  const update = changes => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'teacherNote', componentId: 'styled-note',
    changes,
  }, database)
    .content.stages[0].content[0];

  let note = update({ blocks: [{ ...first, icon: 'trophy', titleColor: '#2F80ED', tip: null }] });
  assert.deepEqual(note.blocks[0], { type: 'teacherNoteBlock', id: 'first-block', title: 'First', titleColor: '#2F80ED', icon: 'trophy', text: 'One' });
  note = update({ blocks: [{ ...second, tip: { text: ' Smile. ' } }] });
  assert.deepEqual(note.blocks[1].tip, { text: 'Smile.' });

  const added = { id: 'styled-note-block-3', title: ' New ', titleColor: '#e0812d', icon: 'key', text: 'Three', tip: null };
  note = update({ retainedBlockIds: ['second-block'], addedBlocks: [added] });
  assert.deepEqual(note.blocks.map(block => block.id), ['second-block', 'styled-note-block-3']);
  assert.deepEqual(note.blocks[1], { type: 'teacherNoteBlock', id: 'styled-note-block-3', title: 'New', titleColor: '#E0812D', icon: 'key', text: 'Three' });

  assert.throws(() => update({ blocks: [{ ...second, tip: { text: ' ' } }] }), /недопустимые изменения/);
  assert.throws(() => update({ blocks: [{ ...second, icon: 'bell' }] }), /недопустимые изменения/);
  assert.throws(() => update({ addedBlocks: [{ ...added, id: 'fourth', title: '' }] }), /недопустимые изменения/);
  assert.throws(() => update({ addedBlocks: [{ ...added, id: 'second-block' }] }), /повторяет id/);
  assert.throws(() => update({ addedBlocks: {} }), /массивом/);
  database.close();
});

test('task prompt fields and optional support can be updated in a review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'prompt-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Prompts', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'taskPrompt', id: 'prompt-1', variant: 'followUp', title: 'Old', text: 'Original',
    }] }],
  }, database);

  const withSupport = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'prompt-1',
    changes: {
      title: ' Follow-up questions: ',
      text: ' **Why?** ',
      support: { title: ' Possible language: ', text: ' I think… ' },
    },
  }, database);
  const updated = withSupport.content.stages[0].content[0];
  assert.deepEqual(updated, {
    type: 'taskPrompt',
    id: 'prompt-1',
    variant: 'followUp',
    title: 'Follow-up questions:',
    text: '**Why?**',
    support: { title: 'Possible language:', text: 'I think…' },
  });

  const withoutSupport = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'prompt-1',
    changes: { title: 'Next', text: 'Question', support: null },
  }, database);
  assert.equal(withoutSupport.content.stages[0].content[0].support, undefined);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'prompt-1',
    changes: { title: '', text: 'Question', support: null },
  }, database), /не могут быть пустыми/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'prompt-1',
    changes: { title: 'Title', text: 'Question', support: { title: 'Support', text: '' } },
  }, database), /дополнительной секции/);
  database.close();
});

test('markdown card title and text can be updated without changing presentation fields', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'answers-owner');
  const outsider = admin(database, 'answers-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Answers', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'markdownCard', id: 'lead-in-answers', title: 'Suggested answers', text: '1. Original',
      icon: 'check', accentColor: '#1EAD58', studentVisibility: 'controlled',
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: { title: ' Updated answers ', text: '  1. **Updated**\n2. Personal answer.  ' },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'markdownCard',
    id: 'lead-in-answers',
    title: 'Updated answers',
    text: '1. **Updated**\n2. Personal answer.',
    icon: 'check',
    accentColor: '#1EAD58',
    studentVisibility: 'controlled',
  });
  const restyled = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: {
      title: 'Updated answers',
      text: 'Text',
      icon: 'trophy',
      accentColor: '#6545f5',
      studentVisibility: 'always',
    },
  }, database).content.stages[0].content[0];
  assert.deepEqual([restyled.icon, restyled.accentColor, restyled.studentVisibility], ['trophy', '#6545F5', 'always']);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: { title: 'Title', text: 'Text', icon: 'rocket' },
  }, database), /не могут быть пустыми или некорректными/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: { title: '', text: 'Text' },
  }, database), /не могут быть пустыми/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'missing',
    changes: { title: 'Title', text: 'Text' },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: { title: 'Title', text: 'Text' },
  }, database), /Черновик урока не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'lead-in-answers',
    changes: { title: 'Title', text: 'Too late' },
  }, database), /только черновик на проверке/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicates', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'markdownCard', id: 'same-answers', title: 'One', text: 'One' }] },
      { content: [{ type: 'markdownCard', id: 'same-answers', title: 'Two', text: 'Two' }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'same-answers',
    changes: { title: 'Title', text: 'Text' },
  }, database), /несколько/);
  database.close();
});

test('sectioned markdown cards can edit, add, remove, and reorder sections without changing presentation', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'sectioned-card-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Rules', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'markdownCard', id: 'quick-rule', title: 'Quick Rule', layout: 'columns',
      sections: [
        { id: 'first-rule', title: 'FIRST', text: '- First rule' },
        { id: 'second-rule', title: 'SECOND', text: '- Second rule' },
      ],
      icon: 'bulb', accentColor: '#6545F5', studentVisibility: 'always',
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'quick-rule',
    changes: {
      title: ' Updated Rule ',
      sections: [
      { id: 'second-rule', title: ' SECOND UPDATED ', text: ' - Updated second ' },
      { id: 'section-3', title: 'THIRD', text: '- Third rule' },
    ],
    },
  }, database).content.stages[0].content[0];
  assert.deepEqual(updated, {
    type: 'markdownCard', id: 'quick-rule', title: 'Updated Rule', layout: 'columns',
    sections: [
      { id: 'second-rule', title: 'SECOND UPDATED', text: '- Updated second' },
      { id: 'section-3', title: 'THIRD', text: '- Third rule' },
    ],
    icon: 'bulb', accentColor: '#6545F5', studentVisibility: 'always',
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'quick-rule',
    changes: { title: 'Rule', text: 'Wrong format' },
  }, database), /Формат содержимого/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'markdownCard', componentId: 'quick-rule',
    changes: {
      title: 'Rule',
      sections: [
      { id: 'same', title: 'One', text: 'One' }, { id: 'same', title: 'Two', text: 'Two' },
    ],
    },
  }, database), /не могут быть пустыми или некорректными/);
  database.close();
});

test('fill in the blanks items can be edited, added, removed, and reordered in review', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'fill-owner');
  const outsider = admin(database, 'fill-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Fill', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'fillInBlanks',
      id: 'target-fill',
      title: 'Task 3',
      instruction: 'Complete the sentences.',
      items: [{ id: 'first-item', before: 'First', answer: 'one', after: '.' }],
    }] }],
  }, database);
  const items = [
    { id: 'second-item', before: 'Second', answer: 'two', after: '.' },
    { id: 'first-item', before: 'Updated first', answer: 'one', after: '!' },
  ];
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'fillInBlanks', componentId: 'target-fill',
    changes: { items },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'fillInBlanks',
    id: 'target-fill',
    title: 'Task 3',
    instruction: 'Complete the sentences.',
    items,
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'fillInBlanks', componentId: 'target-fill',
    changes: { items: [] },
  }, database), /between 1 and 12/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'fillInBlanks', componentId: 'target-fill',
    changes: { items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'fillInBlanks', componentId: 'missing',
    changes: { items },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'fillInBlanks', componentId: 'target-fill',
    changes: { items },
  }, database), /только черновик на проверке/);
  database.close();
});

test('gap fill copy, answers, and examples can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'gap-owner');
  const outsider = admin(database, 'gap-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Gaps', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'gapFill',
      id: 'complete-the-gaps',
      title: '**Task 2.**',
      instruction: 'Type the forms.',
      text: 'I [[first-gap]] games.',
      gaps: [{ id: 'first-gap', example: 'play', answer: 'used to play' }],
      accentColor: '#6545F5',
    }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'gapFill', componentId: 'complete-the-gaps',
    changes: {
      title: '**Task 2. Updated.**',
      instruction: 'Type again.',
      text: 'I [[first-gap]] games, and Max [[second-gap]] late.',
      gaps: [
      { id: 'first-gap', example: 'play', answer: 'used to play' },
      { id: 'second-gap', answer: 'used to stay' },
    ],
    },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'gapFill',
    id: 'complete-the-gaps',
    title: '**Task 2. Updated.**',
    instruction: 'Type again.',
    text: 'I [[first-gap]] games, and Max [[second-gap]] late.',
    gaps: [
      { id: 'first-gap', answer: 'used to play', example: 'play' },
      { id: 'second-gap', answer: 'used to stay' },
    ],
    accentColor: '#6545F5',
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'gapFill', componentId: 'complete-the-gaps',
    changes: { title: '**Task 2.**', instruction: 'Type.', text: 'No gap.', gaps: [] },
  }, database), /between 1 and 12/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'gapFill', componentId: 'complete-the-gaps',
    changes: {
      title: '**Task 2.**',
      instruction: 'Type.',
      text: 'I [[first-gap]].',
      gaps: [{ id: 'first-gap', answer: 'one' }],
    },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'gapFill', componentId: 'missing',
    changes: {
      title: '**Task 2.**',
      instruction: 'Type.',
      text: 'I [[first-gap]].',
      gaps: [{ id: 'first-gap', answer: 'one' }],
    },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'gapFill', componentId: 'complete-the-gaps',
    changes: {
      title: '**Task 2.**',
      instruction: 'Type.',
      text: 'I [[first-gap]].',
      gaps: [{ id: 'first-gap', answer: 'one' }],
    },
  }, database), /только черновик на проверке/);
  database.close();
});

test('drag words in text copy, bank, and gaps can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'drag-owner');
  const outsider = admin(database, 'drag-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Drag', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'dragWordsInText',
      id: 'complete-the-rule',
      title: 'Complete the Rule',
      instruction: 'Drag the words.',
      words: ['past', 'future'],
      text: 'It was true in the [[past]].',
    }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'dragWordsInText', componentId: 'complete-the-rule',
    changes: {
      title: ' Updated title ',
      instruction: '  Place them. ',
      words: ['past', 'now', 'future'],
      text: 'It was true in the [[past]], not [[now]].',
    },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'dragWordsInText',
    id: 'complete-the-rule',
    title: 'Updated title',
    instruction: 'Place them.',
    words: ['past', 'now', 'future'],
    text: 'It was true in the [[past]], not [[now]].',
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'dragWordsInText', componentId: 'complete-the-rule',
    changes: { title: 'Title', instruction: 'Instruction', words: ['only'], text: 'A [[only]].' },
  }, database), /between 2 and 12 words/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'dragWordsInText', componentId: 'complete-the-rule',
    changes: { title: 'Title', instruction: 'Instruction', words: ['past', 'future'], text: 'A [[past]].' },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'dragWordsInText', componentId: 'missing',
    changes: { title: 'Title', instruction: 'Instruction', words: ['past', 'future'], text: 'A [[past]].' },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'dragWordsInText', componentId: 'complete-the-rule',
    changes: { title: 'Title', instruction: 'Instruction', words: ['past', 'future'], text: 'A [[past]].' },
  }, database), /только черновик на проверке/);
  database.close();
});

// Saves a block's form the way the server does, with the overrides a case needs.
function draftForm(database, { id, ownerAdminId, type, componentId, changes }) {
  return ({ ownerAdminId: owner = ownerAdminId, componentId: target = componentId, ...overrides } = {}) => updateDraftComponent({
    id, ownerAdminId: owner, type, componentId: target, changes: { ...changes, ...overrides },
  }, database);
}

test('category sort groups and cards can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'sort-owner');
  const outsider = admin(database, 'sort-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Sort', template: 'template-1' }, database);
  const exercise = {
    type: 'categorySort', id: 'food-sort', title: 'Sort the food.', instruction: 'Put each card into its basket.',
    categories: [{ id: 'fruit', title: 'Fruit' }, { id: 'drinks', title: 'Drinks' }],
    items: [
      { id: 'apple', text: 'apple', categoryId: 'fruit' }, { id: 'pear', text: 'pear', categoryId: 'fruit' },
      { id: 'tea', text: 'tea', categoryId: 'drinks' }, { id: 'milk', text: 'milk', categoryId: 'drinks' },
    ],
  };
  const ready = completeLessonDraft(pending.id, owner.id, { stages: [{ content: [exercise] }] }, database);
  const changes = {
    title: ' Food ', instruction: exercise.instruction,
    categories: [...exercise.categories, { id: 'group-1', title: 'Sweets' }],
    items: [...exercise.items.slice(1), { id: 'card-1', text: ' ice   cream ', categoryId: 'group-1' }],
  };
  const update = draftForm(database, { id: ready.id, ownerAdminId: owner.id, type: 'categorySort', componentId: 'food-sort', changes });
  assert.deepEqual(update({}).content.stages[0].content[0], {
    ...exercise, ...changes, title: 'Food', items: [...exercise.items.slice(1), { id: 'card-1', text: 'ice cream', categoryId: 'group-1' }],
  });
  assert.throws(() => update({ items: changes.items.slice(1) }), error => error.statusCode === 400 && /Нужно от 4 до 16 карточек/.test(error.message));
  assert.throws(() => update({ items: changes.items.map(item => (item.id === 'pear' ? { ...item, categoryId: 'drinks' } : item)) }), /В группе «Fruit» нет карточек/);
  assert.throws(() => update({ ownerAdminId: outsider.id }), error => error.statusCode === 404 && /Черновик урока не найден/.test(error.message));
  assert.throws(() => update({ componentId: 'missing' }), error => error.statusCode === 404);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => update({}), error => error.statusCode === 409);
  database.close();
});

test('line order lines, speakers and order can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'order-owner');
  const outsider = admin(database, 'order-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Order', template: 'template-1' }, database);
  const dialogue = {
    type: 'lineOrder', id: 'cafe-order', title: 'Put the dialogue in order.', instruction: 'Drag a line, then press Check.', look: 'dialogue',
    speakers: [{ id: 'speaker-1', name: 'Waiter' }, { id: 'speaker-2', name: 'Customer' }],
    lines: [
      { id: 'line-1', text: 'Are you ready to order?', speakerId: 'speaker-1' },
      { id: 'line-2', text: 'Yes, the soup, please.', speakerId: 'speaker-2' },
      { id: 'line-3', text: 'It will be ready soon.', speakerId: 'speaker-1' },
    ],
  };
  const story = { type: 'lineOrder', id: 'trip-order', title: 'Put the story in order.', instruction: dialogue.instruction, look: 'story',
    lines: ['Tom woke up late.', 'He missed the bus.', 'He was late for school.'].map((text, i) => ({ id: `line-${i + 1}`, text })) };
  const ready = completeLessonDraft(pending.id, owner.id, { stages: [{ content: [dialogue, story] }] }, database);
  const changes = {
    title: ' Café ', instruction: dialogue.instruction, speakers: [dialogue.speakers[0], { id: 'speaker-2', name: 'Guest' }],
    lines: [dialogue.lines[1], dialogue.lines[0], { id: 'line-4', text: ' Thank   you! ', speakerId: 'speaker-2' }],
  };
  const update = draftForm(database, { id: ready.id, ownerAdminId: owner.id, type: 'lineOrder', componentId: 'cafe-order', changes });
  assert.deepEqual(update({}).content.stages[0].content[0], {
    ...dialogue, ...changes, title: 'Café', lines: [...changes.lines.slice(0, 2), { id: 'line-4', text: 'Thank you!', speakerId: 'speaker-2' }],
  });
  assert.throws(() => update({ lines: changes.lines.slice(1) }), error => error.statusCode === 400 && /Нужно от 3 до 8 строк/.test(error.message));
  assert.throws(() => update({ lines: changes.lines.map(line => ({ ...line, speakerId: 'speaker-1' })) }), /У собеседника «Guest» нет реплик/);
  const storyLines = [story.lines[2], ...story.lines.slice(0, 2)];
  const toldUpdate = draftForm(database, { id: ready.id, ownerAdminId: owner.id, type: 'lineOrder', componentId: 'trip-order',
    changes: { title: story.title, instruction: story.instruction, lines: storyLines } });
  assert.deepEqual(toldUpdate({}).content.stages[0].content[1], { ...story, lines: storyLines });
  assert.throws(() => toldUpdate({ speakers: dialogue.speakers }), error => error.statusCode === 400 && /Неподдерживаемые поля/.test(error.message));
  assert.throws(() => update({ ownerAdminId: outsider.id }), error => error.statusCode === 404 && /Черновик урока не найден/.test(error.message));
  assert.throws(() => update({ componentId: 'missing' }), error => error.statusCode === 404);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => update({}), error => error.statusCode === 409);
  database.close();
});

test('task cards and their Student Help can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'cards-owner');
  const outsider = admin(database, 'cards-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Cards', template: 'template-1' }, database);
  const help = { vocabulary: ['puddle'], phrases: ['I ran'], sentenceStarters: ['First, …'] };
  const cards = { type: 'taskCards', id: 'story-cards', instruction: 'Choose a card.',
    items: ['Who is she?', 'Where is she?', 'Tell the story.'].map((task, i) => ({ id: `card-${i + 1}`, task })), help };
  const ready = completeLessonDraft(pending.id, owner.id, { stages: [{ content: [cards] }] }, database);
  const changes = { instruction: ' Pick a card. ', items: [...cards.items.slice(1), { id: 'card-1', task: 'Ask a question.' }, { id: 'card-4', task: 'Say why.' }],
    help: { ...help, phrases: ['I ran', 'I fell'] } };
  const form = draftForm(database, { id: ready.id, ownerAdminId: owner.id, type: 'taskCards', componentId: 'story-cards', changes });
  const update = overrides => form(overrides).content.stages[0].content[0];
  const saved = { ...cards, ...changes, instruction: 'Pick a card.' };
  assert.deepEqual(update({}), saved);
  assert.throws(() => update({ items: cards.items.slice(1) }), error => error.statusCode === 400 && /от 3 до 12/.test(error.message));
  assert.throws(() => update({ help: { ...help, phrases: [''] } }), error => error.statusCode === 400 && /колонка 2, строка 1/.test(error.message));
  const { help: _help, ...alone } = saved;
  assert.deepEqual(update({ help: undefined }), alone, 'saved without help, the block loses it');
  assert.deepEqual(update({}), saved, 'and can get it back');
  assert.throws(() => update({ ownerAdminId: outsider.id }), error => error.statusCode === 404);
  assert.throws(() => update({ componentId: 'missing' }), error => error.statusCode === 404);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => update({}), error => error.statusCode === 409);
  database.close();
});

test('the common draft form changes only the listed fields of one known block', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'form-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Form', template: 'template-1' }, database);
  const cards = { type: 'taskCards', id: 'story-cards', instruction: 'Choose a card.',
    items: ['Who?', 'Where?', 'Why?'].map((task, i) => ({ id: `card-${i + 1}`, task })) };
  const twin = { ...cards, id: 'twin-cards' };
  const video = { type: 'videoPlayer', id: 'clip' };
  const ready = completeLessonDraft(pending.id, owner.id, { stages: [{ content: [cards, twin, twin, video] }] }, database);
  const changes = { instruction: 'Pick a card.', items: cards.items };
  const form = (type, componentId) => draftForm(database, { id: ready.id, ownerAdminId: owner.id, type, componentId, changes });
  const saved = form('taskCards', 'story-cards')({ id: 'renamed', type: 'lineOrder', injected: true });
  assert.deepEqual(saved.content.stages[0].content[0], { ...cards, instruction: 'Pick a card.' }, 'id, type and unknown fields are ignored');
  const before = findLessonDraft(ready.id, owner.id, database).content;
  assert.throws(() => form('taskCards', 'story-cards')({ items: [] }), error => error.statusCode === 400);
  assert.throws(() => form('taskCards', 'twin-cards')(), error => error.statusCode === 409 && /одинаковым id/.test(error.message));
  for (const type of ['videoPlayer', 'constructor', 'unknown']) {
    assert.throws(() => form(type, 'clip')(), error => error.statusCode === 404, `${type} has no common form`);
  }
  assert.deepEqual(findLessonDraft(ready.id, owner.id, database).content, before, 'a refused form changes nothing');
  database.close();
});

test('an exercise and its key card are saved together, and the items of a fixed list stay in place', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'key-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Key', template: 'template-2' }, database);
  const task = { type: 'sentenceCorrection', id: 'fix', title: 'Fix it.', instruction: 'Rewrite.', accentColor: '#6545F5',
    items: [{ id: 'one', text: 'He go.', answers: ['He goes.'] }, { id: 'two', text: 'She go.', answers: ['She goes.'] }] };
  const key = createSentenceCorrectionAnswerKey(task);
  const alone = { ...task, id: 'no-key' };
  const ready = completeLessonDraft(pending.id, owner.id, { stages: [{ content: [task, key, alone] }] }, database);
  const changes = { title: task.title, instruction: task.instruction, items: structuredClone(task.items) };
  changes.items[0].answers = ['He is going.'];
  const form = componentId => draftForm(database, { id: ready.id, ownerAdminId: owner.id, type: 'sentenceCorrection', componentId, changes });
  const [saved, savedKey] = form('fix')().content.stages[0].content;
  assert.deepEqual(saved, { ...task, ...changes });
  assert.deepEqual(savedKey, createSentenceCorrectionAnswerKey(saved));
  assert.match(savedKey.sections[0].text, /He is going\./);

  const before = findLessonDraft(ready.id, owner.id, database).content;
  for (const items of [[...changes.items].reverse(), changes.items.slice(1), [...changes.items, { ...changes.items[0], id: 'three' }]]) {
    assert.throws(() => form('fix')({ items }), error => error.statusCode === 400 && /переставлять/.test(error.message));
  }
  assert.throws(() => form('no-key')(), error => error.statusCode === 409 && /ключ ответов/.test(error.message));
  assert.deepEqual(findLessonDraft(ready.id, owner.id, database).content, before, 'a refused form changes neither the exercise nor its key');
  database.close();
});

test('personalized questions content and order can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'questions-owner');
  const outsider = admin(database, 'questions-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Questions', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'personalizedQuestions',
      id: 'target-questions',
      title: 'Task 4',
      instruction: 'Speak.',
      items: [{ id: 'first-question', question: 'First?', followUp: 'Why?' }],
    }] }],
  }, database);
  const items = [
    { id: 'second-question', question: 'Do you **play games**?', followUp: 'Which ones?' },
    { id: 'first-question', question: 'Updated first?', followUp: 'With whom?' },
  ];
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'personalizedQuestions', componentId: 'target-questions',
    changes: { title: ' Updated questions ', instruction: ' Answer out loud. ', items },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'personalizedQuestions',
    id: 'target-questions',
    title: 'Updated questions',
    instruction: 'Answer out loud.',
    items,
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'personalizedQuestions', componentId: 'target-questions',
    changes: { title: 'Questions', instruction: 'Speak.', items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'personalizedQuestions', componentId: 'missing-questions',
    changes: { title: 'Questions', instruction: 'Speak.', items },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'personalizedQuestions', componentId: 'target-questions',
    changes: { title: 'Questions', instruction: 'Speak.', items },
  }, database), /только черновик на проверке/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate questions', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'personalizedQuestions', id: 'same-questions', title: 'One', instruction: 'Speak.', items }] },
      { content: [{ type: 'personalizedQuestions', id: 'same-questions', title: 'Two', instruction: 'Speak.', items }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'personalizedQuestions', componentId: 'same-questions',
    changes: { title: 'Questions', instruction: 'Speak.', items },
  }, database), /несколько/);
  database.close();
});

test('multiple choice content and order can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'choice-owner');
  const outsider = admin(database, 'choice-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Choice', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'multipleChoice',
      id: 'target-choice',
      title: 'Task 1',
      instruction: 'Choose.',
      items: [{ id: 'first-question', question: 'First?', options: ['One', 'Two'], answer: 'One' }],
    }] }],
  }, database);
  const items = [
    { id: 'second-question', question: 'Second?', options: ['Yes', 'No', 'Maybe'], answer: 'No', explanation: 'Because the text says no.' },
    { id: 'first-question', question: 'Updated first?', options: ['One', 'Two'], answer: 'Two', explanation: '   ' },
  ];
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'multipleChoice', componentId: 'target-choice',
    changes: { title: ' Updated quiz ', instruction: ' Choose the best answer. ', items },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'multipleChoice',
    id: 'target-choice',
    title: 'Updated quiz',
    instruction: 'Choose the best answer.',
    items: [{
      id: 'second-question',
      question: 'Second?',
      options: ['Yes', 'No', 'Maybe'],
      answer: 'No',
      explanation: 'Because the text says no.',
    }, {
      id: 'first-question',
      question: 'Updated first?',
      options: ['One', 'Two'],
      answer: 'Two',
    }],
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'multipleChoice', componentId: 'target-choice',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'multipleChoice', componentId: 'missing-choice',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'multipleChoice', componentId: 'target-choice',
    changes: { title: 'Quiz', instruction: 'Choose.', items: [] },
  }, database), /between 1 and 12/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'multipleChoice', componentId: 'target-choice',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /только черновик на проверке/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate choice', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'multipleChoice', id: 'same-choice', title: 'One', instruction: 'Choose.', items: [items[1]] }] },
      { content: [{ type: 'multipleChoice', id: 'same-choice', title: 'Two', instruction: 'Choose.', items: [items[1]] }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'multipleChoice', componentId: 'same-choice',
    changes: { title: 'Quiz', instruction: 'Choose.', items: [items[1]] },
  }, database), /несколько/);
  database.close();
});

test('checkbox choice content and order can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'checkbox-owner');
  const outsider = admin(database, 'checkbox-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Checkbox', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'checkboxChoice',
      id: 'target-checkbox',
      title: 'Task 1',
      instruction: 'Choose.',
      items: [{ id: 'first-question', question: 'First?', options: ['One', 'Two'], answers: ['One'] }],
    }] }],
  }, database);
  const items = [
    { id: 'second-question', question: 'Second?', options: ['Yes', 'No', 'Maybe'], answers: ['Maybe', 'Yes'] },
    { id: 'first-question', question: 'Updated first?', options: ['One', 'Two'], answers: ['Two'] },
  ];
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'target-checkbox',
    changes: { title: ' Updated quiz ', instruction: ' Choose the correct options. ', items },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'checkboxChoice',
    id: 'target-checkbox',
    title: 'Updated quiz',
    instruction: 'Choose the correct options.',
    items: [{
      id: 'second-question',
      question: 'Second?',
      options: ['Yes', 'No', 'Maybe'],
      answers: ['Yes', 'Maybe'],
    }, {
      id: 'first-question',
      question: 'Updated first?',
      options: ['One', 'Two'],
      answers: ['Two'],
    }],
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'checkboxChoice', componentId: 'target-checkbox',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'missing-checkbox',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'target-checkbox',
    changes: { title: 'Quiz', instruction: 'Choose.', items: [] },
  }, database), /between 1 and 12/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'target-checkbox',
    changes: {
      title: 'Quiz',
      instruction: 'Choose.',
      items: [{ id: 'second-question', question: 'Second?', options: ['Yes', 'No'], answers: [] }],
    },
  }, database), /at least one answer/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'target-checkbox',
    changes: { title: 'Quiz', instruction: 'Choose.', items },
  }, database), /только черновик на проверке/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate checkbox', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'checkboxChoice', id: 'same-checkbox', title: 'One', instruction: 'Choose.', items: [items[1]] }] },
      { content: [{ type: 'checkboxChoice', id: 'same-checkbox', title: 'Two', instruction: 'Choose.', items: [items[1]] }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'checkboxChoice', componentId: 'same-checkbox',
    changes: { title: 'Quiz', instruction: 'Choose.', items: [items[1]] },
  }, database), /несколько/);
  database.close();
});

test('Describe and Guess copy, words, and rules can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'describe-owner');
  const outsider = admin(database, 'describe-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Describe', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'describeAndGuess', id: 'target-describe', title: 'Extra Task', instruction: 'Describe it.',
      items: [{ id: 'word-one', text: 'level up' }],
      howToPlay: { title: 'How to Play', steps: ['Pick a word.'], tip: 'Use examples.' },
    }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'describeAndGuess', componentId: 'target-describe',
    changes: {
      title: ' Updated game ',
      instruction: ' Take turns. ',
      items: [{ id: 'word-two', text: ' get stuck ' }, { id: 'word-one', text: ' level up ' }],
      howToPlay: { title: ' Rules ', steps: [' Explain it. ', ' Guess it. '], tip: ' Use actions. ' },
    },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'describeAndGuess', id: 'target-describe', title: 'Updated game', instruction: 'Take turns.',
    items: [{ id: 'word-two', text: 'get stuck' }, { id: 'word-one', text: 'level up' }],
    howToPlay: { title: 'Rules', steps: ['Explain it.', 'Guess it.'], tip: 'Use actions.' },
  });
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'describeAndGuess', componentId: 'target-describe',
    changes: {
      title: 'Game',
      instruction: 'Play.',
      items: [{ id: 'word-one', text: 'word' }],
      howToPlay: { title: 'Rules', steps: ['Play.'], tip: 'Try.' },
    },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'describeAndGuess', componentId: 'target-describe',
    changes: {
      title: 'Game',
      instruction: 'Play.',
      items: [{ id: 'word-one', text: 'word' }],
      howToPlay: { title: 'Rules', steps: ['Play.'], tip: 'Try.' },
    },
  }, database), /только черновик на проверке/);
  database.close();
});

test('How to Play title, steps, and tip can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'how-to-play-owner');
  const outsider = admin(database, 'how-to-play-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Guided speaking', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'howToPlay', id: 'guided-speaking-how-to-play', title: 'How to Play',
      steps: ['Read your role.', 'Talk to your partner.'],
      tip: 'Keep your card secret.',
    }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'guided-speaking-how-to-play',
    changes: {
      title: ' Rules ',
      steps: [' Explain it. ', ' Guess it. ', ' Decide together. '],
      tip: ' Use examples. ',
    },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'howToPlay', id: 'guided-speaking-how-to-play', title: 'Rules',
    steps: ['Explain it.', 'Guess it.', 'Decide together.'],
    tip: 'Use examples.',
  });
  const withoutTip = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'guided-speaking-how-to-play',
    changes: { title: 'Rules', steps: ['Explain it.'], tip: undefined },
  }, database);
  assert.equal(withoutTip.content.stages[0].content[0].tip, undefined);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'howToPlay', componentId: 'guided-speaking-how-to-play',
    changes: { title: 'Rules', steps: ['Play.'], tip: undefined },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'missing-guide',
    changes: { title: 'Rules', steps: ['Play.'], tip: undefined },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'guided-speaking-how-to-play',
    changes: { title: 'Rules', steps: [], tip: undefined },
  }, database), /between 1 and 8/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'guided-speaking-how-to-play',
    changes: { title: 'Late', steps: ['Play.'], tip: undefined },
  }, database), /только черновик на проверке/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate how to play', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'howToPlay', id: 'same-guide', title: 'One', steps: ['One'] }] },
      { content: [{ type: 'howToPlay', id: 'same-guide', title: 'Two', steps: ['Two'] }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'howToPlay', componentId: 'same-guide',
    changes: { title: 'Rules', steps: ['Play.'], tip: undefined },
  }, database), /несколько/);
  database.close();
});

test('guided role cards update copy but preserve the fixed schema', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'role-cards-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Roles', template: 'template-1' }, database);
  const roles = {
    student: {
      title: 'Student',
      sections: { want: '- Swim', avoid: '- Shop', secret: '- £15', mission: '- Ask', goal: '- Decide' },
    },
    teacher: {
      title: 'Teacher',
      sections: { want: '- Cycle', avoid: '- Shop', secret: '- Home at 5', mission: '- Suggest', goal: '- Decide' },
    },
  };
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{ type: 'guidedRoleCards', id: 'guided-speaking-role-cards', roles }] }],
  }, database);
  const changed = JSON.parse(JSON.stringify(roles));
  changed.student.title = ' Learner ';
  changed.student.sections.want = ' - Have a picnic ';
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'guidedRoleCards', componentId: 'guided-speaking-role-cards',
    changes: { roles: changed },
  }, database);
  assert.equal(updated.content.stages[0].content[0].roles.student.title, 'Learner');
  assert.equal(updated.content.stages[0].content[0].roles.student.sections.want, '- Have a picnic');

  const damaged = JSON.parse(JSON.stringify(changed));
  delete damaged.teacher.sections.goal;
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'guidedRoleCards', componentId: 'guided-speaking-role-cards',
    changes: { roles: damaged },
  }, database), /fixed section set/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'guidedRoleCards', componentId: 'missing-role-cards',
    changes: { roles: changed },
  }, database), /не найден/);
  database.close();
});

test('speaking support updates editable copy but preserves its identity and fixed sections', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'speaking-support-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Support', template: 'template-1' }, database);
  const sections = {
    reacting: { title: 'Reacting', text: '- Really?' },
    followUpQuestions: { title: 'Follow-up questions', text: '- Why?' },
    clarification: { title: 'Clarification', text: '- What do you mean?' },
    suggestions: { title: 'Suggestions', text: '- How about...?' },
    agreeingDisagreeing: { title: 'Agreeing / Disagreeing', text: '- I agree.' },
    decision: { title: 'Decision', text: '- Let’s choose...' },
  };
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'speakingSupport', id: 'guided-speaking-support', title: 'Speaking Support', sections,
    }] }],
  }, database);
  const changed = JSON.parse(JSON.stringify(sections));
  changed.reacting.title = ' Quick reactions ';
  changed.reacting.text = ' - No way! ';
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'speakingSupport', componentId: 'guided-speaking-support',
    changes: { title: ' Language Support ', sections: changed },
  }, database);
  const saved = updated.content.stages[0].content[0];
  assert.equal(saved.type, 'speakingSupport');
  assert.equal(saved.id, 'guided-speaking-support');
  assert.equal(saved.title, 'Language Support');
  assert.deepEqual(saved.sections.reacting, { title: 'Quick reactions', text: '- No way!' });

  const damaged = JSON.parse(JSON.stringify(changed));
  delete damaged.decision;
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'speakingSupport', componentId: 'guided-speaking-support',
    changes: { title: 'Support', sections: damaged },
  }, database), /fixed section set/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'speakingSupport', componentId: 'missing-support',
    changes: { title: 'Support', sections: changed },
  }, database), /не найден/);

  const duplicatePending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Duplicate support', template: 'template-1',
  }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'speakingSupport', id: 'same-support', title: 'One', sections }] },
      { content: [{ type: 'speakingSupport', id: 'same-support', title: 'Two', sections }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'speakingSupport', componentId: 'same-support',
    changes: { title: 'Support', sections: changed },
  }, database), /несколько/);
  database.close();
});

test('3-2-1 updates editable copy but preserves identity and the fixed step set', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'three-two-one-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Wrap-up', template: 'template-1' }, database);
  const steps = {
    three: { prompt: 'Name three words.' },
    two: { prompt: 'Write two sentences.', text: '1. I used to...' },
    one: { label: 'Can-do question', prompt: 'Would you recommend it?' },
  };
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{ type: 'threeTwoOne', id: 'wrap-up-three-two-one', steps }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'threeTwoOne', componentId: 'wrap-up-three-two-one',
    changes: {
      steps: {
      three: { prompt: ' Name three phrases. ' },
      two: { prompt: ' Write two examples. ' },
      one: { prompt: ' Give one recommendation. ' },
    },
    },
  }, database);
  const saved = updated.content.stages[0].content[0];
  assert.equal(saved.type, 'threeTwoOne');
  assert.equal(saved.id, 'wrap-up-three-two-one');
  assert.deepEqual(saved.steps, {
    three: { prompt: 'Name three phrases.' },
    two: { prompt: 'Write two examples.' },
    one: { prompt: 'Give one recommendation.' },
  });
  assert.equal(saved.steps.one.label, undefined);
  assert.equal(saved.steps.two.text, undefined);

  const damaged = JSON.parse(JSON.stringify(steps));
  delete damaged.one;
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'threeTwoOne', componentId: 'wrap-up-three-two-one',
    changes: { steps: damaged },
  }, database), /fixed 3-2-1/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'threeTwoOne', componentId: 'missing-321',
    changes: { steps },
  }, database), /не найден/);
  database.close();
});

test('self-assessment updates the title but keeps the scale in the UI', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'self-assessment-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Wrap-up', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'selfAssessment',
      id: 'wrap-up-self-assessment',
      title: 'Self-assessment: How do you feel about today’s lesson?',
    }] }],
  }, database);
  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'selfAssessment', componentId: 'wrap-up-self-assessment',
    changes: { title: ' How did today’s grammar go? ' },
  }, database);
  const saved = updated.content.stages[0].content[0];
  assert.equal(saved.type, 'selfAssessment');
  assert.equal(saved.id, 'wrap-up-self-assessment');
  assert.equal(saved.title, 'How did today’s grammar go?');
  assert.equal(saved.options, undefined);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'selfAssessment', componentId: 'wrap-up-self-assessment',
    changes: { title: ' ' },
  }, database), /requires a title/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'selfAssessment', componentId: 'missing-scale',
    changes: { title: 'How do you feel?' },
  }, database), /не найден/);
  database.close();
});

test('embedded activity replaces its fields and clears the ones sent as null', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'embedded-activity-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Games', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'embeddedActivity',
      id: 'warm-up-game',
      title: 'Play the game',
      instruction: 'Play together.',
      src: 'https://wordwall.net/embed/old',
      aspectRatio: 1.5,
    }] }],
  }, database);
  const save = changes => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'embeddedActivity', componentId: 'warm-up-game',
    changes: { title: 'Play the game', instruction: null, src: null, aspectRatio: null, ...changes },
  }, database).content.stages[0].content[0];

  assert.deepEqual(save({ title: ' Quiz ', src: 'https://wordwall.net/embed/new', aspectRatio: 1.3157 }), {
    type: 'embeddedActivity', id: 'warm-up-game', title: 'Quiz', src: 'https://wordwall.net/embed/new', aspectRatio: 1.316,
  });
  assert.deepEqual(save({}), { type: 'embeddedActivity', id: 'warm-up-game', title: 'Play the game' });
  assert.throws(() => save({ src: 'http://wordwall.net/embed/new' }), error => error.statusCode === 400);
  assert.throws(() => save({ title: ' ' }), error => error.statusCode === 400);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'embeddedActivity', componentId: 'missing-game',
    changes: { title: 'Quiz' },
  }, database), error => error.statusCode === 404);
  database.close();
});

test('task prompt update rejects missing, duplicate, and immutable draft targets', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'prompt-invalid');
  const outsider = admin(database, 'prompt-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Prompts', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [
      { content: [{ type: 'taskPrompt', id: 'same-prompt', variant: 'followUp', title: 'One', text: 'One' }] },
      { content: [{ type: 'taskPrompt', id: 'same-prompt', variant: 'followUp', title: 'Two', text: 'Two' }] },
    ],
  }, database);
  const changes = { title: 'Title', text: 'Text', support: null };
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'missing',
    changes,
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'same-prompt',
    changes,
  }, database), /несколько/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'taskPrompt', componentId: 'same-prompt',
    changes,
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'taskPrompt', componentId: 'same-prompt',
    changes,
  }, database), /только черновик на проверке/);
  database.close();
});

test('text panel content and background can be updated in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'panel-owner');
  const outsider = admin(database, 'panel-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Panel', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'textPanel', id: 'panel-one', text: 'Original', backgroundColor: '#252A38',
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: ' **Updated** ', backgroundColor: ' #abcdef ' },
  }, database);
  assert.equal(updated.content.stages[0].content[0].text, '**Updated**');
  assert.equal(updated.content.stages[0].content[0].backgroundColor, '#ABCDEF');
  assert.equal(updated.content.stages[0].content[0].accentColor, undefined);
  assert.equal(updated.content.stages[0].content[0].showBorder, undefined);
  const styled = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: '**Styled**', backgroundColor: '#ffffff', accentColor: ' #20a85b ', showBorder: false },
  }, database);
  assert.equal(styled.content.stages[0].content[0].accentColor, '#20A85B');
  assert.equal(styled.content.stages[0].content[0].showBorder, false);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: '', backgroundColor: '#FFFFFF' },
  }, database), /не может быть пустым/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: 'Text', backgroundColor: '#fff' },
  }, database), /#RRGGBB/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: 'Text', backgroundColor: '#FFFFFF', accentColor: '#123' },
  }, database), /#RRGGBB/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: 'Text', backgroundColor: '#FFFFFF', showBorder: 'no' },
  }, database), /boolean/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: 'Text', backgroundColor: '#FFFFFF' },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'panel-one',
    changes: { text: 'Late', backgroundColor: '#FFFFFF' },
  }, database), /только черновик на проверке/);
  database.close();
});

test('illustrated text panel content and background update independently from plain panels', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'illustrated-panel-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Panels', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [
      { type: 'textPanel', id: 'plain-panel', text: 'Plain', backgroundColor: '#FFFFFF' },
      { type: 'illustratedTextPanel', id: 'illustrated-panel', text: 'Illustrated', backgroundColor: '#252A38' },
    ] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'illustratedTextPanel', componentId: 'illustrated-panel',
    changes: { text: 'Updated illustration', backgroundColor: '#abcdef' },
  }, database);
  assert.equal(updated.content.stages[0].content[0].text, 'Plain');
  assert.equal(updated.content.stages[0].content[1].text, 'Updated illustration');
  assert.equal(updated.content.stages[0].content[1].backgroundColor, '#ABCDEF');
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textPanel', componentId: 'illustrated-panel',
    changes: { text: 'Wrong type', backgroundColor: '#FFFFFF' },
  }, database), /не найден/);
  database.close();
});

test('scene panel label is saved, removed and allowed only in the scene and poster layouts', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'scene-label-owner');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Scene', template: 'template-4' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [
      { type: 'illustratedTextPanel', id: 'scene-panel', text: 'Scene', backgroundColor: '#252A38', layout: 'scene', label: 'Old' },
      { type: 'illustratedTextPanel', id: 'plain-panel', text: 'Plain', backgroundColor: '#252A38' },
      { type: 'illustratedTextPanel', id: 'poster-panel', text: 'Poster', backgroundColor: '#252A38', layout: 'poster' },
    ] }],
  }, database);
  const save = (panelId, label) => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'illustratedTextPanel', componentId: panelId,
    changes: { text: 'Text', backgroundColor: '#252A38', label },
  }, database).content.stages[0].content;

  assert.equal(save('scene-panel', ' The Situation ')[0].label, 'The Situation');
  assert.equal(save('scene-panel', undefined)[0].label, 'The Situation', 'a save without a label keeps it');
  assert.equal('label' in save('scene-panel', null)[0], false);
  assert.equal('label' in save('plain-panel', null)[1], false);
  assert.equal(save('poster-panel', 'Look and Guess')[2].label, 'Look and Guess');
  assert.throws(() => save('plain-panel', 'The Situation'), /только у панели с раскладкой/);
  assert.throws(() => save('scene-panel', 7), /строкой/);
  database.close();
});

test('text panel image URL changes only an existing requested side', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'panel-image');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Panel image', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'illustratedTextPanel',
      id: 'panel-one',
      text: 'Text',
      backgroundColor: '#252A38',
      leadingPicture: { imagePrompt: 'Avatar' },
    }] }],
  }, database);

  const added = updateDraftPicture({
    id: ready.id, type: 'illustratedTextPanel', ownerAdminId: owner.id, componentId: 'panel-one', side: 'leading', imageSrc: '/asset.png',
  }, database);
  assert.deepEqual(added.unusedImageSrcs, []);
  assert.equal(added.draft.content.stages[0].content[0].leadingPicture.imageSrc, '/asset.png');
  const removed = updateDraftPicture({
    id: ready.id, type: 'illustratedTextPanel', ownerAdminId: owner.id, componentId: 'panel-one', side: 'leading', imageSrc: null,
  }, database);
  assert.deepEqual(removed.unusedImageSrcs, ['/asset.png']);
  assert.equal(removed.draft.content.stages[0].content[0].leadingPicture.imageSrc, undefined);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'illustratedTextPanel', ownerAdminId: owner.id, componentId: 'panel-one', side: 'middle', imageSrc: '/bad.png',
  }, database), /нет места для изображения/);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'illustratedTextPanel', ownerAdminId: owner.id, componentId: 'panel-one', side: 'trailing', imageSrc: '/missing.png',
  }, database), /нет места для изображения/);
  database.close();
});

test('text reading fields and image slots can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'reading-owner');
  const outsider = admin(database, 'reading-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Reading', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'textReading',
      id: 'reading-text',
      title: 'Original title',
      subtitle: 'Original subtitle',
      headerImage: { imagePrompt: 'Header prompt' },
      text: 'Original text',
      textImage: { imagePrompt: 'Text prompt' },
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'reading-text',
    changes: { title: ' Updated title ', subtitle: ' Updated subtitle ', text: ' **Updated** text ' },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'textReading',
    id: 'reading-text',
    title: 'Updated title',
    subtitle: 'Updated subtitle',
    headerImage: { imagePrompt: 'Header prompt' },
    text: '**Updated** text',
    textImage: { imagePrompt: 'Text prompt' },
  });

  const withoutSubtitle = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'reading-text',
    changes: { title: 'Title', subtitle: '   ', text: 'Text' },
  }, database);
  assert.equal(withoutSubtitle.content.stages[0].content[0].subtitle, undefined);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'reading-text',
    changes: { title: '', text: 'Text' },
  }, database), /requires title/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'textReading', componentId: 'reading-text',
    changes: { title: 'Title', text: 'Text' },
  }, database), /Черновик урока не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'missing-reading',
    changes: { title: 'Title', text: 'Text' },
  }, database), /не найден/);

  const headerAdded = updateDraftPicture({
    id: ready.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-text', side: 'header', imageSrc: '/header.png',
  }, database);
  assert.deepEqual(headerAdded.unusedImageSrcs, []);
  assert.equal(headerAdded.draft.content.stages[0].content[0].headerImage.imageSrc, '/header.png');
  const textAdded = updateDraftPicture({
    id: ready.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-text', side: 'text', imageSrc: '/text.png',
  }, database);
  assert.equal(textAdded.draft.content.stages[0].content[0].textImage.imageSrc, '/text.png');
  const headerRemoved = updateDraftPicture({
    id: ready.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-text', side: 'header', imageSrc: null,
  }, database);
  assert.deepEqual(headerRemoved.unusedImageSrcs, ['/header.png']);
  assert.equal(headerRemoved.draft.content.stages[0].content[0].headerImage.imageSrc, undefined);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-text', side: 'middle', imageSrc: '/bad.png',
  }, database), /нет места для изображения/);
  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate reading', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'textReading', id: 'same-reading', title: 'One', text: 'One' }] },
      { content: [{ type: 'textReading', id: 'same-reading', title: 'Two', text: 'Two' }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'same-reading',
    changes: { title: 'Title', text: 'Text' },
  }, database), /несколько/);

  const missingSlotPending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Missing reading image', template: 'template-1' }, database);
  const missingSlot = completeLessonDraft(missingSlotPending.id, owner.id, {
    stages: [{ content: [{ type: 'textReading', id: 'reading-without-header', title: 'Title', text: 'Text' }] }],
  }, database);
  assert.throws(() => updateDraftPicture({
    id: missingSlot.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-without-header', side: 'header', imageSrc: '/bad.png',
  }, database), /нет места для изображения/);

  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'textReading', componentId: 'reading-text',
    changes: { title: 'Late', text: 'Text' },
  }, database), /только черновик на проверке/);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'textReading', ownerAdminId: owner.id, componentId: 'reading-text', side: 'text', imageSrc: '/late.png',
  }, database), /только черновик на проверке/);
  database.close();
});

test('audio player title and audio slot can be updated only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'audio-owner');
  const outsider = admin(database, 'audio-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Listening', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'audioPlayer',
      id: 'listening-audio',
      title: 'Listen to the audio',
      script: 'Alex: Hello.\nMia: Hi.',
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { title: '  Play the dialogue  ' },
  }, database);
  assert.deepEqual(updated.content.stages[0].content[0], {
    type: 'audioPlayer',
    id: 'listening-audio',
    title: 'Play the dialogue',
    script: 'Alex: Hello.\nMia: Hi.',
  });

  const transcriptUpdated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { title: '  Play the updated dialogue  ', script: '  Alex: Updated.\nMia: Saved.  ' },
  }, database);
  assert.deepEqual(transcriptUpdated.content.stages[0].content[0], {
    type: 'audioPlayer',
    id: 'listening-audio',
    title: 'Play the updated dialogue',
    script: 'Alex: Updated.\nMia: Saved.',
  });

  const added = updateDraftAudio({
    id: ready.id, ownerAdminId: owner.id, componentId: 'listening-audio', audioSrc: '/audio.mp3',
  }, database);
  assert.deepEqual(added.unusedAudioSrcs, []);
  assert.equal(added.draft.content.stages[0].content[0].audioSrc, '/audio.mp3');
  assert.equal(added.draft.content.stages[0].content[0].script, 'Alex: Updated.\nMia: Saved.');
  const removed = updateDraftAudio({
    id: ready.id, ownerAdminId: owner.id, componentId: 'listening-audio', audioSrc: null,
  }, database);
  assert.deepEqual(removed.unusedAudioSrcs, ['/audio.mp3']);
  assert.equal(removed.draft.content.stages[0].content[0].audioSrc, undefined);

  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { title: '' },
  }, database), /requires title/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { script: '  ' },
  }, database), /requires script/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { script: '**Markup**' },
  }, database), /HTML or Markdown in script/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { title: 'Title' },
  }, database), /Черновик урока не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'missing-audio',
    changes: { title: 'Title' },
  }, database), /не найден/);

  const duplicatePending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Duplicate audio', template: 'template-1' }, database);
  const duplicate = completeLessonDraft(duplicatePending.id, owner.id, {
    stages: [
      { content: [{ type: 'audioPlayer', id: 'same-audio', title: 'One', script: 'One' }] },
      { content: [{ type: 'audioPlayer', id: 'same-audio', title: 'Two', script: 'Two' }] },
    ],
  }, database);
  assert.throws(() => updateDraftComponent({
    id: duplicate.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'same-audio',
    changes: { title: 'Title' },
  }, database), /несколько/);

  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'audioPlayer', componentId: 'listening-audio',
    changes: { title: 'Late' },
  }, database), /только черновик на проверке/);
  assert.throws(() => updateDraftAudio({
    id: ready.id, ownerAdminId: owner.id, componentId: 'listening-audio', audioSrc: '/late.mp3',
  }, database), /только черновик на проверке/);
  database.close();
});

test('this or that image URL can be added and removed only from an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'image-owner');
  const outsider = admin(database, 'image-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Images', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'thisOrThat', id: 'choices', items: [{ id: 'pair-one', options: [
        { id: 'left', caption: 'Left', imagePrompt: 'Left prompt' },
        { id: 'right', caption: 'Right', imagePrompt: 'Right prompt' },
      ] }],
    }] }],
  }, database);
  const added = updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'pair-one', optionId: 'left', imageSrc: '/asset.png',
  }, database);
  assert.deepEqual(added.unusedImageSrcs, []);
  assert.equal(added.draft.content.stages[0].content[0].items[0].options[0].imageSrc, '/asset.png');
  const removed = updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'pair-one', optionId: 'left', imageSrc: null,
  }, database);
  assert.deepEqual(removed.unusedImageSrcs, ['/asset.png']);
  assert.equal(removed.draft.content.stages[0].content[0].items[0].options[0].imageSrc, undefined);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: outsider.id, componentId: 'choices', itemId: 'pair-one', optionId: 'left', imageSrc: '/other.png',
  }, database), /не найден/);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'pair-one', optionId: 'missing', imageSrc: '/missing.png',
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'pair-one', optionId: 'left', imageSrc: '/late.png',
  }, database), /только черновик на проверке/);
  database.close();
});

test('match words image URL can be added and removed only from an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'match-image-owner');
  const outsider = admin(database, 'match-image-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Match images', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'matchWords',
      id: 'match-words',
      items: [{ id: 'first-word', term: 'First', imagePrompt: 'First prompt' }],
    }] }],
  }, database);
  const added = updateDraftPicture({
    id: ready.id, ownerAdminId: owner.id, type: 'matchWords', componentId: 'match-words', itemId: 'first-word', imageSrc: '/asset.png',
  }, database);
  assert.deepEqual(added.unusedImageSrcs, []);
  assert.equal(added.draft.content.stages[0].content[0].items[0].imageSrc, '/asset.png');
  const removed = updateDraftPicture({
    id: ready.id, ownerAdminId: owner.id, type: 'matchWords', componentId: 'match-words', itemId: 'first-word', imageSrc: null,
  }, database);
  assert.deepEqual(removed.unusedImageSrcs, ['/asset.png']);
  assert.equal(removed.draft.content.stages[0].content[0].items[0].imageSrc, undefined);
  assert.throws(() => updateDraftPicture({
    id: ready.id, ownerAdminId: outsider.id, type: 'matchWords', componentId: 'match-words', itemId: 'first-word', imageSrc: '/other.png',
  }, database), /не найден/);
  assert.throws(() => updateDraftPicture({
    id: ready.id, ownerAdminId: owner.id, type: 'matchWords', componentId: 'match-words', itemId: 'missing', imageSrc: '/missing.png',
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftPicture({
    id: ready.id, ownerAdminId: owner.id, type: 'matchWords', componentId: 'match-words', itemId: 'first-word', imageSrc: '/late.png',
  }, database), /только черновик на проверке/);
  database.close();
});

test('pictures of word games are replaced per word, one file per prompt, only in an owned review draft', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'anagram-image-owner');
  const outsider = admin(database, 'anagram-image-outsider');
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Anagram images', template: 'template-1' }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'anagrams',
      id: 'room-words',
      items: [
        { id: 'word-1', word: 'sofa', imagePrompt: 'A sofa' },
        { id: 'word-2', word: 'lamp', imagePrompt: 'A lamp' },
        { id: 'word-3', word: 'clock' },
      ],
    }, {
      type: 'matchWords',
      id: 'match-words',
      items: [{ id: 'word-1', term: 'Sofa', imagePrompt: 'A sofa' }],
    }, {
      type: 'fastWords',
      id: 'fast-words',
      items: [{ id: 'word-1', word: 'sofa', imagePrompt: 'A sofa' }],
    }] }],
  }, database);
  const update = (fields, by = owner) => updateDraftPicture({
    id: ready.id, ownerAdminId: by.id, type: 'anagrams', componentId: 'room-words', itemId: 'word-1', ...fields,
  }, database);
  const pictures = draft => draft.content.stages[0].content.map(component => component.items[0].imageSrc);

  const added = update({ imageSrc: '/sofa-one.webp' });
  assert.deepEqual(added.unusedImageSrcs, []);
  assert.deepEqual(pictures(added.draft), ['/sofa-one.webp', '/sofa-one.webp', '/sofa-one.webp']);
  assert.equal(added.draft.content.stages[0].content[0].items[1].imageSrc, undefined);
  const replaced = update({ type: 'fastWords', componentId: 'fast-words', imageSrc: '/sofa-two.webp' });
  assert.deepEqual(replaced.unusedImageSrcs, ['/sofa-one.webp']);
  assert.deepEqual(pictures(replaced.draft), ['/sofa-two.webp', '/sofa-two.webp', '/sofa-two.webp']);
  const removed = update({ imageSrc: null });
  assert.deepEqual(removed.unusedImageSrcs, ['/sofa-two.webp']);
  assert.deepEqual(pictures(removed.draft), [undefined, undefined, undefined]);

  assert.throws(() => update({ imageSrc: '/other.webp' }, outsider), /Черновик урока не найден/);
  assert.throws(() => update({ itemId: 'missing', imageSrc: '/missing.webp' }), /не найден элемент блока «Анаграммы»/);
  assert.throws(() => update({ componentId: 'match-words', imageSrc: '/other-type.webp' }), /не найден блок «Анаграммы»/);
  assert.throws(() => update({ itemId: 'word-3', imageSrc: '/no-prompt.webp' }), /В блоке «Анаграммы» нет места для изображения/);
  assert.throws(() => update({ type: 'thisOrThat', imageSrc: '/wrong.webp' }), /не найден блок «This or That»/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => update({ imageSrc: '/late.webp' }), /только черновик на проверке/);
  database.close();
});

test('mini situation copy and slots update without clobbering the nested situation image', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'mini-situation-owner');
  const outsider = admin(database, 'mini-situation-outsider');
  const pending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Mini situation', template: 'template-1',
  }, database);
  const ready = completeLessonDraft(pending.id, owner.id, {
    stages: [{ content: [{
      type: 'miniSituation',
      id: 'grammar-focus-mini-situation',
      title: 'Task 3',
      instruction: 'Write sentences.',
      sentenceCount: 5,
      situation: {
        type: 'illustratedTextPanel',
        id: 'grammar-focus-mini-situation-prompt',
        text: 'Original situation',
        backgroundColor: '#F4F0FF',
        leadingPicture: { imagePrompt: 'Tent', imageSrc: '/tent.png' },
      },
    }] }],
  }, database);

  const updated = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'miniSituation', componentId: 'grammar-focus-mini-situation',
    changes: { title: ' Task 3. Updated ', instruction: ' Write 3 sentences. ', sentenceCount: 3 },
  }, database).content.stages[0].content[0];
  assert.equal(updated.title, 'Task 3. Updated');
  assert.equal(updated.instruction, 'Write 3 sentences.');
  assert.equal(updated.sentenceCount, 3);
  assert.equal(updated.situation.text, 'Original situation');
  assert.equal(updated.situation.leadingPicture.imageSrc, '/tent.png');

  const situation = updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'illustratedTextPanel', componentId: 'grammar-focus-mini-situation-prompt',
    changes: { text: 'Updated situation', backgroundColor: '#ece6ff' },
  }, database).content.stages[0].content[0].situation;
  assert.equal(situation.text, 'Updated situation');
  assert.equal(situation.backgroundColor, '#ECE6FF');
  assert.equal(situation.leadingPicture.imageSrc, '/tent.png');

  const image = updateDraftPicture({
    id: ready.id, type: 'illustratedTextPanel',
    ownerAdminId: owner.id,
    componentId: 'grammar-focus-mini-situation-prompt',
    side: 'leading',
    imageSrc: '/tent-2.png',
  }, database);
  assert.deepEqual(image.unusedImageSrcs, ['/tent.png']);
  assert.equal(
    image.draft.content.stages[0].content[0].situation.leadingPicture.imageSrc,
    '/tent-2.png',
  );

  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'miniSituation', componentId: 'grammar-focus-mini-situation',
    changes: { title: 'Too few', instruction: 'Write.', sentenceCount: 2 },
  }, database), /between 3 and 8/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: outsider.id, type: 'miniSituation', componentId: 'grammar-focus-mini-situation',
    changes: { title: 'Task', instruction: 'Write.', sentenceCount: 4 },
  }, database), /не найден/);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'miniSituation', componentId: 'missing',
    changes: { title: 'Task', instruction: 'Write.', sentenceCount: 4 },
  }, database), /не найден/);
  publishLessonDraft(ready.id, owner.id, database);
  assert.throws(() => updateDraftComponent({
    id: ready.id, ownerAdminId: owner.id, type: 'miniSituation', componentId: 'grammar-focus-mini-situation',
    changes: { title: 'Late', instruction: 'Write.', sentenceCount: 4 },
  }, database), /только черновик на проверке/);
  database.close();
});

test('lesson draft schema enforces status, owner, and topic constraints', () => {
  const database = openDatabase(':memory:');
  const owner = admin(database, 'constraints');
  const teacher = createUser({
    email: 'teacher-constraints@example.com',
    displayName: 'Teacher',
    passwordHash: 'unused',
  }, database);
  const now = new Date().toISOString();
  assert.throws(() => database.prepare(`
    INSERT INTO lesson_drafts (
      id, owner_admin_id, topic, template_id, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('bad-status', owner.id, 'Topic', 'template-1', 'unknown', now, now), /CHECK constraint/);
  assert.throws(() => database.prepare(`
    INSERT INTO lesson_drafts (
      id, owner_admin_id, topic, template_id, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'missing-owner', 'missing-user', 'Topic', 'template-1', 'generating', now, now,
  ), /FOREIGN KEY constraint/);
  assert.throws(() => createLessonDraft({
    ownerAdminId: teacher.id, topic: 'Topic', template: 'template-1',
  }, database), /должен принадлежать администратору/);
  assert.throws(() => createLessonDraft({
    ownerAdminId: 'missing-user', topic: 'Topic', template: 'template-1',
  }, database), /должен принадлежать администратору/);
  assert.throws(() => createLessonDraft({
    ownerAdminId: owner.id, topic: '', template: 'template-1',
  }, database), /CHECK constraint/);
  database.close();
});
