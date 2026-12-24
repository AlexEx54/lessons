'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const { openDatabase } = require('../lib/db.js');
const {
  completeLessonDraft,
  createLessonDraft,
  findLessonDraft,
  installGeneratedImage,
} = require('../lib/lesson-draft-store.js');
const { updateDraftPicture } = require('./helpers/draft-edits.js');
const {
  createLessonImageGeneration,
  findLessonImageGeneration,
  setLessonImageGenerationStatus,
  startLessonImageGeneration,
  stopInterruptedLessonImageGenerations,
} = require('../lib/lesson-image-generation-store.js');
const { LessonImageGenerator, progressForContent } = require('../lib/lesson-image-generator.js');
const { imageSlots, pendingImageSlots, setSlotImage } = require('../lib/lesson-image-slots.js');
const { configuredGenerationConfig, createDrawThingsImageClient } = require('../lib/drawthings-image-client.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { createUser } = require('../lib/user-store.js');

function setup(suffix = 'images') {
  const database = openDatabase(':memory:');
  const owner = createUser({
    email: `${suffix}@example.com`, displayName: 'Image Admin', passwordHash: 'unused', role: 'admin',
  }, database);
  return { database, owner };
}

function lesson(prompts = ['First', 'Second']) {
  return {
    stages: [{
      id: 'warm-up',
      content: [{
        type: 'thisOrThat',
        id: 'choices',
        items: prompts.map((prompt, index) => ({
          id: `item-${index}`,
          options: [{ id: `option-${index}`, imagePrompt: prompt }],
        })),
      }],
    }],
  };
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error(message);
}

test('image slot traversal finds all nested prompts and only returns empty slots', () => {
  const synthetic = syntheticLesson();
  assert.equal(imageSlots(synthetic).length, 23);
  assert.equal(pendingImageSlots(synthetic).length, 23);
  synthetic.stages[0].content[2].items[0].options[0].imageSrc = '/manual.png';
  assert.equal(imageSlots(synthetic).length, 23);
  assert.equal(pendingImageSlots(synthetic).length, 22);
});

test('Draw Things config defaults to Krea 2 Turbo and keeps output at one 512x512 image while allowing model overrides', () => {
  const defaults = configuredGenerationConfig({});
  assert.equal(defaults.width, 512);
  assert.equal(defaults.height, 512);
  assert.equal(defaults.model, 'krea_2_turbo_i6x.ckpt');
  assert.equal(defaults.steps, 8);
  assert.equal(defaults.guidanceScale, 1);
  assert.equal(defaults.resolutionDependentShift, true);
  assert.deepEqual(defaults.loras, []);

  const config = configuredGenerationConfig({
    DRAWTHINGS_CONFIG_JSON: JSON.stringify({ width: 1024, height: 768, steps: 7 }),
    DRAWTHINGS_MODEL: 'custom-model.ckpt',
    DRAWTHINGS_LORA: 'custom-lora.ckpt',
    DRAWTHINGS_LORA_WEIGHT: '0.75',
  });
  assert.equal(config.width, 512);
  assert.equal(config.height, 512);
  assert.equal(config.batchCount, 1);
  assert.equal(config.batchSize, 1);
  assert.equal(config.steps, 7);
  assert.equal(config.model, 'custom-model.ckpt');
  assert.deepEqual(config.loras, [{ file: 'custom-lora.ckpt', weight: 0.75 }]);
});

test('Draw Things is asked only for square pictures in steps of 64 px', async () => {
  const client = createDrawThingsImageClient({ env: { DRAWTHINGS_GRPC_ADDRESS: '127.0.0.1:1' } });
  try {
    for (const size of [700, 0, '1024']) {
      await assert.rejects(client.generate('Park', { size }), /кратен 64 px/);
    }
  } finally {
    client.close();
  }
});

test('image generation lifecycle persists stop, failure, and restart interruption independently from draft status', () => {
  const { database, owner } = setup('image-lifecycle');
  const pendingDraft = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Topic', template: 'template-1', content: lesson(),
  }, database);
  completeLessonDraft(pendingDraft.id, owner.id, lesson(), database);
  createLessonImageGeneration({ draftId: pendingDraft.id, completed: 0, total: 2 }, database);
  startLessonImageGeneration(pendingDraft.id, database);
  assert.deepEqual(stopInterruptedLessonImageGenerations(database), [pendingDraft.id]);
  assert.equal(findLessonImageGeneration(pendingDraft.id, database).status, 'stopped');
  assert.equal(findLessonDraft(pendingDraft.id, owner.id, database).status, 'review');

  createLessonImageGeneration({ draftId: pendingDraft.id, completed: 1, total: 2 }, database);
  startLessonImageGeneration(pendingDraft.id, database);
  setLessonImageGenerationStatus(pendingDraft.id, 'failed', 'Provider error', database);
  assert.equal(findLessonImageGeneration(pendingDraft.id, database).errorMessage, 'Provider error');
  database.close();
});

test('generated image installation uses the latest draft and never overwrites a manual image', () => {
  const { database, owner } = setup('image-conflict');
  const pendingDraft = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Topic', template: 'template-1', content: lesson(['Prompt']),
  }, database);
  const ready = completeLessonDraft(pendingDraft.id, owner.id, lesson(['Prompt']), database);
  const [slot] = pendingImageSlots(ready.content);
  const installed = installGeneratedImage({
    id: ready.id, ownerAdminId: owner.id, prompt: slot.prompt, imageSrc: '/generated.png',
  }, database);
  assert.equal(installed.installed, true);
  const conflict = installGeneratedImage({
    id: ready.id, ownerAdminId: owner.id, prompt: slot.prompt, imageSrc: '/late.png',
  }, database);
  assert.equal(conflict.installed, false);
  assert.equal(conflict.reason, 'slot-changed');
  assert.equal(imageSlots(findLessonDraft(ready.id, owner.id, database).content)[0].imageSrc, '/generated.png');
  database.close();
});

test('slots with one prompt get one picture: generated once, counted once, replaced and removed together', async t => {
  const { database, owner } = setup('image-shared');
  const assetsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-shared-'));
  t.after(() => {
    database.close();
    fs.rmSync(assetsDirectory, { recursive: true, force: true });
  });
  const generatedPng = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#88aacc' } }).png().toBuffer();
  const requested = [];
  const client = {
    async available() { return true; },
    async generate(prompt) {
      requested.push(prompt);
      return { buffer: generatedPng, width: 512, height: 512 };
    },
  };
  const generator = new LessonImageGenerator({ database, assetsDirectory, clientFactory: () => client });
  const content = lesson(['Scene', 'Cat', ' Scene ']);
  assert.deepEqual(progressForContent(content), { completed: 0, total: 2 });
  const pending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Shared', template: 'template-1', content,
  }, database);
  const ready = completeLessonDraft(pending.id, owner.id, content, database);
  generator.initialize(ready.id, ready.content);
  generator.enqueue(ready.id, owner.id);
  await waitFor(
    () => findLessonImageGeneration(ready.id, database).status === 'completed',
    'Image generation did not complete.',
  );
  assert.deepEqual(requested, ['Scene', 'Cat']);
  const generation = findLessonImageGeneration(ready.id, database);
  assert.deepEqual([generation.completed, generation.total], [2, 2]);
  const [scene, cat, sceneAgain] = imageSlots(findLessonDraft(ready.id, owner.id, database).content);
  assert.equal(scene.imageSrc, sceneAgain.imageSrc);
  assert.notEqual(scene.imageSrc, cat.imageSrc);

  const replaced = updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'item-2', optionId: 'option-2', imageSrc: '/manual.png',
  }, database);
  assert.deepEqual(replaced.unusedImageSrcs, [scene.imageSrc]);
  assert.deepEqual(imageSlots(replaced.draft.content).map(slot => slot.imageSrc), ['/manual.png', cat.imageSrc, '/manual.png']);
  assert.deepEqual(progressForContent(replaced.draft.content), { completed: 2, total: 2 });

  const removed = updateDraftPicture({
    id: ready.id, type: 'thisOrThat', ownerAdminId: owner.id, componentId: 'choices', itemId: 'item-0', optionId: 'option-0', imageSrc: null,
  }, database);
  assert.deepEqual(removed.unusedImageSrcs, ['/manual.png']);
  assert.equal(pendingImageSlots(removed.draft.content).length, 2);
  assert.deepEqual(progressForContent(removed.draft.content), { completed: 1, total: 2 });
});

test('a picture is drawn at the size its slot asks for, a shared one at the largest', async t => {
  const { database, owner } = setup('image-size');
  const assetsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-size-'));
  t.after(() => {
    database.close();
    fs.rmSync(assetsDirectory, { recursive: true, force: true });
  });
  const requested = [];
  const client = {
    async available() { return true; },
    async generate(prompt, { size }) {
      requested.push([prompt, size]);
      const buffer = await sharp({ create: { width: size, height: size, channels: 3, background: '#88aacc' } }).png().toBuffer();
      return { buffer, width: size, height: size };
    },
  };
  const generator = new LessonImageGenerator({ database, assetsDirectory, clientFactory: () => client });
  const content = lesson(['Scene', 'Cat', 'Scene']);
  const [, , sceneAgain] = content.stages[0].content[0].items.map(item => item.options[0]);
  sceneAgain.imageSize = 1024;
  assert.deepEqual(imageSlots(content).map(slot => slot.size), [512, 512, 1024]);
  const pending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Sizes', template: 'template-1', content,
  }, database);
  const ready = completeLessonDraft(pending.id, owner.id, content, database);
  generator.initialize(ready.id, ready.content);
  generator.enqueue(ready.id, owner.id);
  await waitFor(
    () => findLessonImageGeneration(ready.id, database).status === 'completed',
    'Image generation did not complete.',
  );
  assert.deepEqual(requested, [['Scene', 1024], ['Cat', 512]]);
});

test('a slot without a known size is drawn at 512 px', () => {
  const sizes = [undefined, 768, '1024'].map(imageSize => imageSlots({ imagePrompt: 'Park', imageSize })[0].size);
  assert.deepEqual(sizes, [512, 512, 512]);
});

test('a replaced picture stays on disk while another prompt still shows it', () => {
  const content = lesson(['Scene', 'Cat']);
  const [first, second] = content.stages[0].content[0].items.map(item => item.options[0]);
  first.imageSrc = '/shared.png';
  second.imageSrc = '/shared.png';
  assert.deepEqual(setSlotImage(content, first, '/new.png'), []);
  assert.equal(second.imageSrc, '/shared.png');
  assert.deepEqual(setSlotImage(content, second, null), ['/shared.png']);
  const untitled = { stages: [{ content: [{ type: 'thisOrThat', items: [{ options: [{ imageSrc: '/old.png' }] }] }] }] };
  const option = untitled.stages[0].content[0].items[0].options[0];
  assert.deepEqual(setSlotImage(untitled, option, '/old.png'), []);
  assert.deepEqual(setSlotImage(untitled, option, '/fresh.png'), ['/old.png']);
});

test('coordinator serializes drafts and persists each generated 512x512 image immediately', async t => {
  const { database, owner } = setup('image-queue');
  const assetsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-images-'));
  t.after(() => {
    database.close();
    fs.rmSync(assetsDirectory, { recursive: true, force: true });
  });
  const generatedPng = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#88aacc' } }).png().toBuffer();
  let activeRequests = 0;
  let maximumActiveRequests = 0;
  const client = {
    async available() { return true; },
    async generate(prompt) {
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      await new Promise(resolve => setTimeout(resolve, 5));
      activeRequests -= 1;
      return { buffer: generatedPng, width: 512, height: 512 };
    },
  };
  const generator = new LessonImageGenerator({
    database, assetsDirectory, clientFactory: () => client,
  });
  const drafts = ['One', 'Two'].map(topic => {
    const pending = createLessonDraft({
      ownerAdminId: owner.id, topic, template: 'template-1', content: lesson([`${topic} prompt`]),
    }, database);
    const ready = completeLessonDraft(pending.id, owner.id, lesson([`${topic} prompt`]), database);
    generator.initialize(ready.id, ready.content);
    generator.enqueue(ready.id, owner.id);
    return ready;
  });

  await waitFor(
    () => drafts.every(draft => findLessonImageGeneration(draft.id, database).status === 'completed'),
    'Image generation did not complete.',
  );
  assert.equal(maximumActiveRequests, 1);
  for (const draft of drafts) {
    const stored = findLessonDraft(draft.id, owner.id, database);
    const [slot] = imageSlots(stored.content);
    assert.match(slot.imageSrc, new RegExp(`/api/lesson-draft-assets/${draft.id}/.+\\.webp$`));
    const saved = fs.readFileSync(path.join(assetsDirectory, draft.id, path.basename(slot.imageSrc)));
    assert.equal(saved.toString('ascii', 8, 12), 'WEBP');
  }
});

test('coordinator completes a lesson without image prompts without contacting Draw Things', async t => {
  const { database, owner } = setup('image-none');
  const assetsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-none-'));
  t.after(() => {
    database.close();
    fs.rmSync(assetsDirectory, { recursive: true, force: true });
  });
  const generator = new LessonImageGenerator({
    database,
    assetsDirectory,
    clientFactory: () => { throw new Error('Draw Things must not be contacted.'); },
  });
  const pending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'No images', template: 'template-1', content: lesson([]),
  }, database);
  const ready = completeLessonDraft(pending.id, owner.id, lesson([]), database);
  generator.initialize(ready.id, ready.content);
  generator.enqueue(ready.id, owner.id);

  const generation = await waitFor(
    () => {
      const current = findLessonImageGeneration(ready.id, database);
      return ['completed', 'failed', 'unavailable'].includes(current.status) && current;
    },
    'Image generation did not finish.',
  );
  assert.equal(generation.status, 'completed');
  assert.equal(generation.total, 0);
});

test('stopping an active coordinator request keeps the draft in review and allows restart', async t => {
  const { database, owner } = setup('image-stop');
  const assetsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-stop-'));
  t.after(() => {
    database.close();
    fs.rmSync(assetsDirectory, { recursive: true, force: true });
  });
  const client = {
    async available() { return true; },
    generate(_prompt, { signal }) {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })));
      });
    },
  };
  const generator = new LessonImageGenerator({ database, assetsDirectory, clientFactory: () => client });
  const pending = createLessonDraft({
    ownerAdminId: owner.id, topic: 'Stop', template: 'template-1', content: lesson(['Slow']),
  }, database);
  const ready = completeLessonDraft(pending.id, owner.id, lesson(['Slow']), database);
  generator.initialize(ready.id, ready.content);
  generator.enqueue(ready.id, owner.id);
  await waitFor(
    () => findLessonImageGeneration(ready.id, database).status === 'running',
    'Image generation did not start.',
  );
  const stopped = generator.stop(ready.id, owner.id);
  assert.equal(stopped.status, 'review');
  assert.equal(stopped.imageGeneration.status, 'stopped');
  const restarted = generator.restart(ready.id, owner.id);
  assert.equal(restarted.imageGeneration.status, 'pending');
  generator.stop(ready.id, owner.id);
});
