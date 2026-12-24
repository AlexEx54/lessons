'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { hashPassword } = require('../lib/password.js');
const { createUser } = require('../lib/user-store.js');
const { createExampleLesson } = require('../lib/lesson-generation-plan.js');
const { imageSlots } = require('../lib/lesson-image-slots.js');
const { findSystemTemplate } = require('../lib/lesson-templates/system-templates.js');

// A real 1×1 PNG: uploaded pictures are decoded and stored as WebP.
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC', 'base64');

const ROOT = path.join(__dirname, '..');

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode != null) throw new Error(`Server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch (_error) {
      // Server is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Server did not become ready.');
}

async function login(baseUrl, email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

test('lesson draft pages and APIs are admin-only and owner-isolated', async t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-drafts-'));
  const databasePath = path.join(temporaryDirectory, 'app.sqlite');
  const database = openDatabase(databasePath);
  const password = 'correct-password';
  const passwordHash = await hashPassword(password);
  const firstAdmin = createUser({
    email: 'admin-one@example.com', displayName: 'Admin One', passwordHash, role: 'admin',
  }, database);
  createUser({
    email: 'admin-two@example.com', displayName: 'Admin Two', passwordHash, role: 'admin',
  }, database);
  createUser({
    email: 'teacher@example.com', displayName: 'Teacher', passwordHash,
  }, database);
  database.close();

  const port = 21000 + Math.floor(Math.random() * 10000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = childProcess.spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      APP_DB_PATH: databasePath,
      HOST: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'test',
      DRAFT_ASSETS_DIR: path.join(temporaryDirectory, 'draft-assets'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  });
  await waitForServer(baseUrl, child);

  const guestPage = await fetch(`${baseUrl}/lesson-drafts`, { redirect: 'manual' });
  assert.equal(guestPage.status, 302);
  assert.equal(guestPage.headers.get('location'), '/login?next=%2Flesson-drafts');
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts`)).status, 401);

  const teacherCookie = await login(baseUrl, 'teacher@example.com', password);
  assert.equal((await fetch(`${baseUrl}/lesson-drafts`, {
    headers: { Cookie: teacherCookie },
  })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts`, {
    headers: { Cookie: teacherCookie },
  })).status, 403);

  const firstAdminCookie = await login(baseUrl, 'admin-one@example.com', password);
  const adminPage = await fetch(`${baseUrl}/lesson-drafts`, {
    headers: { Cookie: firstAdminCookie },
  });
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /Черновики уроков/);

  const valid = { topic: 'Topic', grammarTopic: 'Past Simple' };
  for (const [body, error] of [
    [{ inputs: { ...valid, topic: '   ' } }, /«Тема урока»/],
    [{ inputs: valid, template: 'template-unknown' }],
    [{ inputs: { ...valid, topic: 'x'.repeat(121) } }, /«Тема урока».*120/],
    [{ inputs: { ...valid, warmUpTopic: 42 } }, /«Тема Warm-Up» должно быть строкой/],
    [{ inputs: { ...valid, warmUpTopic: 'x'.repeat(121) } }, /«Тема Warm-Up».*120/],
    [{ inputs: { topic: 'Topic' } }, /Заполните поле «Грамматика»/],
    [{ inputs: { ...valid, grammarTopic: '   ' } }, /Заполните поле «Грамматика»/],
    [{ inputs: { ...valid, grammarTopic: 'x'.repeat(121) } }, /«Грамматика».*120/],
    [{ inputs: [] }, /объектом/],
    [{ inputs: null }, /объектом/],
    [{}, /«Тема урока»/],
    [{ inputs: valid, ageGroup: '18+' }],
    [{ inputs: valid, level: 'C3' }],
    [{ inputs: valid, model: undefined }],
    [{ inputs: valid, model: '' }],
    [{ inputs: valid, model: null }],
    [{ inputs: valid, model: 42 }],
    [{ inputs: valid, model: 'unknown/model' }],
  ]) {
    const invalid = await fetch(`${baseUrl}/api/lesson-drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({ model: 'google/gemini-3.7-flash', template: 'template-1', ...body }),
    });
    assert.equal(invalid.status, 400);
    if (error) assert.match((await invalid.json()).error, error);
  }

  const createdResponse = await fetch(`${baseUrl}/api/lesson-drafts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      inputs: { topic: '  Travel English  ', grammarTopic: '  Past Simple  ', unknownField: 'ignored' },
      ageGroup: 'adults',
      level: 'C2',
      template: 'template-1',
      model: 'google/gemini-3.7-flash',
      synthetic: true,
      ownerAdminId: 'attempted-owner-override',
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = (await createdResponse.json()).draft;
  const notesUrl = `${baseUrl}/api/lesson-drafts/${created.id}/notes`;
  const notesContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Travel vocabulary' }] }] };
  const initialNotes = await fetch(notesUrl, { headers: { Cookie: firstAdminCookie } });
  assert.equal(initialNotes.status, 200);
  assert.equal((await initialNotes.json()).version, 0);
  const saveNotes = (cookie, version, origin = baseUrl) => fetch(notesUrl, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
    body: JSON.stringify({ version, content: notesContent }),
  });
  assert.equal((await saveNotes(firstAdminCookie, 0)).status, 200);
  assert.equal((await saveNotes(firstAdminCookie, 0)).status, 409);
  const notesOtherCookie = await login(baseUrl, 'admin-two@example.com', password);
  assert.equal((await saveNotes(notesOtherCookie, 1)).status, 404);
  assert.equal((await saveNotes(firstAdminCookie, 1, 'https://evil.invalid')).status, 403);
  const savedNotes = await fetch(notesUrl, { headers: { Cookie: firstAdminCookie } });
  assert.deepEqual((await savedNotes.json()).content, notesContent);
  assert.equal(created.ownerAdminId, firstAdmin.id);
  assert.equal(created.topic, 'Travel English');
  assert.deepEqual(created.inputs, { topic: 'Travel English', warmUpTopic: 'Travel English', grammarTopic: 'Past Simple' });
  assert.equal(created.ageGroup, 'adults');
  assert.equal(created.ageLabel, 'Взрослые');
  assert.equal(created.level, 'C2');
  assert.equal(created.status, 'review');
  assert.equal(created.imageGeneration.status, 'pending');
  // Synthetic drafts are built from the controls' examples; they shuffle options, so
  // compare the lesson structure.
  const exampleLesson = createExampleLesson(findSystemTemplate('template-1').definition, 'Travel English', {
    ageGroup: 'adults', level: 'C2',
  });
  const structure = lesson => lesson.stages.map(stage => [stage.id, ...(stage.content || []).map(c => `${c.type} ${c.id}`)]);
  assert.equal(created.imageGeneration.total, imageSlots(exampleLesson).length);
  assert.deepEqual(created.content.meta, exampleLesson.meta);
  assert.deepEqual(structure(created.content), structure(exampleLesson));

  const editorPage = await fetch(`${baseUrl}/lesson-drafts/${created.id}/edit`, {
    headers: { Cookie: firstAdminCookie },
  });
  assert.equal(editorPage.status, 200);
  assert.match(await editorPage.text(), /id="lesson-stages"/);

  const fillInBlanksEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/fillInBlanks/target-vocabulary-fill-in-blanks`;
  assert.equal((await fetch(fillInBlanksEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [] }),
  })).status, 401);
  const fillInBlanksUpdate = await fetch(fillInBlanksEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ items: [{
      id: 'fill-item-added', before: 'We can', answer: 'chill out', after: 'after class.',
    }] }),
  });
  assert.equal(fillInBlanksUpdate.status, 200);
  const savedFillInBlanks = (await fillInBlanksUpdate.json()).draft.content.stages[2].content[6];
  assert.equal(savedFillInBlanks.title, 'Task 3 · Fill in the Blanks');
  assert.deepEqual(savedFillInBlanks.items, [{
    id: 'fill-item-added', before: 'We can', answer: 'chill out', after: 'after class.',
  }]);

  const dragWordsEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/dragWordsInText/grammar-presentation-complete-the-rule';
  assert.equal((await fetch(dragWordsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', instruction: 'Guest', words: ['a', 'b'], text: 'A [[a]].' }),
  })).status, 401);
  const dragWordsUpdate = await fetch(dragWordsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: ' Updated rule ',
      instruction: '  Place the words. ',
      words: ['past', 'now', 'future'],
      text: 'It was true in the [[past]], not [[now]].',
    }),
  });
  assert.equal(dragWordsUpdate.status, 200);
  const savedDragWords = (await dragWordsUpdate.json()).draft.content.stages[5].content[3];
  assert.deepEqual(savedDragWords, {
    type: 'dragWordsInText',
    id: 'grammar-presentation-complete-the-rule',
    title: 'Updated rule',
    instruction: 'Place the words.',
    words: ['past', 'now', 'future'],
    text: 'It was true in the [[past]], not [[now]].',
  });
  assert.equal((await fetch(dragWordsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Broken', instruction: 'Broken', words: ['only'], text: 'No gap.' }),
  })).status, 400);

  const dropdownChoiceEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/dropdownChoice/grammar-presentation-check-the-rule';
  assert.equal((await fetch(dropdownChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', instruction: 'Guest', text: '[[one]]', choices: [] }),
  })).status, 401);
  const dropdownChoiceUpdate = await fetch(dropdownChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: ' **Updated dropdown** ',
      instruction: ' Choose one. ',
      text: '**1.** One [[first-choice]].\n**2.** Two [[second-choice]].',
      choices: [{ id: 'first-choice', options: ['used to', 'get used to'], answer: 'used to' },
        { id: 'second-choice', options: ['used to', 'get used to'], answer: 'used to' }],
    }),
  });
  assert.equal(dropdownChoiceUpdate.status, 200);
  const savedDropdownChoice = (await dropdownChoiceUpdate.json()).draft.content.stages[5].content
    .find(component => component.id === 'grammar-presentation-check-the-rule');
  assert.equal(savedDropdownChoice.title, '**Updated dropdown**');
  assert.match(savedDropdownChoice.text, /^\*\*1\.\*\* One/);
  assert.equal(savedDropdownChoice.accentColor, '#17182D');
  assert.deepEqual(savedDropdownChoice.choices.map(choice => choice.answer), ['used to', 'used to']);

  const grammarFocusDropdown = created.content.stages[6].content[1];
  const grammarFocusDropdownEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/dropdownChoice/grammar-focus-choose-the-correct-options';
  const grammarFocusDropdownUpdate = await fetch(grammarFocusDropdownEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: '**Task 1. Updated title.**',
      instruction: grammarFocusDropdown.instruction,
      text: grammarFocusDropdown.text,
      choices: grammarFocusDropdown.choices,
    }),
  });
  assert.equal(grammarFocusDropdownUpdate.status, 200);
  const savedGrammarFocusDropdown = (await grammarFocusDropdownUpdate.json()).draft.content.stages[6].content[1];
  assert.equal(savedGrammarFocusDropdown.title, '**Task 1. Updated title.**');
  assert.equal(savedGrammarFocusDropdown.accentColor, '#6545F5');

  const grammarFocusGapFill = created.content.stages[6].content[3];
  const grammarFocusGapFillEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/gapFill/grammar-focus-complete-the-gaps';
  const grammarFocusGapFillUpdate = await fetch(grammarFocusGapFillEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: '**Task 2. Updated title.**',
      instruction: grammarFocusGapFill.instruction,
      text: grammarFocusGapFill.text,
      gaps: grammarFocusGapFill.gaps,
    }),
  });
  assert.equal(grammarFocusGapFillUpdate.status, 200);
  const savedGrammarFocusGapFill = (await grammarFocusGapFillUpdate.json()).draft.content.stages[6].content[3];
  assert.equal(savedGrammarFocusGapFill.title, '**Task 2. Updated title.**');
  assert.equal(savedGrammarFocusGapFill.accentColor, '#6545F5');
  assert.equal(savedGrammarFocusGapFill.gaps.length, 9);

  const miniSituation = created.content.stages[6].content[5];
  const miniSituationEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/miniSituation/grammar-focus-mini-situation';
  const miniSituationUpdate = await fetch(miniSituationEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Task 3. Updated Mini Situation',
      instruction: miniSituation.instruction,
      sentenceCount: 4,
    }),
  });
  assert.equal(miniSituationUpdate.status, 200);
  const savedMiniSituation = (await miniSituationUpdate.json()).draft.content.stages[6].content[5];
  assert.equal(savedMiniSituation.title, 'Task 3. Updated Mini Situation');
  assert.equal(savedMiniSituation.sentenceCount, 4);
  assert.equal(savedMiniSituation.situation.id, 'grammar-focus-mini-situation-prompt');
  assert.equal((await fetch(miniSituationEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Too many slots',
      instruction: miniSituation.instruction,
      sentenceCount: 9,
    }),
  })).status, 400);

  const nestedSituationEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/illustratedTextPanel/grammar-focus-mini-situation-prompt';
  const nestedSituationUpdate = await fetch(nestedSituationEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: '**Updated camp prompt**', backgroundColor: '#ece6ff' }),
  });
  assert.equal(nestedSituationUpdate.status, 200);
  const savedNestedSituation = (await nestedSituationUpdate.json()).draft.content.stages[6].content[5].situation;
  assert.equal(savedNestedSituation.text, '**Updated camp prompt**');
  assert.equal(savedNestedSituation.backgroundColor, '#ECE6FF');
  const nestedPng = TINY_PNG;
  const nestedImageResponse = await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/illustrated-text-panels/grammar-focus-mini-situation-prompt/pictures/leading/image`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie },
    body: nestedPng,
  });
  assert.equal(nestedImageResponse.status, 200);
  assert.match(
    (await nestedImageResponse.json()).draft.content.stages[6].content[5].situation.leadingPicture.imageSrc,
    new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`),
  );

  // Карточка внутри cardRow правится существующим эндпоинтом: обходчик
  // находит вложенного ребёнка без отдельного маршрута для ряда.
  const nestedCardEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/markdownCard/grammar-focus-challenge';
  assert.equal((await fetch(nestedCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Challenge', text: '- Updated.' }),
  })).status, 401);
  const nestedCardUpdate = await fetch(nestedCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: ' Challenge ',
      text: '- Use a negative sentence.\n- Link ideas with *because*, *but* or *so*.',
    }),
  });
  assert.equal(nestedCardUpdate.status, 200);
  const savedRow = (await nestedCardUpdate.json()).draft.content.stages[6].content[6];
  assert.equal(savedRow.id, 'grammar-focus-practice-support-row');
  const savedChallenge = savedRow.items.find(item => item.id === 'grammar-focus-challenge');
  assert.equal(savedChallenge.title, 'Challenge');
  assert.match(savedChallenge.text, /Link ideas with \*because\*, \*but\* or \*so\*/);

  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/gapFill/missing-gap`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Missing', instruction: 'Missing', text: '[[missing]]',
      gaps: [{ id: 'missing', answer: 'one' }],
    }),
  })).status, 404);
  assert.equal((await fetch(dropdownChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Legacy', instruction: 'Legacy',
      segments: [{ type: 'text', text: 'Old' }],
    }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/dropdownChoice/missing-choice`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Missing', instruction: 'Missing', text: '[[missing]]',
      choices: [{ id: 'missing', options: ['one', 'two'], answer: 'one' }],
    }),
  })).status, 404);

  const personalizedQuestionsEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/personalizedQuestions/target-vocabulary-personalized-questions';
  assert.equal((await fetch(personalizedQuestionsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', instruction: 'Guest', items: [] }),
  })).status, 401);
  assert.equal((await fetch(personalizedQuestionsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Teacher', instruction: 'Teacher', items: [] }),
  })).status, 403);
  const personalizedQuestionsUpdate = await fetch(personalizedQuestionsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      title: ' Updated questions ',
      instruction: ' Speak freely. ',
      items: [{ id: 'second-question', question: 'Do you **play games**?', followUp: 'Which ones?' },
        { id: 'first-question', question: 'Do you go outside?', followUp: 'With whom?' }],
    }),
  });
  assert.equal(personalizedQuestionsUpdate.status, 200);
  const savedPersonalizedQuestions = (await personalizedQuestionsUpdate.json()).draft.content.stages[2].content[7];
  assert.deepEqual(savedPersonalizedQuestions, {
    type: 'personalizedQuestions',
    id: 'target-vocabulary-personalized-questions',
    title: 'Updated questions',
    instruction: 'Speak freely.',
    items: [{ id: 'second-question', question: 'Do you **play games**?', followUp: 'Which ones?' },
      { id: 'first-question', question: 'Do you go outside?', followUp: 'With whom?' }],
  });
  assert.equal((await fetch(personalizedQuestionsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Questions', instruction: 'Speak.', items: [] }),
  })).status, 400);

  const describeAndGuessEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/describeAndGuess/target-vocabulary-describe-and-guess';
  const describeAndGuessUpdate = await fetch(describeAndGuessEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Updated extra task',
      instruction: 'Describe and guess.',
      items: [{ id: 'describe-level-up', text: 'level up' }],
      howToPlay: { title: 'Game rules', steps: ['Pick a word.', 'Explain it.'], tip: 'Use examples.' },
    }),
  });
  assert.equal(describeAndGuessUpdate.status, 200);
  const savedDescribeAndGuess = (await describeAndGuessUpdate.json()).draft.content.stages[2].content[9];
  assert.deepEqual(savedDescribeAndGuess, {
    type: 'describeAndGuess',
    id: 'target-vocabulary-describe-and-guess',
    title: 'Updated extra task',
    instruction: 'Describe and guess.',
    items: [{ id: 'describe-level-up', text: 'level up' }],
    howToPlay: { title: 'Game rules', steps: ['Pick a word.', 'Explain it.'], tip: 'Use examples.' },
  });
  const howToPlayEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/howToPlay/guided-speaking-how-to-play';
  assert.equal((await fetch(howToPlayEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Rules', steps: ['Play.'], tip: 'Try.' }),
  })).status, 401);
  assert.equal((await fetch(howToPlayEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Rules', steps: ['Play.'], tip: 'Try.' }),
  })).status, 403);
  const howToPlayUpdate = await fetch(howToPlayEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'howToPlay',
      id: 'attempted-id-change',
      title: ' Updated rules ',
      steps: [' Read your role. ', ' Decide together. '],
      tip: ' Keep your card secret. ',
    }),
  });
  assert.equal(howToPlayUpdate.status, 200);
  const savedHowToPlay = (await howToPlayUpdate.json()).draft.content.stages[7].content[2];
  assert.deepEqual(savedHowToPlay, {
    type: 'howToPlay',
    id: 'guided-speaking-how-to-play',
    title: 'Updated rules',
    steps: ['Read your role.', 'Decide together.'],
    tip: 'Keep your card secret.',
  });
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/howToPlay/missing-guide`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Rules', steps: ['Play.'], tip: undefined }),
  })).status, 404);
  assert.equal((await fetch(howToPlayEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Rules', steps: [], tip: undefined }),
  })).status, 400);
  const roleCardsEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/guidedRoleCards/guided-speaking-role-cards';
  const roleCards = {
    student: {
      title: 'Learner',
      sections: {
        want: '- Swim', avoid: '- Long walks', secret: '- £15', mission: '- Ask a question', goal: '- Decide together',
      },
    },
    teacher: {
      title: 'Teacher',
      sections: {
        want: '- Cycle', avoid: '- Shopping', secret: '- Home at 5', mission: '- Suggest an idea', goal: '- Decide together',
      },
    },
  };
  assert.equal((await fetch(roleCardsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roles: roleCards }),
  })).status, 401);
  const roleCardsUpdate = await fetch(roleCardsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ id: 'attempted-id-change', roles: roleCards }),
  });
  assert.equal(roleCardsUpdate.status, 200);
  const savedRoleCards = (await roleCardsUpdate.json()).draft.content.stages[7].content[3];
  assert.equal(savedRoleCards.id, 'guided-speaking-role-cards');
  assert.deepEqual(savedRoleCards.roles, roleCards);
  const invalidRoles = JSON.parse(JSON.stringify(roleCards));
  delete invalidRoles.teacher.sections.goal;
  assert.equal((await fetch(roleCardsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ roles: invalidRoles }),
  })).status, 400);
  const speakingSupportEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/speakingSupport/guided-speaking-support';
  const speakingSupportSections = {
    reacting: { title: 'Quick reactions', text: '- Really?\n- No way!' },
    followUpQuestions: { title: 'Follow-up questions', text: '- Why?' },
    clarification: { title: 'Clarification', text: '- What do you mean?' },
    suggestions: { title: 'Suggestions', text: '- How about...?' },
    agreeingDisagreeing: { title: 'Agreeing / Disagreeing', text: '- I agree.' },
    decision: { title: 'Decision', text: '- Let’s choose...' },
  };
  assert.equal((await fetch(speakingSupportEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Support', sections: speakingSupportSections }),
  })).status, 401);
  const speakingSupportUpdate = await fetch(speakingSupportEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      title: ' Language Support ',
      sections: speakingSupportSections,
    }),
  });
  assert.equal(speakingSupportUpdate.status, 200);
  const savedSpeakingSupport = (await speakingSupportUpdate.json()).draft.content.stages[7].content[4];
  assert.equal(savedSpeakingSupport.type, 'speakingSupport');
  assert.equal(savedSpeakingSupport.id, 'guided-speaking-support');
  assert.equal(savedSpeakingSupport.title, 'Language Support');
  assert.deepEqual(savedSpeakingSupport.sections, speakingSupportSections);
  const invalidSupportSections = JSON.parse(JSON.stringify(speakingSupportSections));
  delete invalidSupportSections.decision;
  assert.equal((await fetch(speakingSupportEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Support', sections: invalidSupportSections }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/speakingSupport/missing-support`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Support', sections: speakingSupportSections }),
  })).status, 404);
  const threeTwoOneEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/threeTwoOne/wrap-up-three-two-one';
  const threeTwoOneSteps = {
    three: { prompt: 'Name three new phrases.' },
    two: { prompt: 'Write two sentences.', text: '1. I used to...\n2. I got used to...' },
    one: { label: 'Can-do question', prompt: 'Would you recommend it?' },
  };
  assert.equal((await fetch(threeTwoOneEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ steps: threeTwoOneSteps }),
  })).status, 401);
  const threeTwoOneUpdate = await fetch(threeTwoOneEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      steps: threeTwoOneSteps,
    }),
  });
  assert.equal(threeTwoOneUpdate.status, 200);
  const savedThreeTwoOne = (await threeTwoOneUpdate.json()).draft.content.stages[8].content[1];
  assert.equal(savedThreeTwoOne.type, 'threeTwoOne');
  assert.equal(savedThreeTwoOne.id, 'wrap-up-three-two-one');
  assert.deepEqual(savedThreeTwoOne.steps, threeTwoOneSteps);
  const invalidSteps = JSON.parse(JSON.stringify(threeTwoOneSteps));
  delete invalidSteps.one;
  assert.equal((await fetch(threeTwoOneEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ steps: invalidSteps }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/threeTwoOne/missing-321`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ steps: threeTwoOneSteps }),
  })).status, 404);
  const selfAssessmentEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}`
    + '/components/selfAssessment/wrap-up-self-assessment';
  assert.equal((await fetch(selfAssessmentEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'How do you feel?' }),
  })).status, 401);
  const selfAssessmentUpdate = await fetch(selfAssessmentEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      title: ' Self-assessment: How was grammar today? ',
    }),
  });
  assert.equal(selfAssessmentUpdate.status, 200);
  const savedSelfAssessment = (await selfAssessmentUpdate.json()).draft.content.stages[8].content[2];
  assert.equal(savedSelfAssessment.type, 'selfAssessment');
  assert.equal(savedSelfAssessment.id, 'wrap-up-self-assessment');
  assert.equal(savedSelfAssessment.title, 'Self-assessment: How was grammar today?');
  assert.equal((await fetch(selfAssessmentEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: ' ' }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/selfAssessment/missing-scale`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'How do you feel?' }),
  })).status, 404);
  const multipleChoiceEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/multipleChoice/reading-gist-quiz`;
  assert.equal((await fetch(multipleChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', instruction: 'Guest', items: [] }),
  })).status, 401);
  assert.equal((await fetch(multipleChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Teacher', instruction: 'Teacher', items: [] }),
  })).status, 403);
  const multipleChoiceUpdate = await fetch(multipleChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      title: ' Updated gist ',
      instruction: ' Choose carefully. ',
      items: [{
        id: 'main-idea',
        question: 'What is the main idea?',
        options: ['Wrong', 'Right'],
        answer: 'Right',
        explanation: '   ',
      }],
    }),
  });
  assert.equal(multipleChoiceUpdate.status, 200);
  const savedMultipleChoice = (await multipleChoiceUpdate.json()).draft.content.stages[3].content[2];
  assert.deepEqual(savedMultipleChoice, {
    type: 'multipleChoice',
    id: 'reading-gist-quiz',
    title: 'Updated gist',
    instruction: 'Choose carefully.',
    items: [{
      id: 'main-idea',
      question: 'What is the main idea?',
      options: ['Wrong', 'Right'],
      answer: 'Right',
    }],
  });
  assert.equal((await fetch(multipleChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Quiz', instruction: 'Choose.', items: [] }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/multipleChoice/missing-choice`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Quiz', instruction: 'Choose.',
      items: [{ id: 'one', question: 'Question?', options: ['A', 'B'], answer: 'A' }],
    }),
  })).status, 404);
  const checkboxChoiceEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/checkboxChoice/listening-gist-quiz`;
  assert.equal((await fetch(checkboxChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', instruction: 'Guest', items: [] }),
  })).status, 401);
  assert.equal((await fetch(checkboxChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Teacher', instruction: 'Teacher', items: [] }),
  })).status, 403);
  const checkboxChoiceUpdate = await fetch(checkboxChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      type: 'markdownCard',
      id: 'attempted-id-change',
      title: ' Updated gist ',
      instruction: ' Choose carefully. ',
      items: [{
        id: 'conversation-place',
        question: 'Where does it happen?',
        options: ['Home', 'Camp office', 'Bus'],
        answers: ['Bus', 'Home'],
      }],
    }),
  });
  assert.equal(checkboxChoiceUpdate.status, 200);
  const savedCheckboxChoice = (await checkboxChoiceUpdate.json()).draft.content.stages[4].content[2];
  assert.deepEqual(savedCheckboxChoice, {
    type: 'checkboxChoice',
    id: 'listening-gist-quiz',
    title: 'Updated gist',
    instruction: 'Choose carefully.',
    items: [{
      id: 'conversation-place',
      question: 'Where does it happen?',
      options: ['Home', 'Camp office', 'Bus'],
      answers: ['Home', 'Bus'],
    }],
  });
  assert.equal((await fetch(checkboxChoiceEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Quiz', instruction: 'Choose.', items: [] }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/checkboxChoice/missing-checkbox`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Quiz', instruction: 'Choose.',
      items: [{ id: 'one', question: 'Question?', options: ['A', 'B'], answers: ['A'] }],
    }),
  })).status, 404);

  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/personalizedQuestions/missing-questions`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Questions', instruction: 'Speak.',
      items: [{ id: 'question-one', question: 'Question?', followUp: 'Why?' }],
    }),
  })).status, 404);

  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Guest edit' }),
  })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ text: 'Teacher edit' }),
  })).status, 403);

  const noteUpdateResponse = await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({ text: '**Saved**\n\n- First\n- Second' }),
    },
  );
  assert.equal(noteUpdateResponse.status, 200);
  const noteUpdate = (await noteUpdateResponse.json()).draft;
  assert.equal(noteUpdate.content.stages[0].content[0].text, '**Saved**\n\n- First\n- Second');
  assert.equal(noteUpdate.content.meta.title, 'Travel English');
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: '   ' }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/missing-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Missing' }),
  })).status, 404);

  const compositeNoteResponse = await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/target-vocabulary-teacher-note`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({
        text: 'My extra note',
        retainedBlockIds: [
          'target-vocabulary-pronunciation-check',
          'target-vocabulary-extra-phrases',
        ],
      }),
    },
  );
  assert.equal(compositeNoteResponse.status, 200);
  const compositeNote = (await compositeNoteResponse.json()).draft.content.stages[2].content[0];
  assert.equal(compositeNote.text, 'My extra note');
  assert.deepEqual(compositeNote.blocks.map(block => block.id), [
    'target-vocabulary-pronunciation-check',
    'target-vocabulary-extra-phrases',
  ]);

  const blockUpdateResponse = await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/target-vocabulary-teacher-note`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({
        blocks: [{
          id: 'target-vocabulary-pronunciation-check',
          title: 'Updated title',
          text: 'Updated text',
          tip: { text: 'Updated tip' },
        }],
      }),
    },
  );
  assert.equal(blockUpdateResponse.status, 200);
  const updatedBlock = (await blockUpdateResponse.json()).draft.content.stages[2].content[0].blocks[0];
  assert.deepEqual(
    { title: updatedBlock.title, text: updatedBlock.text, tip: updatedBlock.tip },
    { title: 'Updated title', text: 'Updated text', tip: { text: 'Updated tip' } },
  );
  assert.equal((await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/target-vocabulary-teacher-note`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({
        blocks: [{ id: 'target-vocabulary-pronunciation-check', title: '', text: 'Tamper' }],
      }),
    },
  )).status, 400);

  assert.equal((await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/target-vocabulary-teacher-note`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({ text: 'Tamper', retainedBlockIds: ['injected-block'] }),
    },
  )).status, 400);

  const markdownCardEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/markdownCard/lead-in-suggested-answers-card`;
  const quickRuleEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/markdownCard/grammar-presentation-quick-rule`;
  assert.equal((await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', text: 'Guest edit' }),
  })).status, 401);
  assert.equal((await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Teacher', text: 'Teacher edit' }),
  })).status, 403);
  const markdownCardUpdate = await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: '  Updated answers  ',
      text: '  1. **Updated answer**\n2. Personal answer.  ',
      id: 'attempted-id-change',
      type: 'textPanel',
      icon: 'book',
      accentColor: '#000000',
      studentVisibility: 'always',
    }),
  });
  assert.equal(markdownCardUpdate.status, 200);
  const savedMarkdownCard = (await markdownCardUpdate.json()).draft.content.stages[1].content[4];
  assert.deepEqual(savedMarkdownCard, {
    type: 'markdownCard',
    id: 'lead-in-suggested-answers-card',
    title: 'Updated answers',
    text: '1. **Updated answer**\n2. Personal answer.',
    icon: 'book',
    accentColor: '#000000',
    studentVisibility: 'always',
  });
  assert.equal((await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Title', text: '   ' }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/markdownCard/missing-card`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Missing', text: 'Missing' }),
  })).status, 404);

  const quickRuleUpdate = await fetch(quickRuleEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: ' Quick Rule Updated ',
      sections: [
        { id: 'get-used-to', title: 'GET USED TO', text: '- Updated adaptation rule' },
        { id: 'section-3', title: 'REMEMBER', text: '- A new section' },
      ],
      layout: 'stacked',
      icon: 'check',
      accentColor: '#000000',
      studentVisibility: 'teacherOnly',
    }),
  });
  assert.equal(quickRuleUpdate.status, 200);
  const savedQuickRule = (await quickRuleUpdate.json()).draft.content.stages[5].content
    .find(component => component.id === 'grammar-presentation-quick-rule');
  assert.deepEqual(savedQuickRule, {
    type: 'markdownCard', id: 'grammar-presentation-quick-rule', title: 'Quick Rule Updated',
    layout: 'columns',
    sections: [
      { id: 'get-used-to', title: 'GET USED TO', text: '- Updated adaptation rule' },
      { id: 'section-3', title: 'REMEMBER', text: '- A new section' },
    ],
    icon: 'check', accentColor: '#000000', studentVisibility: 'teacherOnly',
  });
  assert.equal((await fetch(quickRuleEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Wrong shape', text: 'Cannot replace sections' }),
  })).status, 400);

  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/taskPrompt/warm-up-follow-up-prompt`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', text: 'Edit', support: null }),
  })).status, 401);
  const promptUpdateResponse = await fetch(
    `${baseUrl}/api/lesson-drafts/${created.id}/components/taskPrompt/warm-up-follow-up-prompt`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
      body: JSON.stringify({
        title: 'Next questions:',
        text: '**Why?**',
        support: { title: 'Useful language:', text: 'I think…' },
        variant: 'yourTurn',
        id: 'attempted-id-change',
      }),
    },
  );
  assert.equal(promptUpdateResponse.status, 200);
  const promptUpdate = (await promptUpdateResponse.json()).draft;
  const savedPrompt = promptUpdate.content.stages[0].content[3];
  assert.equal(savedPrompt.id, 'warm-up-follow-up-prompt');
  assert.equal(savedPrompt.variant, 'followUp');
  assert.equal(savedPrompt.title, 'Next questions:');
  assert.deepEqual(savedPrompt.support, { title: 'Useful language:', text: 'I think…' });
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/taskPrompt/warm-up-follow-up-prompt`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Next questions:', text: 'Question', support: { title: '', text: '' } }),
  })).status, 400);

  const thisOrThat = created.content.stages[0].content[2];
  const imageEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/this-or-that/${thisOrThat.id}`
    + `/items/${thisOrThat.items[0].id}/options/${thisOrThat.items[0].options[0].id}/image`;
  const png = TINY_PNG;
  assert.equal((await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png,
  })).status, 401);
  assert.equal((await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: teacherCookie }, body: png,
  })).status, 403);
  assert.equal((await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'text/plain', Cookie: firstAdminCookie }, body: png,
  })).status, 415);
  assert.equal((await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: Buffer.from('not-png'),
  })).status, 415);
  const imageUpdateResponse = await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  });
  assert.equal(imageUpdateResponse.status, 200);
  const imageDraft = (await imageUpdateResponse.json()).draft;
  const savedImageSrc = imageDraft.content.stages[0].content[2].items[0].options[0].imageSrc;
  assert.match(savedImageSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`));
  assert.equal((await fetch(`${baseUrl}${savedImageSrc}`)).status, 401);
  const imageAssetResponse = await fetch(`${baseUrl}${savedImageSrc}`, { headers: { Cookie: firstAdminCookie } });
  assert.equal(imageAssetResponse.status, 200);
  assert.equal(Buffer.from(await imageAssetResponse.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
  const secondAdminCookieBeforeDelete = await login(baseUrl, 'admin-two@example.com', password);
  assert.equal((await fetch(`${baseUrl}${savedImageSrc}`, { headers: { Cookie: secondAdminCookieBeforeDelete } })).status, 404);
  const imageDeleteResponse = await fetch(imageEndpoint, { method: 'DELETE', headers: { Cookie: firstAdminCookie } });
  assert.equal(imageDeleteResponse.status, 200);
  assert.equal((await imageDeleteResponse.json()).draft.content.stages[0].content[2].items[0].options[0].imageSrc, undefined);
  assert.equal((await fetch(`${baseUrl}${savedImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);

  const matchWords = created.content.stages[2].content[2];
  const matchWordsImageEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/match-words/${matchWords.id}/items/${matchWords.items[0].id}/image`;
  assert.equal((await fetch(matchWordsImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png,
  })).status, 401);
  const matchWordsImageResponse = await fetch(matchWordsImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  });
  assert.equal(matchWordsImageResponse.status, 200);
  const matchWordsImageSrc = (await matchWordsImageResponse.json()).draft.content.stages[2].content[2].items[0].imageSrc;
  assert.match(matchWordsImageSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`));
  assert.equal((await fetch(matchWordsImageEndpoint, { method: 'DELETE', headers: { Cookie: firstAdminCookie } })).status, 200);
  assert.equal((await fetch(`${baseUrl}${matchWordsImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);

  // Template 1 has neither game: the address is served, the store refuses, and the upload is not kept.
  const draftAssets = () => fs.readdirSync(path.join(temporaryDirectory, 'draft-assets', created.id));
  const assetsBeforeGames = draftAssets();
  for (const [address, name] of [['anagrams', 'Анаграммы'], ['fast-words', 'Быстрые слова']]) {
    const response = await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/${address}/room-words/items/word-1/image`, {
      method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
    });
    assert.equal(response.status, 404);
    assert.ok((await response.json()).error.includes(`Элемент «${name}» не найден`));
    assert.deepEqual(draftAssets(), assetsBeforeGames);
  }

  const panelEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/illustratedTextPanel/lead-in-gamer-message`;
  assert.equal((await fetch(panelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Guest', backgroundColor: '#FFFFFF' }),
  })).status, 401);
  assert.equal((await fetch(panelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ text: 'Teacher', backgroundColor: '#FFFFFF' }),
  })).status, 403);
  const panelUpdateResponse = await fetch(panelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: '**Updated panel**', backgroundColor: '#abcdef', id: 'ignored' }),
  });
  assert.equal(panelUpdateResponse.status, 200);
  const savedPanel = (await panelUpdateResponse.json()).draft.content.stages[1].content[2];
  assert.equal(savedPanel.id, 'lead-in-gamer-message');
  assert.equal(savedPanel.text, '**Updated panel**');
  assert.equal(savedPanel.backgroundColor, '#ABCDEF');
  assert.equal((await fetch(panelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Text', backgroundColor: '#fff' }),
  })).status, 400);

  const plainPanelEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/textPanel/lead-in-discussion-questions`;
  const plainPanelUpdateResponse = await fetch(plainPanelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: '1. Updated question\n2. Another question', backgroundColor: '#fefefe' }),
  });
  assert.equal(plainPanelUpdateResponse.status, 200);
  const savedPlainPanel = (await plainPanelUpdateResponse.json()).draft.content.stages[1].content[3];
  assert.equal(savedPlainPanel.id, 'lead-in-discussion-questions');
  assert.equal(savedPlainPanel.text, '1. Updated question\n2. Another question');
  assert.equal(savedPlainPanel.backgroundColor, '#FEFEFE');
  assert.equal(savedPlainPanel.accentColor, undefined);
  assert.equal(savedPlainPanel.showBorder, undefined);
  const styledPlainPanelResponse = await fetch(plainPanelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      text: 'Styled question',
      backgroundColor: '#ffffff',
      accentColor: '#20a85b',
      showBorder: false,
    }),
  });
  assert.equal(styledPlainPanelResponse.status, 200);
  const styledPlainPanel = (await styledPlainPanelResponse.json()).draft.content.stages[1].content[3];
  assert.equal(styledPlainPanel.accentColor, '#20A85B');
  assert.equal(styledPlainPanel.showBorder, false);
  assert.equal((await fetch(plainPanelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Invalid', backgroundColor: '#FFFFFF', accentColor: '#123', showBorder: true }),
  })).status, 400);
  assert.equal((await fetch(plainPanelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Invalid', backgroundColor: '#FFFFFF', accentColor: '#6545F5', showBorder: 'no' }),
  })).status, 400);

  const panelImageEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/illustrated-text-panels/lead-in-gamer-message/pictures/leading/image`;
  assert.equal((await fetch(panelImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png,
  })).status, 401);
  assert.equal((await fetch(panelImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: teacherCookie }, body: png,
  })).status, 403);
  const panelImageResponse = await fetch(panelImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  });
  assert.equal(panelImageResponse.status, 200);
  const panelImageSrc = (await panelImageResponse.json()).draft.content.stages[1].content[2].leadingPicture.imageSrc;
  assert.match(panelImageSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`));
  assert.equal((await fetch(`${baseUrl}${panelImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 200);
  const panelImageDeleteResponse = await fetch(panelImageEndpoint, {
    method: 'DELETE', headers: { Cookie: firstAdminCookie },
  });
  assert.equal(panelImageDeleteResponse.status, 200);
  assert.equal((await panelImageDeleteResponse.json()).draft.content.stages[1].content[2].leadingPicture.imageSrc, undefined);
  assert.equal((await fetch(`${baseUrl}${panelImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);

  const textReadingEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/textReading/reading-text`;
  assert.equal((await fetch(textReadingEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Guest', subtitle: 'Guest', text: 'Guest' }),
  })).status, 401);
  assert.equal((await fetch(textReadingEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: teacherCookie },
    body: JSON.stringify({ title: 'Teacher', subtitle: 'Teacher', text: 'Teacher' }),
  })).status, 403);
  const textReadingUpdateResponse = await fetch(textReadingEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: '  My Updated Exchange  ',
      subtitle: '   ',
      text: '  **Updated** reading text.  ',
      id: 'ignored',
      type: 'textPanel',
    }),
  });
  assert.equal(textReadingUpdateResponse.status, 200);
  const savedTextReading = (await textReadingUpdateResponse.json()).draft.content.stages[3].content[1];
  assert.equal(savedTextReading.id, 'reading-text');
  assert.equal(savedTextReading.title, 'My Updated Exchange');
  assert.equal(savedTextReading.subtitle, undefined);
  assert.equal(savedTextReading.text, '**Updated** reading text.');
  assert.ok(savedTextReading.headerImage.imagePrompt);
  assert.ok(savedTextReading.textImage.imagePrompt);
  assert.equal((await fetch(textReadingEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: '', text: 'Text' }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/textReading/missing-reading`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Missing', text: 'Missing' }),
  })).status, 404);

  const textReadingImageEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/text-readings/reading-text/pictures/text/image`;
  assert.equal((await fetch(textReadingImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png,
  })).status, 401);
  assert.equal((await fetch(textReadingImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: teacherCookie }, body: png,
  })).status, 403);
  const textReadingImageResponse = await fetch(textReadingImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  });
  assert.equal(textReadingImageResponse.status, 200);
  const firstTextReadingImageSrc = (await textReadingImageResponse.json()).draft.content.stages[3].content[1].textImage.imageSrc;
  assert.match(firstTextReadingImageSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`));
  assert.equal((await fetch(`${baseUrl}${firstTextReadingImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 200);
  const secondTextReadingImageResponse = await fetch(textReadingImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: Buffer.concat([png, Buffer.from('-replacement')]),
  });
  assert.equal(secondTextReadingImageResponse.status, 200);
  const secondTextReadingImageSrc = (await secondTextReadingImageResponse.json()).draft.content.stages[3].content[1].textImage.imageSrc;
  assert.notEqual(secondTextReadingImageSrc, firstTextReadingImageSrc);
  assert.equal((await fetch(`${baseUrl}${firstTextReadingImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);
  const textReadingImageDeleteResponse = await fetch(textReadingImageEndpoint, {
    method: 'DELETE', headers: { Cookie: firstAdminCookie },
  });
  assert.equal(textReadingImageDeleteResponse.status, 200);
  assert.equal((await textReadingImageDeleteResponse.json()).draft.content.stages[3].content[1].textImage.imageSrc, undefined);
  assert.equal((await fetch(`${baseUrl}${secondTextReadingImageSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);

  const textReadingHeaderImageEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/text-readings/reading-text/pictures/header/image`;
  const textReadingHeaderResponse = await fetch(textReadingHeaderImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  });
  assert.equal(textReadingHeaderResponse.status, 200);
  const textReadingHeaderImageSrc = (await textReadingHeaderResponse.json()).draft.content.stages[3].content[1].headerImage.imageSrc;
  assert.match(textReadingHeaderImageSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.webp$`));
  assert.equal((await fetch(textReadingHeaderImageEndpoint, {
    method: 'DELETE', headers: { Cookie: firstAdminCookie },
  })).status, 200);

  const audioPlayerEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/components/audioPlayer/listening-audio`;
  const audioPlayerUpdateResponse = await fetch(audioPlayerEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Play the dialogue',
      script: 'Alex: Updated transcript.\nMia: Saved transcript.',
    }),
  });
  assert.equal(audioPlayerUpdateResponse.status, 200);
  const savedAudioPlayer = (await audioPlayerUpdateResponse.json()).draft.content.stages[4].content[1];
  assert.equal(savedAudioPlayer.title, 'Play the dialogue');
  assert.equal(savedAudioPlayer.script, 'Alex: Updated transcript.\nMia: Saved transcript.');
  assert.equal(savedAudioPlayer.audioSrc, undefined);
  const titleOnlyResponse = await fetch(audioPlayerEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Listen again' }),
  });
  assert.equal(titleOnlyResponse.status, 200);
  const titleOnlyAudioPlayer = (await titleOnlyResponse.json()).draft.content.stages[4].content[1];
  assert.equal(titleOnlyAudioPlayer.title, 'Listen again');
  assert.equal(titleOnlyAudioPlayer.script, 'Alex: Updated transcript.\nMia: Saved transcript.');
  assert.equal((await fetch(audioPlayerEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: '' }),
  })).status, 400);
  assert.equal((await fetch(audioPlayerEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ script: '**Markup**' }),
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/audioPlayer/missing-audio`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Missing' }),
  })).status, 404);

  const audioEndpoint = `${baseUrl}/api/lesson-drafts/${created.id}/audio-player/listening-audio/audio`;
  const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert.equal((await fetch(audioEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: mp3,
  })).status, 401);
  assert.equal((await fetch(audioEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg', Cookie: teacherCookie }, body: mp3,
  })).status, 403);
  assert.equal((await fetch(audioEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  })).status, 415);
  const audioUploadResponse = await fetch(audioEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'audio/mpeg', Cookie: firstAdminCookie }, body: mp3,
  });
  assert.equal(audioUploadResponse.status, 200);
  const firstAudioSrc = (await audioUploadResponse.json()).draft.content.stages[4].content[1].audioSrc;
  assert.match(firstAudioSrc, new RegExp(`^/api/lesson-draft-assets/${created.id}/[a-f0-9-]+\\.mp3$`));
  const audioFileResponse = await fetch(`${baseUrl}${firstAudioSrc}`, { headers: { Cookie: firstAdminCookie } });
  assert.equal(audioFileResponse.status, 200);
  assert.equal(audioFileResponse.headers.get('content-type'), 'audio/mpeg');
  assert.equal(audioFileResponse.headers.get('accept-ranges'), 'bytes');
  const audioHeadResponse = await fetch(`${baseUrl}${firstAudioSrc}`, {
    method: 'HEAD', headers: { Cookie: firstAdminCookie },
  });
  assert.equal(audioHeadResponse.status, 200);
  assert.equal(audioHeadResponse.headers.get('accept-ranges'), 'bytes');
  const audioRangeResponse = await fetch(`${baseUrl}${firstAudioSrc}`, {
    headers: { Cookie: firstAdminCookie, Range: 'bytes=0-3' },
  });
  assert.equal(audioRangeResponse.status, 206);
  assert.equal(audioRangeResponse.headers.get('content-range'), `bytes 0-3/${mp3.length}`);
  assert.equal(Buffer.from(await audioRangeResponse.arrayBuffer()).equals(mp3.subarray(0, 4)), true);
  const secondAudioResponse = await fetch(audioEndpoint, {
    method: 'PUT',
    headers: { 'Content-Type': 'audio/mpeg', Cookie: firstAdminCookie },
    body: Buffer.concat([mp3, Buffer.from('-replacement')]),
  });
  assert.equal(secondAudioResponse.status, 200);
  const secondAudioSrc = (await secondAudioResponse.json()).draft.content.stages[4].content[1].audioSrc;
  assert.notEqual(secondAudioSrc, firstAudioSrc);
  assert.equal((await fetch(`${baseUrl}${firstAudioSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);
  const audioDeleteResponse = await fetch(audioEndpoint, {
    method: 'DELETE', headers: { Cookie: firstAdminCookie },
  });
  assert.equal(audioDeleteResponse.status, 200);
  assert.equal((await audioDeleteResponse.json()).draft.content.stages[4].content[1].audioSrc, undefined);
  assert.equal((await fetch(`${baseUrl}${secondAudioSrc}`, { headers: { Cookie: firstAdminCookie } })).status, 404);

  const ownList = await fetch(`${baseUrl}/api/lesson-drafts`, {
    headers: { Cookie: firstAdminCookie },
  });
  assert.deepEqual((await ownList.json()).drafts.map(draft => draft.id), [created.id]);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}`, {
    headers: { Cookie: firstAdminCookie },
  })).status, 200);

  const secondAdminCookie = secondAdminCookieBeforeDelete;
  const secondList = await fetch(`${baseUrl}/api/lesson-drafts`, {
    headers: { Cookie: secondAdminCookie },
  });
  assert.deepEqual((await secondList.json()).drafts, []);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}`, {
    headers: { Cookie: secondAdminCookie },
  })).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: secondAdminCookie },
    body: JSON.stringify({ text: 'Foreign edit' }),
  })).status, 404);
  assert.equal((await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: secondAdminCookie },
    body: JSON.stringify({ title: 'Foreign', text: 'Foreign edit' }),
  })).status, 404);
  assert.equal((await fetch(`${baseUrl}/lesson-drafts/${created.id}/edit`, {
    headers: { Cookie: secondAdminCookie },
  })).status, 404);

  const foreignDelete = await fetch(`${baseUrl}/api/lesson-drafts/${created.id}`, {
    method: 'DELETE',
    headers: { Cookie: secondAdminCookie },
  });
  assert.equal(foreignDelete.status, 404);

  const statusDatabase = openDatabase(databasePath);
  statusDatabase.prepare("UPDATE lesson_drafts SET status = 'published' WHERE id = ?").run(created.id);
  statusDatabase.close();
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/teacherNote/warm-up-teacher-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Published edit' }),
  })).status, 409);
  assert.equal((await fetch(speakingSupportEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Published', sections: speakingSupportSections }),
  })).status, 409);
  assert.equal((await fetch(personalizedQuestionsEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({
      title: 'Published questions', instruction: 'Speak.',
      items: [{ id: 'question-one', question: 'Question?', followUp: 'Why?' }],
    }),
  })).status, 409);
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}/components/taskPrompt/warm-up-follow-up-prompt`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Published', text: 'Edit', support: null }),
  })).status, 409);
  assert.equal((await fetch(markdownCardEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Published', text: 'Published edit' }),
  })).status, 409);
  assert.equal((await fetch(panelEndpoint, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ text: 'Published', backgroundColor: '#FFFFFF' }),
  })).status, 409);
  assert.equal((await fetch(panelImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  })).status, 409);
  assert.equal((await fetch(textReadingEndpoint, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: firstAdminCookie },
    body: JSON.stringify({ title: 'Published', text: 'Published edit' }),
  })).status, 409);
  assert.equal((await fetch(textReadingImageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  })).status, 409);
  assert.equal((await fetch(imageEndpoint, {
    method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: firstAdminCookie }, body: png,
  })).status, 409);

  const ownDelete = await fetch(`${baseUrl}/api/lesson-drafts/${created.id}`, {
    method: 'DELETE',
    headers: { Cookie: firstAdminCookie },
  });
  assert.equal(ownDelete.status, 200);
  assert.deepEqual(await ownDelete.json(), { ok: true });
  assert.equal((await fetch(`${baseUrl}/api/lesson-drafts/${created.id}`, {
    headers: { Cookie: firstAdminCookie },
  })).status, 404);
});
