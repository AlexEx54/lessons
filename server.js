const http = require('http');
const { receiveVideo } = require('./lib/video-assets.js');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { loadDotEnv } = require('./lib/env.js');

loadDotEnv(path.join(__dirname, '.env'));

const { renderAppPage } = require('./lib/app-shell.js');
const { withClassModal } = require('./lib/class-modal-kit.js');
const { canScheduleLessons, findTariffPlan, getUserTariff } = require('./assets/tariff.js');
const {
  clearSessionCookie,
  clearYandexStateCookie,
  getAuthenticatedUser,
  getSessionToken,
  getYandexState,
  safeNextPath,
  sessionCookie,
  setUserIdHeader,
  yandexStateCookie,
} = require('./lib/auth.js');
const { DEFAULT_DB_PATH, getDatabase } = require('./lib/db.js');
const { listLibraryLessons, listNewLibraryLessons, findLibraryLesson, publishLesson, unpublishLesson, unpublishLibraryLesson, setLibraryLessonBadge, setLibraryLessonProgram, hasLibraryAsset } = require('./lib/library-store.js');
const { listClasses, updateClass, deleteClass, listClassHistory, createClassSession, updateClassSession, clearClassSessions, findClassSession, listClassSessions, hasClassSessionAsset } = require('./lib/class-store.js');
const { joinClass, classOverview, pickStudent, authorizeSession, sessionPayload, guestCanReadAsset } = require('./lib/class-live-store.js');
const { createClassLiveSignaling } = require('./lib/class-live-signaling.js');
const { readBoard, isBoardShared, addBoardImage, hasBoardImage, forgetUnusedBoardImages } = require('./lib/session-board-store.js');
const { hashPassword } = require('./lib/password.js');
const { RESEND_SECONDS, createEmailCode, secondsUntilResend } = require('./lib/email-code.js');
const { sendEmailCode, sendPasswordChanged } = require('./lib/mailer.js');
const { clientIp, createRateLimiter } = require('./lib/rate-limiter.js');
const {
  confirmRegistration,
  findPendingRegistration,
  findPendingRegistrationByToken,
  renewRegistrationCode,
  savePendingRegistration,
} = require('./lib/registration-store.js');
const { startPasswordReset, cancelPasswordReset, verifyResetCode, completePasswordReset } = require('./lib/password-reset-store.js');
const { createSession, createToken, deleteSession, loginWithPassword } = require('./lib/session-store.js');
const { MAX_DISPLAY_NAME_LENGTH, findOrCreateYandexUser, findUserByEmail, findUserById, normalizeEmail } = require('./lib/user-store.js');
const {
  avatarFilePath, confirmEmail, deleteEmailVerification, replaceAvatar, startEmailVerification, updateProfile,
} = require('./lib/profile-store.js');
const { completePayment, createPayment, failPayment, findUserPayment, listPendingPayments, previewPromoCode } = require('./lib/payment-store.js');
const {
  ROBOKASSA_PAYMENT_URL,
  buildPaymentFormFields,
  fetchOperationState,
  parseInvId,
  parseOutSumKopecks,
  resultSignature,
  robokassaConfig,
  verifySignature,
} = require('./lib/robokassa.js');
const { listNotifications, markNotificationRead } = require('./lib/notification-store.js');
const { listSupportMessages, listSupportThreads, postSupportReply, postTeacherMessage } = require('./lib/support-store.js');
const { fetchYandexProfile, yandexAuthorizeUrl, yandexConfig } = require('./lib/yandex-auth.js');
const { INVITE_TOKEN_PATTERN } = require('./lib/invite-token.js');
const {
  createVideoCall,
  deleteVideoCall,
  findOwnedVideoCall,
  findVideoCallByInviteToken,
  listVideoCalls,
} = require('./lib/video-call-store.js');
const { getIceServers } = require('./lib/webrtc-config.js');
const { createVideoCallSignaling } = require('./lib/video-call-signaling.js');
const { createLiveKit } = require('./lib/livekit.js');
const { createGroupCall } = require('./lib/group-call.js');
const {
  completeLessonDraft,
  createLessonDraft,
  deleteLessonDraft,
  failLessonDraft,
  findLessonDraft,
  findLessonDraftTemplate,
  listLessonDrafts,
  retryLessonDraft,
  updateAudioPlayer,
  updateAudioPlayerAudio,
  updateVideoPlayerVideo,
  updateVideoPlayerQuestions,
  updateIllustratedTextPanel,
  updateIllustratedTextPanelImage,
  updateDescribeAndGuess,
  updateHowToPlay,
  updateGuidedRoleCards,
  updateSpeakingSupport,
  updateThreeTwoOne,
  updateSelfAssessment,
  updateEmbeddedActivity,
  updateHomeworkWriting,
  updateFillInBlanks,
  updateDragWordsInText,
  updateDropdownChoice,
  updateGapFill,
  updateSentenceCorrection,
  updateSentenceMatching,
  updateCategorySort,
  updateLineOrder,
  updateTaskCards,
  updateSentenceBuilder,
  updateMiniSituation,
  updateMarkdownCard,
  updateItemImage,
  updateCheckboxChoice,
  updateMultipleChoice,
  updateOddOneOut,
  updateFactOrMyth,
  updatePersonalizedQuestions,
  updateTaskPrompt,
  updateTeacherNote,
  updateMessageThread,
  updateStoryCards,
  updateGuidedCommunicationCards,
  updateTextReading,
  updateTextReadingImage,
  updateTextPanel,
  updateThisOrThatImage,
} = require('./lib/lesson-draft-store.js');
const {
  completeLessonGeneration,
  createLessonGeneration,
  failInterruptedLessonGenerations,
  failLessonGeneration,
  findLessonGeneration,
  retryLessonGeneration,
  updateLessonGenerationStream,
} = require('./lib/lesson-generation-store.js');
const {
  createExampleLesson,
  createGenerationPlan,
  createGenerationSkeleton,
  resolveTemplateInputs,
} = require('./lib/lesson-generation-plan.js');
const {
  copyLessonTemplate,
  deleteLessonTemplate,
  findLessonTemplate,
  listLessonTemplates,
  updateLessonTemplate,
} = require('./lib/lesson-template-store.js');
const { controlExample, describeControls, previewLessonTemplate } = require('./lib/lesson-template-editor.js');
const { recoverLessonGeneration } = require('./lib/lesson-generation-recovery.js');
const { stopInterruptedLessonImageGenerations } = require('./lib/lesson-image-generation-store.js');
const { LessonImageGenerator } = require('./lib/lesson-image-generator.js');
const { toWebp } = require('./lib/webp.js');
const { LEVELS, isAgeGroup } = require('./lib/learner-profile.js');
const { mediaPath, saveMedia, sweepUnusedMedia } = require('./lib/media-store.js');
const { LESSON_MODEL_OPTIONS, OPENROUTER_BASE_URL } = require('./lib/ai-lesson-generator.js');

const PORT = process.env.PORT || 8787;
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const ROOT = __dirname;
const DRAFT_ASSETS_DIR = path.resolve(process.env.DRAFT_ASSETS_DIR || path.join(ROOT, 'data', 'draft-assets'));
const AVATARS_DIR = path.join(path.dirname(path.resolve(process.env.APP_DB_PATH || DEFAULT_DB_PATH)), 'avatars');
const MEDIA_DIR = path.join(path.dirname(path.resolve(process.env.APP_DB_PATH || DEFAULT_DB_PATH)), 'media');
// A media file name is the hash of its content, so browsers may keep it for good.
const IMMUTABLE_MEDIA = 'private, max-age=31536000, immutable';
const database = getDatabase();
forgetUnusedBoardImages(database);
const sweptMedia = sweepUnusedMedia(MEDIA_DIR, database);
if (sweptMedia > 0) console.log(`Removed ${sweptMedia} unused media file(s).`);
const lessonImageGenerator = new LessonImageGenerator({
  database,
  assetsDirectory: DRAFT_ASSETS_DIR,
});
const generationControllers = new Map();
const generationSubscribers = new Map();
let videoCallSignaling = null;

// `/join/:token` and `/join/:token/sessions` are the class home; `/join/:token/:sessionId` enters that session.
const CLASS_INVITE_PAGE = new RegExp(`^/join/(${INVITE_TOKEN_PATTERN})(?:/([a-f0-9-]{36})|/sessions)?/?$`, 'i');
const CLASS_OVERVIEW_API = new RegExp(`^/api/join/(${INVITE_TOKEN_PATTERN})$`, 'i');
const CLASS_STUDENT_API = new RegExp(`^/api/join/(${INVITE_TOKEN_PATTERN})/student$`, 'i');
const GUEST_CALL_PAGE = new RegExp(`^/call/(${INVITE_TOKEN_PATTERN})/?$`, 'i');
const LEGAL_PAGES = new Set(['/terms', '/privacy', '/consent']);

const interruptedGenerationIds = failInterruptedLessonGenerations(database);
if (interruptedGenerationIds.length > 0) {
  console.warn(`Marked ${interruptedGenerationIds.length} interrupted lesson generation(s) as failed.`);
}
const interruptedImageGenerationIds = stopInterruptedLessonImageGenerations(database);
if (interruptedImageGenerationIds.length > 0) {
  console.warn(`Stopped ${interruptedImageGenerationIds.length} interrupted image generation(s).`);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 256;
const EMAIL_CODE_PATTERN = /^\d{6}$/;
const EMAIL_CODE_ERRORS = Object.freeze({
  missing: [410, 'Код устарел. Запросите новый код.'],
  attempts: [429, 'Слишком много неверных попыток. Запросите новый код.'],
  invalid: [400, 'Неверный код.'],
  exists: [409, 'Аккаунт с таким email уже существует.'],
});
// Caps code emails per client IP, so the form cannot be used to mail many strangers.
const codeMailLimiter = createRateLimiter({ limit: 10, windowMs: 60 * 60 * 1000 });
const resetVerifyLimiter = createRateLimiter({ limit: 50, windowMs: 60 * 60 * 1000 });
// Generous for a real conversation, but stops a script from flooding every admin's bell.
const supportMessageLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
const promoCheckLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DRAFT_AUDIO_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = Object.freeze({
  'image/jpeg': { extension: '.jpg', matches: buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  'image/png': { extension: '.png', matches: buffer => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: '.webp', matches: buffer => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
});
const DRAFT_AUDIO_TYPES = Object.freeze({
  'audio/mpeg': {
    extension: '.mp3',
    matches: buffer => buffer.length >= 3 && (
      (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33)
      || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    ),
  },
  'audio/mp3': {
    extension: '.mp3',
    matches: buffer => buffer.length >= 3 && (
      (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33)
      || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    ),
  },
  'audio/wav': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/wave': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/x-wav': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/mp4': {
    extension: '.m4a',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 4, 8) === 'ftyp'
      && ['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'MSNV'].includes(buffer.toString('ascii', 8, 12)),
  },
  'audio/x-m4a': {
    extension: '.m4a',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 4, 8) === 'ftyp'
      && ['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'MSNV'].includes(buffer.toString('ascii', 8, 12)),
  },
});

function writeGenerationEvent(res, event, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function publishGenerationEvent(draftId, event, payload) {
  const subscribers = generationSubscribers.get(draftId);
  if (!subscribers) return;
  subscribers.forEach(res => writeGenerationEvent(res, event, payload));
}

function finishGenerationStreams(draftId, event, payload) {
  const subscribers = generationSubscribers.get(draftId);
  if (!subscribers) return;
  subscribers.forEach(res => {
    writeGenerationEvent(res, event, payload);
    res.end();
  });
  generationSubscribers.delete(draftId);
}

function publicGenerationSnapshot(generation) {
  return {
    mode: generation.mode,
    model: generation.model,
    status: generation.status,
    reasoning: generation.reasoning,
    output: generation.output,
    costUsd: generation.costUsd,
    promptTokens: generation.promptTokens,
    completionTokens: generation.completionTokens,
    reasoningTokens: generation.reasoningTokens,
    startedAt: generation.startedAt,
    completedAt: generation.completedAt,
    errorMessage: generation.errorMessage,
  };
}

function aggregateGenerationUsage(first = {}, second = {}) {
  function sumFinite(field, integer = false) {
    const values = [first[field], second[field]].filter(value => (
      integer ? Number.isInteger(value) : Number.isFinite(value)
    ));
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) : null;
  }

  return {
    cost: sumFinite('cost'),
    promptTokens: sumFinite('promptTokens', true),
    completionTokens: sumFinite('completionTokens', true),
    reasoningTokens: sumFinite('reasoningTokens', true),
  };
}

async function runAiLessonGeneration({
  draftId,
  ownerAdminId,
  inputs,
  ageGroup,
  level,
  templateDefinition,
  model,
  skeleton,
  recoveredSections = {},
  initialOutput = '',
  initialUsage = {},
}) {
  const controller = new AbortController();
  generationControllers.set(draftId, controller);
  let reasoning = '';
  let output = initialOutput;
  let usage = initialUsage;
  let completedUsage = initialUsage;
  let providerGenerationId = '';
  let flushTimer = null;
  let activeSection = 'урок';

  function flushStream() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    updateLessonGenerationStream({ draftId, reasoning, output, providerGenerationId }, database);
  }

  function scheduleFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(flushStream, 500);
  }

  async function generateSection(plan, step, state) {
    const sectionName = step.name;
    activeSection = sectionName;
    const reasoningHeader = `${reasoning ? '\n\n' : ''}=== ${sectionName} ===\n`;
    const outputHeader = `${output ? '\n\n' : ''}=== ${sectionName} ===\n`;
    reasoning += reasoningHeader;
    output += outputHeader;
    publishGenerationEvent(draftId, 'reasoning', { delta: reasoningHeader });
    publishGenerationEvent(draftId, 'output', { delta: outputHeader });
    scheduleFlush();

    const result = await plan.generate(step.key, state, {
      apiKey: process.env.OPENROUTER_API_KEY,
      baseUrl: process.env.OPENROUTER_BASE_URL || OPENROUTER_BASE_URL,
      model,
      signal: controller.signal,
      onDelta: delta => {
        reasoning += delta.reasoningDelta || '';
        output += delta.outputDelta || '';
        usage = aggregateGenerationUsage(completedUsage, delta.usage);
        if (delta.providerGenerationId) providerGenerationId = delta.providerGenerationId;
        if (delta.reasoningDelta) {
          publishGenerationEvent(draftId, 'reasoning', { delta: delta.reasoningDelta });
        }
        if (delta.outputDelta) {
          publishGenerationEvent(draftId, 'output', { delta: delta.outputDelta });
        }
        if (Number.isFinite(usage.cost)) {
          publishGenerationEvent(draftId, 'usage', { costUsd: usage.cost });
        }
        scheduleFlush();
      },
    });
    completedUsage = aggregateGenerationUsage(completedUsage, result.usage);
    usage = completedUsage;
    if (result.providerGenerationId) providerGenerationId = result.providerGenerationId;
    flushStream();
    return result;
  }

  async function answerFor(plan, step, state) {
    if (!step.needsModel) return {};
    if (Object.hasOwn(recoveredSections, step.key)) return recoveredSections[step.key];
    return (await generateSection(plan, step, state)).generated;
  }

  try {
    if (typeof model !== 'string' || !model.trim()) {
      throw new Error('Модель генерации не задана.');
    }
    const plan = createGenerationPlan(templateDefinition, { inputs, ageGroup, level });
    let state = plan.start(skeleton);
    for (const step of plan.steps) {
      state = plan.apply(step.key, state, await answerFor(plan, step, state));
    }
    const { lesson } = state;
    database.exec('BEGIN IMMEDIATE');
    try {
      completeLessonDraft(draftId, ownerAdminId, lesson, database);
      completeLessonGeneration({
        draftId, reasoning, output, usage, providerGenerationId,
      }, database);
      lessonImageGenerator.initialize(draftId, lesson);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    lessonImageGenerator.enqueue(draftId, ownerAdminId);
    finishGenerationStreams(draftId, 'done', { status: 'completed', costUsd: usage.cost ?? null });
  } catch (error) {
    if (flushTimer) clearTimeout(flushTimer);
    if (!findLessonDraft(draftId, ownerAdminId, database)) return;
    const message = error?.name === 'TimeoutError'
      ? `Генерация ${activeSection} превысила лимит в пять минут.`
      : error.message || `Не удалось сгенерировать ${activeSection}.`;
    try {
      database.exec('BEGIN IMMEDIATE');
      failLessonDraft(draftId, ownerAdminId, message, database);
      failLessonGeneration({
        draftId, reasoning, output, usage, providerGenerationId, errorMessage: message,
      }, database);
      database.exec('COMMIT');
    } catch (storeError) {
      database.exec('ROLLBACK');
      console.error('Cannot persist failed lesson generation:', storeError);
    }
    finishGenerationStreams(draftId, 'generation-error', { status: 'failed', message, costUsd: usage.cost ?? null });
    console.error(`Cannot generate ${activeSection} for draft ${draftId}:`, error);
  } finally {
    if (flushTimer) clearTimeout(flushTimer);
    if (generationControllers.get(draftId) === controller) generationControllers.delete(draftId);
  }
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js' || ext === '.mjs') return 'text/javascript; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.ttf') return 'font/ttf';
  if (ext === '.json') return 'application/json; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.tflite') return 'application/octet-stream';
  return 'text/plain; charset=utf-8';
}

function safePathname(inputPath) {
  const normalized = path.normalize(inputPath).replace(/^([.][.][/\\])+/, '');
  return normalized;
}

function serveStatic(reqPath, res, statusCode = 200) {
  const target = reqPath === '/' ? 'index.html' : safePathname(reqPath.slice(1));
  const absolute = path.join(ROOT, target);

  if (!absolute.startsWith(ROOT) || target === 'data' || target.startsWith(`data${path.sep}`) || target.startsWith('data/')) {
    json(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(absolute, (err, data) => {
    if (err) {
      json(res, 404, { error: 'Not found' });
      return;
    }

    res.writeHead(statusCode, {
      'Content-Type': getContentType(absolute),
      'Cache-Control': target.startsWith('assets/vendor/mediapipe-1.0.1/')
        ? 'public, max-age=31536000, immutable'
        : 'no-store',
    });
    res.end(data);
  });
}

async function serveRenderedPage(res, pageName, render) {
  try {
    const html = await render();
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
  } catch (error) {
    console.error(`Cannot render ${pageName}:`, error);
    json(res, 500, { error: `Cannot render ${pageName}.` });
  }
}

function serveAppPage(pageId, res, context = {}) {
  return serveRenderedPage(res, `app page "${pageId}"`, () => renderAppPage(pageId, context));
}

// The library preview is the lesson player plus the «Новое занятие» window, so a teacher can schedule the lesson right there.
function serveLibraryLessonPage(res, user) {
  return serveRenderedPage(
    res,
    'the library lesson page',
    async () => withClassModal(
      await fs.promises.readFile(path.join(ROOT, 'lesson-editor.html'), 'utf8'),
      { canSchedule: canScheduleLessons(user) },
    ),
  );
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(parsed);
      } catch (error) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      length += chunk.length;
      if (length > maxBytes) {
        settled = true;
        const error = new Error('Изображение превышает 5 МБ.');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', error => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function readImageBody(req) {
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const imageType = IMAGE_TYPES[contentType];
  if (!imageType) {
    const error = new Error('Разрешены только JPEG, PNG и WebP.');
    error.statusCode = 415;
    throw error;
  }
  const buffer = await readRawBody(req, MAX_IMAGE_BYTES);
  if (!buffer.length || !imageType.matches(buffer)) {
    const error = new Error('Содержимое файла не соответствует формату изображения.');
    error.statusCode = 415;
    throw error;
  }
  return { buffer, extension: imageType.extension };
}

function requireTeacherAuth(req, res) {
  const user = getAuthenticatedUser(req, database);
  if (!user) {
    json(res, 401, { error: 'Требуется вход в кабинет преподавателя.' });
    return null;
  }
  return user;
}

function requireAdminAuth(req, res) {
  const user = requireTeacherAuth(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    json(res, 403, { error: 'Раздел доступен только администратору.' });
    return null;
  }
  return user;
}

function redirect(res, location, extraHeaders = {}, statusCode = 302) {
  res.writeHead(statusCode, { Location: location, 'Cache-Control': 'no-store', ...extraHeaders });
  res.end();
}

const PAYMENT_RECONCILE_INTERVAL_MS = 2 * 60 * 1000;
const PAYMENT_RECONCILE_WINDOW_MS = 24 * 60 * 60 * 1000;
const PAYMENT_RECONCILE_BATCH_LIMIT = 50;

async function readRobokassaParams(req, requestUrl) {
  if (req.method === 'POST') {
    const raw = (await readRawBody(req, 16 * 1024)).toString('utf8');
    return new URLSearchParams(raw);
  }
  return requestUrl.searchParams;
}

async function reconcilePendingPayment(payment, config) {
  if (!payment || payment.status !== 'pending' || !config || config.isTest) return payment;
  try {
    const state = await fetchOperationState(config, payment.id);
    if (state.status !== 'found') return payment;
    if (state.code === 10 || state.code === 60) {
      return failPayment(payment.id, database) || payment;
    }
    if (state.code !== 100) return payment;
    if (state.outSumKopecks === null) {
      console.warn(`Robokassa OpStateExt skipped for InvId=${payment.id}: missing OutSum`);
      return payment;
    }
    const completed = completePayment({
      paymentId: payment.id,
      paidAmountKopecks: state.outSumKopecks,
      paidAt: state.stateDateMs ?? Date.now(),
    }, database);
    if (completed.status === 'paid' || completed.status === 'already_paid') {
      return completed.payment;
    }
    if (completed.status === 'amount_mismatch') {
      console.warn(
        `Robokassa OpStateExt rejected: amount mismatch for InvId=${payment.id} (got=${state.outSumKopecks}, expected=${payment.amountRub * 100})`,
      );
    }
  } catch (error) {
    console.warn(`Robokassa OpStateExt check failed for InvId=${payment.id}:`, error.message);
  }
  return payment;
}

let reconcilingPayments = false;
async function reconcileRecentPendingPayments() {
  if (reconcilingPayments) return;
  let config;
  try {
    config = robokassaConfig();
  } catch (error) {
    console.warn('Robokassa pending payment reconciliation skipped:', error.message);
    return;
  }
  if (!config || config.isTest) return;
  reconcilingPayments = true;
  try {
    const pending = listPendingPayments({
      since: Date.now() - PAYMENT_RECONCILE_WINDOW_MS,
      limit: PAYMENT_RECONCILE_BATCH_LIMIT,
    }, database);
    for (const payment of pending) {
      await reconcilePendingPayment(payment, config);
    }
  } catch (error) {
    console.warn('Robokassa pending payment reconciliation failed:', error.message);
  } finally {
    reconcilingPayments = false;
  }
}

function loginRedirect(pathname) {
  return `/login?next=${encodeURIComponent(pathname)}`;
}

// The library is the landing's main showcase, so guests get its registration window instead of the bare login page.
function registrationRedirect(pathname) {
  return `/?auth=register&next=${encodeURIComponent(pathname)}`;
}

// Answers with the thread from the client's cursor, or rejects a malformed one.
function sendSupportHistory(res, requestUrl, teacherId) {
  const after = Number(requestUrl.searchParams.get('after') || 0);
  if (!Number.isSafeInteger(after) || after < 0) {
    json(res, 400, { error: 'Некорректная позиция истории.' });
    return;
  }
  json(res, 200, { messages: listSupportMessages(teacherId, { after }, database) });
}

// `post` stores the parsed body; a repeated send answers 200 with the message already stored.
async function saveSupportMessage(req, res, post) {
  const input = await readJsonBody(req).catch(() => null);
  if (!input) {
    json(res, 400, { error: 'Некорректное сообщение.' });
    return;
  }
  try {
    const { message, created } = post(input);
    json(res, created ? 201 : 200, { message });
  } catch (error) {
    if (!error.statusCode) console.error('Cannot save support message:', error);
    json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось отправить сообщение.' });
  }
}

function readEmailCode(body, res) {
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (EMAIL_CODE_PATTERN.test(code)) return code;
  json(res, 400, { error: 'Введите 6-значный код из письма.' });
  return null;
}

function sendCodeError(res, error) {
  const [status, message] = EMAIL_CODE_ERRORS[error];
  json(res, status, { error: message });
}

function rejectRateLimit(res, retryAfter, error = 'Слишком много запросов. Попробуйте позже.') {
  if (!retryAfter) return false;
  json(res, 429, { error, retryAfter }, { 'Retry-After': retryAfter });
  return true;
}

function rejectEarlyResend(res, retryAfter) {
  return rejectRateLimit(res, retryAfter, `Код уже отправлен. Повторить можно через ${retryAfter} с.`);
}

async function sendCodeLimited(req, res, email, code, purpose) {
  const retryAfter = codeMailLimiter.retryAfter(`${purpose}:${clientIp(req)}`);
  if (rejectRateLimit(res, retryAfter, 'Слишком много писем за последний час. Попробуйте позже.')) return false;
  try {
    await sendEmailCode(email, code, purpose);
    return true;
  } catch (error) {
    console.error('Cannot send email code:', purpose, error.code);
    json(res, 502, { error: 'Не удалось отправить письмо с кодом. Попробуйте позже.' });
    return false;
  }
}

function validEmail(email) {
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

function validNewPassword(password, res) {
  if (typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH) return true;
  json(res, 400, { error: `Пароль должен содержать от ${MIN_PASSWORD_LENGTH} до ${MAX_PASSWORD_LENGTH} символов.` });
  return false;
}

async function deliverResetCode(email, requestToken) {
  const pending = startPasswordReset(email, requestToken, database);
  if (!pending) return;
  try {
    await sendEmailCode(pending.email, pending.code, 'reset');
  } catch (error) {
    cancelPasswordReset(requestToken, database);
    console.error('Cannot send password reset code:', error.code);
  }
}

async function disconnectTeacher(userId) {
  const reason = 'Пароль изменён. Войдите заново.';
  for (const signaling of [classLiveSignaling, notesSignaling, videoCallSignaling]) signaling.closeTeacher(userId, reason);
  await groupCall.disconnectTeacher(userId);
}

function getLessonIdFromPath(pathname, prefix, suffix = '') {
  if (!pathname.startsWith(prefix)) return '';
  if (suffix && !pathname.endsWith(suffix)) return '';
  const end = suffix ? pathname.length - suffix.length : pathname.length;
  return decodeURIComponent(pathname.slice(prefix.length, end)).trim();
}

function getTeacherNoteRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/teacher-notes\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      noteId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getTaskPromptRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/task-prompts\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      promptId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getMarkdownCardRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/markdown-cards\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getFillInBlanksRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/fill-in-blanks\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getDragWordsInTextRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/drag-words-in-text\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getDropdownChoiceRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/dropdown-choice\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getGapFillRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/gap-fill\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getSentenceCorrectionRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/sentence-correction\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getSentenceMatchingRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/sentence-matching\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getCategorySortRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/category-sort\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getLineOrderRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/line-order\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getTaskCardsRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/task-cards\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getSentenceBuilderRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/sentence-builder\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}


function getMultipleChoiceRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/multiple-choice\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getOddOneOutRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/odd-one-out\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getFactOrMythRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/fact-or-myth\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getCheckboxChoiceRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/checkbox-choice\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getPersonalizedQuestionsRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/personalized-questions\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getDescribeAndGuessRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/describe-and-guess\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getHowToPlayRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/how-to-play\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getGuidedRoleCardsRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/guided-role-cards\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getSpeakingSupportRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/speaking-support\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getThreeTwoOneRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/three-two-one\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getHomeworkWritingRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/homework-writing\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getSelfAssessmentRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/self-assessment\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getTextPanelRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/text-panels\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      panelId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getIllustratedTextPanelRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/illustrated-text-panels\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      panelId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getMiniSituationRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/mini-situation\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getAudioPlayerRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/audio-player\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getEmbeddedActivityRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/embedded-activity\/([^/]+)$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], componentId: values[1] };
  } catch (_error) {
    return null;
  }
}

function getMessageThreadRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/message-thread\/([^/]+)$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], componentId: values[1] };
  } catch (_error) {
    return null;
  }
}

function getAudioPlayerAudioRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/audio-player\/([^/]+)\/audio$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], componentId: values[1] };
  } catch (_error) {
    return null;
  }
}

function getGuidedCommunicationCardsRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/guided-communication-cards\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getStoryCardsRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/story-cards\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getTextReadingRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/text-readings\/([^/]+)$/);
  if (!match) return null;
  try {
    return {
      draftId: decodeURIComponent(match[1]).trim(),
      componentId: decodeURIComponent(match[2]).trim(),
    };
  } catch (_error) {
    return null;
  }
}

function getTextReadingImageRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/text-readings\/([^/]+)\/pictures\/(header|text)\/image$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], componentId: values[1], side: values[2] };
  } catch (_error) {
    return null;
  }
}

function getIllustratedTextPanelImageRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/illustrated-text-panels\/([^/]+)\/pictures\/(leading|trailing)\/image$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], panelId: values[1], side: values[2] };
  } catch (_error) {
    return null;
  }
}

function getThisOrThatImageRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/this-or-that\/([^/]+)\/items\/([^/]+)\/options\/([^/]+)\/image$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return { draftId: values[0], componentId: values[1], itemId: values[2], optionId: values[3] };
  } catch (_error) {
    return null;
  }
}

// URL segment → component type for pictures of list items.
const ITEM_IMAGE_ROUTE_COMPONENTS = {
  'match-words': 'matchWords',
  anagrams: 'anagrams',
};

function getItemImageRouteParams(pathname) {
  const match = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/(match-words|anagrams)\/([^/]+)\/items\/([^/]+)\/image$/);
  if (!match) return null;
  try {
    const values = match.slice(1).map(value => decodeURIComponent(value).trim());
    if (values.some(value => !value)) return null;
    return {
      draftId: values[0],
      componentType: ITEM_IMAGE_ROUTE_COMPONENTS[values[1]],
      componentId: values[2],
      itemId: values[3],
    };
  } catch (_error) {
    return null;
  }
}

function draftAssetPath(draftId, fileName) {
  if (!/^[a-f0-9-]{36}$/i.test(draftId) || !/^[a-f0-9-]{36}\.(?:jpg|png|webp|mp3|wav|m4a|mp4)$/i.test(fileName)) {
    return null;
  }
  const draftDirectory = path.join(DRAFT_ASSETS_DIR, draftId);
  const absolute = path.join(draftDirectory, fileName);
  return absolute.startsWith(`${draftDirectory}${path.sep}`) ? absolute : null;
}

function assetFileFromUrl(value) {
  const match = String(value || '').match(/^\/api\/lesson-draft-assets\/([a-f0-9-]{36})\/([a-f0-9-]{36}\.(?:jpg|png|webp|mp3|wav|m4a|mp4))$/i);
  return match ? draftAssetPath(match[1], match[2]) : null;
}

function parseByteRange(header, total) {
  const match = String(header || '').trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || total < 1) return null;
  const hasStart = match[1] !== '';
  const hasEnd = match[2] !== '';
  if (!hasStart && !hasEnd) return null;
  let start;
  let end;
  if (!hasStart) {
    start = Math.max(0, total - Number(match[2]));
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = hasEnd ? Number(match[2]) : total - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= total) {
    return null;
  }
  return { start, end: Math.min(end, total - 1) };
}

function sendFile(req, res, absolute, cacheControl = 'private, max-age=3600') {
  let stat;
  try { stat = fs.statSync(absolute); }
  catch { json(res, 404, { error: 'Файл не найден.' }); return; }
  const { size } = stat, lastModified = stat.mtime.toUTCString();
  // Files may be rewritten in place, so a cached part of the old file must not be combined with new bytes.
  const rangeHeader = req.method !== 'HEAD' && (!req.headers['if-range'] || req.headers['if-range'] === lastModified) ? req.headers.range : undefined;
  const range = rangeHeader ? parseByteRange(rangeHeader, size) : null;
  if (rangeHeader && !range) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return;
  }
  const headers = { 'Content-Type': getContentType(absolute), 'Accept-Ranges': 'bytes', 'Cache-Control': cacheControl, 'Last-Modified': lastModified,
    'Content-Length': range ? range.end - range.start + 1 : size };
  if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = fs.createReadStream(absolute, range || {});
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function sendDraftAsset(res, absolute, data, rangeHeader) {
  const contentType = getContentType(absolute);
  const total = data.length;
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  };
  if (!rangeHeader) {
    headers['Content-Length'] = total;
    res.writeHead(200, headers);
    res.end(data);
    return;
  }
  const range = parseByteRange(rangeHeader, total);
  if (!range) {
    res.writeHead(416, {
      'Content-Range': `bytes */${total}`,
      'Accept-Ranges': 'bytes',
    });
    res.end();
    return;
  }
  headers['Content-Range'] = `bytes ${range.start}-${range.end}/${total}`;
  headers['Content-Length'] = range.end - range.start + 1;
  res.writeHead(206, headers);
  res.end(data.subarray(range.start, range.end + 1));
}

async function handleRequest(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = requestUrl.pathname;
  setUserIdHeader(req, res, database);
  if (await videoCallChat.handle(req, res, requestUrl)) return;
  if (await sessionChat.handle(req, res, requestUrl)) return;

  const notesDraft = pathname.match(/^\/api\/lesson-drafts\/([a-f0-9-]{36})\/notes$/i);
  if (notesDraft && ['GET', 'PUT'].includes(req.method)) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    if (req.method === 'PUT' && req.headers.origin) {
      let allowed = false;
      try { allowed = new URL(req.headers.origin).host === req.headers.host; } catch {}
      if (!allowed) { json(res, 403, { error: 'Недопустимый источник запроса.' }); return; }
    }
    try {
      const { readDraftNotes, saveDraftNotes } = require('./lib/lesson-notes-schema.js');
      const notes = req.method === 'GET' ? readDraftNotes(notesDraft[1], user.id, database)
        : saveDraftNotes(notesDraft[1], user.id, await readJsonBody(req), database);
      json(res, 200, notes);
    } catch (error) { json(res, error.statusCode || 400, { error: error.message }); }
    return;
  }

  if (req.method === 'GET' && LEGAL_PAGES.has(pathname)) {
    serveStatic(`${pathname}.html`, res);
    return;
  }

  if (['GET', 'HEAD'].includes(req.method) && (pathname === '/games/numbers/' || pathname === '/games/numbers')) {
    serveStatic('/assets/games/numbers/index.html', res);
    return;
  }

  if (req.method === 'GET' && (pathname === '/login' || pathname === '/login.html')) {
    if (getAuthenticatedUser(req, database)) {
      redirect(res, '/app');
      return;
    }
    serveStatic('/login.html', res);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { error: error.message || 'Некорректный запрос.' });
      return;
    }

    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!validEmail(email) || !password) {
      json(res, 400, { error: 'Укажите корректные email и пароль.' });
      return;
    }

    const login = await loginWithPassword(email, password, database);
    if (!login) {
      json(res, 401, { error: 'Неверный email или пароль.' });
      return;
    }
    const { user, session } = login;
    json(res, 200, { user }, {
      'Set-Cookie': sessionCookie(session.token, session.expiresAt),
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/password-reset/request') {
    const body = await readJsonBody(req).catch(() => null);
    const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
    if (!validEmail(email)) {
      json(res, 400, { error: 'Укажите корректный email.' });
      return;
    }
    if (rejectRateLimit(res, codeMailLimiter.retryAfter(`reset:${clientIp(req)}`))) return;

    // Finish the same response for every address before looking up the account.
    const requestToken = createToken();
    res.once('finish', () => {
      deliverResetCode(email, requestToken).catch(error => console.error('Cannot start password reset:', error.code));
    });
    json(res, 202, { requestToken, resendAfter: RESEND_SECONDS });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/password-reset/verify') {
    if (rejectRateLimit(res, resetVerifyLimiter.retryAfter(clientIp(req)))) return;
    const body = await readJsonBody(req).catch(() => null);
    const code = readEmailCode(body, res);
    if (!code) return;
    const resetToken = verifyResetCode(body.requestToken, code, database);
    if (!resetToken) {
      json(res, 400, { error: 'Код неверный или устарел. Проверьте последнее письмо или запросите новый код.' });
      return;
    }
    json(res, 200, { resetToken });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/password-reset/complete') {
    const body = await readJsonBody(req).catch(() => null);
    if (!validNewPassword(body?.newPassword, res)) return;
    const user = await completePasswordReset(body.resetToken, body.newPassword, database);
    if (!user) {
      json(res, 410, { error: 'Начните восстановление пароля заново.' });
      return;
    }
    disconnectTeacher(user.id).catch(error => console.error('Cannot disconnect teacher:', error.status || error.code));
    sendPasswordChanged(user.email).catch(error => console.error('Cannot send password change notification:', error.code));
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/register') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { error: error.message || 'Некорректный запрос.' });
      return;
    }

    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const email = normalizeEmail(body.email);
    const password = body.password;

    if (!displayName || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
      json(res, 400, { error: `Имя должно содержать от 1 до ${MAX_DISPLAY_NAME_LENGTH} символов.` });
      return;
    }
    if (!validEmail(email)) {
      json(res, 400, { error: 'Укажите корректный email.' });
      return;
    }
    if (!validNewPassword(password, res)) return;
    if (body.termsAccepted !== true) {
      json(res, 400, { error: 'Необходимо принять условия регистрации.' });
      return;
    }
    if (findUserByEmail(email, database)) {
      json(res, 409, { error: 'Аккаунт с таким email уже существует.' });
      return;
    }
    if (rejectEarlyResend(res, secondsUntilResend(findPendingRegistration(email, database)))) return;

    const code = createEmailCode();
    const passwordHash = await hashPassword(password);
    if (!(await sendCodeLimited(req, res, email, code, 'registration'))) return;
    const token = savePendingRegistration({ email, displayName, passwordHash, code }, database);
    json(res, 202, { email, token, resendAfter: RESEND_SECONDS });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/register/resend') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { error: error.message || 'Некорректный запрос.' });
      return;
    }

    const pending = findPendingRegistrationByToken(body.token, database);
    if (!pending) return sendCodeError(res, 'missing');
    if (rejectEarlyResend(res, secondsUntilResend(pending))) return;

    const code = createEmailCode();
    if (!(await sendCodeLimited(req, res, pending.email, code, 'registration'))) return;
    renewRegistrationCode(body.token, code, database);
    json(res, 200, { resendAfter: RESEND_SECONDS });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/register/verify') {
    const body = await readJsonBody(req).catch(() => null);
    const code = readEmailCode(body, res);
    if (!code) return;
    const result = confirmRegistration(body.token, code, database);
    if (result.error) return sendCodeError(res, result.error);

    const session = createSession(result.user.id, database);
    json(res, 201, { user: result.user }, {
      'Set-Cookie': sessionCookie(session.token, session.expiresAt),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/auth/yandex') {
    const config = yandexConfig();
    if (!config) {
      console.error('Yandex login is not configured: set YANDEX_CLIENT_ID, YANDEX_CLIENT_SECRET, YANDEX_REDIRECT_URI.');
      redirect(res, '/login?error=yandex_failed');
      return;
    }
    const state = crypto.randomBytes(24).toString('base64url');
    const next = safeNextPath(requestUrl.searchParams.get('next'));
    redirect(res, yandexAuthorizeUrl(config, state), {
      'Set-Cookie': yandexStateCookie(state, next),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/auth/yandex/callback') {
    const { state: expectedState, next } = getYandexState(req);
    const fail = reason => redirect(res, `/login?error=${reason}`, { 'Set-Cookie': clearYandexStateCookie() });
    const code = requestUrl.searchParams.get('code');
    if (!expectedState || requestUrl.searchParams.get('state') !== expectedState) return fail('yandex_failed');
    if (!code) return fail(requestUrl.searchParams.get('error') === 'access_denied' ? 'yandex_denied' : 'yandex_failed');

    let profile;
    try {
      profile = await fetchYandexProfile(yandexConfig(), code);
    } catch (error) {
      console.error('Cannot sign in with Yandex:', error);
      return fail('yandex_failed');
    }
    const email = normalizeEmail(profile.email);
    if (!validEmail(email)) return fail('yandex_no_email');

    const storedUser = findOrCreateYandexUser({
      id: profile.id,
      email,
      displayName: profile.displayName.slice(0, MAX_DISPLAY_NAME_LENGTH) || email.split('@')[0],
    }, database);
    if (!storedUser) return fail('yandex_conflict');
    if (storedUser.status !== 'active') return fail('account_blocked');

    const session = createSession(storedUser.id, database);
    redirect(res, safeNextPath(next), {
      'Set-Cookie': [sessionCookie(session.token, session.expiresAt), clearYandexStateCookie()],
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      json(res, 401, { error: 'Требуется вход в кабинет преподавателя.' });
      return;
    }
    json(res, 200, { user });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    deleteSession(getSessionToken(req), database);
    res.writeHead(204, {
      'Cache-Control': 'no-store',
      'Set-Cookie': clearSessionCookie(),
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && (pathname === '/app' || pathname === '/dashboard.html')) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect('/app'));
      return;
    }
    await serveAppPage('home', res, { user });
    return;
  }

  if (req.method === 'GET' && (pathname === '/lesson-drafts' || pathname === '/lesson-drafts/')) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect('/lesson-drafts'));
      return;
    }
    if (user.role !== 'admin') {
      json(res, 403, { error: 'Раздел доступен только администратору.' });
      return;
    }
    await serveAppPage('lessonDrafts', res, { user });
    return;
  }

  if (req.method === 'GET' && (pathname === '/lesson-templates' || pathname === '/lesson-templates/')) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect('/lesson-templates'));
      return;
    }
    if (user.role !== 'admin') {
      json(res, 403, { error: 'Раздел доступен только администратору.' });
      return;
    }
    await serveAppPage('lessonTemplates', res, { user });
    return;
  }

  const templateEditorPage = pathname.match(/^\/lesson-templates\/([^/]+)$/);
  if (req.method === 'GET' && templateEditorPage) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect(pathname));
      return;
    }
    if (user.role !== 'admin') {
      json(res, 403, { error: 'Раздел доступен только администратору.' });
      return;
    }
    if (!findLessonTemplate(getLessonIdFromPath(pathname, '/lesson-templates/'), database)) {
      json(res, 404, { error: 'Шаблон не найден.' });
      return;
    }
    serveStatic('/lesson-template-editor.html', res);
    return;
  }

  if (req.method === 'GET' && (pathname === '/settings' || pathname === '/settings/')) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect('/settings'));
      return;
    }
    await serveAppPage('settings', res, { user });
    return;
  }

  if (req.method === 'POST' && (pathname === '/api/profile/email/request' || pathname === '/api/profile/email/verify')) {
    const body = await readJsonBody(req).catch(() => null);
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    if (user.role !== 'teacher') {
      json(res, 403, { error: 'Подтверждение почты доступно преподавателям.' });
      return;
    }
    if (user.emailVerified) {
      json(res, 409, { error: 'Почта уже подтверждена.' });
      return;
    }

    if (!body) {
      json(res, 400, { error: 'Некорректный запрос.' });
      return;
    }

    if (pathname === '/api/profile/email/request') {
      const code = createEmailCode();
      const { token, retryAfter } = startEmailVerification(user, code, database);
      if (rejectEarlyResend(res, retryAfter)) return;
      if (!(await sendCodeLimited(req, res, user.email, code, 'profile'))) {
        deleteEmailVerification(user.id, token, database);
        return;
      }
      json(res, 202, { token, resendAfter: RESEND_SECONDS });
      return;
    }

    const code = readEmailCode(body, res);
    if (!code) return;
    const result = confirmEmail(user, body.token, code, database);
    if (result.error) return sendCodeError(res, result.error);
    json(res, 200, result);
    return;
  }

  if (req.method === 'PATCH' && pathname === '/api/profile') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    try {
      json(res, 200, { user: updateProfile(user.id, await readJsonBody(req), database) });
    } catch (error) {
      json(res, error.statusCode || 400, { error: error.message });
    }
    return;
  }

  if (req.method === 'PUT' && pathname === '/api/profile/avatar') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    try {
      const updatedUser = replaceAvatar(user.id, await readImageBody(req), AVATARS_DIR, database);
      json(res, 200, { user: updatedUser });
    } catch (error) {
      if (!error.statusCode) console.error('Cannot update avatar:', error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось сохранить аватарку.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/payments/promo') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    if (user.role !== 'teacher') {
      json(res, 403, { error: 'Оплата подписки доступна только преподавателю.' });
      return;
    }
    const retryAfter = promoCheckLimiter.retryAfter(user.id);
    if (rejectRateLimit(res, retryAfter, 'Слишком много проверок промокода. Попробуйте через несколько минут.')) return;
    const body = await readJsonBody(req).catch(() => null);
    try {
      const pricing = previewPromoCode({ planId: body?.planId, promoCode: body?.promoCode });
      json(res, 200, pricing);
    } catch (error) {
      if (error.statusCode) {
        json(res, error.statusCode, { error: error.message });
        return;
      }
      throw error;
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/payments/checkout') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    if (user.role !== 'teacher') {
      json(res, 403, { error: 'Оплата подписки доступна только преподавателю.' });
      return;
    }
    const config = robokassaConfig();
    if (!config) {
      json(res, 503, { error: 'Оплата временно недоступна.' });
      return;
    }
    const body = await readJsonBody(req).catch(() => null);
    if (body?.promoCode != null && body?.promoCode !== '') {
      const retryAfter = promoCheckLimiter.retryAfter(user.id);
      if (rejectRateLimit(res, retryAfter, 'Слишком много проверок промокода. Попробуйте через несколько минут.')) return;
    }
    let payment;
    try {
      payment = createPayment({ userId: user.id, planId: body?.planId, promoCode: body?.promoCode }, database);
    } catch (error) {
      if (error.statusCode) {
        json(res, error.statusCode, { error: error.message });
        return;
      }
      throw error;
    }
    const fields = buildPaymentFormFields(config, payment, findTariffPlan(payment.planId), user.email);
    json(res, 201, { paymentId: payment.id, action: ROBOKASSA_PAYMENT_URL, fields });
    return;
  }

  if ((req.method === 'POST' || req.method === 'GET') && pathname === '/api/payments/robokassa/result') {
    const config = robokassaConfig();
    if (!config) {
      res.writeHead(503, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    const params = await readRobokassaParams(req, requestUrl).catch(() => null);
    const outSum = params?.get('OutSum')?.trim() || '';
    const rawInvId = params?.get('InvId')?.trim() || '';
    const signature = params?.get('SignatureValue')?.trim() || '';
    const invId = parseInvId(rawInvId);
    const paidAmountKopecks = parseOutSumKopecks(outSum);
    if (!outSum || !rawInvId || !signature || invId === null || paidAmountKopecks === null) {
      res.writeHead(400, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (!verifySignature(resultSignature(config, outSum, rawInvId), signature)) {
      console.warn(`Robokassa callback rejected: invalid signature for InvId=${invId}`);
      res.writeHead(403, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    const result = completePayment({ paymentId: invId, paidAmountKopecks }, database);
    if (result.status === 'paid' || result.status === 'already_paid') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`OK${invId}`);
      return;
    }
    if (result.status === 'not_found') {
      console.warn(`Robokassa callback rejected: unknown InvId=${invId}`);
      res.writeHead(404, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    console.warn(`Robokassa callback rejected: amount mismatch for InvId=${invId}`);
    res.writeHead(400, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/payments/robokassa/success') {
    const params = await readRobokassaParams(req, requestUrl).catch(() => new URLSearchParams());
    const invId = parseInvId(params.get('InvId'));
    // SuccessURL is a browser redirect only; subscription activation happens in ResultURL / OpStateExt.
    // 303 converts a cross-site POST from Robokassa into a top-level GET so SameSite=Lax cookies stay attached.
    redirect(
      res,
      invId !== null ? `/settings?tab=subscription&payment=success&invId=${invId}` : '/settings?tab=subscription',
      {},
      303,
    );
    return;
  }

  if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/payments/robokassa/fail') {
    await readRobokassaParams(req, requestUrl).catch(() => null);
    redirect(res, '/settings?tab=subscription&payment=fail', {}, 303);
    return;
  }

  const paymentDetail = pathname.match(/^\/api\/payments\/([^/]+)$/);
  if (req.method === 'GET' && paymentDetail) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const paymentId = parseInvId(paymentDetail[1]);
    if (paymentId === null) {
      json(res, 400, { error: 'Некорректный номер платежа.' });
      return;
    }
    let payment = findUserPayment(paymentId, user.id, database);
    if (!payment) {
      json(res, 404, { error: 'Платёж не найден.' });
      return;
    }
    if (payment.status === 'pending') {
      let config = null;
      try {
        config = robokassaConfig();
      } catch (error) {
        console.warn(`Robokassa OpStateExt check failed for InvId=${payment.id}:`, error.message);
      }
      payment = await reconcilePendingPayment(payment, config);
    }
    const freshUser = findUserById(user.id, database);
    json(res, 200, { payment, tariff: getUserTariff(freshUser) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/notifications') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    json(res, 200, listNotifications(user.id, database));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/notifications/read') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const { subjectKey } = await readJsonBody(req).catch(() => ({}));
    if (typeof subjectKey !== 'string' || !subjectKey) {
      json(res, 400, { error: 'Не указано уведомление.' });
      return;
    }
    markNotificationRead(user.id, subjectKey, database);
    json(res, 200, listNotifications(user.id, database));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/support/messages') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    sendSupportHistory(res, requestUrl, user.id);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/support/messages') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const retryAfter = supportMessageLimiter.retryAfter(user.id);
    if (rejectRateLimit(res, retryAfter, 'Слишком много сообщений. Попробуйте через несколько минут.')) return;
    await saveSupportMessage(req, res, input => postTeacherMessage(user, input, database));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/support/threads') {
    if (!requireAdminAuth(req, res)) return;
    json(res, 200, { threads: listSupportThreads(database) });
    return;
  }

  const supportThread = pathname.match(/^\/api\/support\/threads\/([a-f0-9-]{36})\/messages$/i);
  if (supportThread && ['GET', 'POST'].includes(req.method)) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const teacherId = supportThread[1];
    if (req.method === 'GET') sendSupportHistory(res, requestUrl, teacherId);
    else await saveSupportMessage(req, res, input => postSupportReply(user, teacherId, input, database));
    return;
  }

  const avatarRoute = pathname.match(/^\/api\/avatars\/([^/]+)$/);
  if (req.method === 'GET' && avatarRoute) {
    const absolute = avatarFilePath(avatarRoute[1], AVATARS_DIR);
    if (!absolute) {
      json(res, 404, { error: 'Файл не найден.' });
      return;
    }
    fs.readFile(absolute, (error, data) => {
      if (error) {
        json(res, 404, { error: 'Файл не найден.' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': getContentType(absolute),
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      res.end(data);
    });
    return;
  }

  if (req.method === 'GET' && (pathname === '/video-calls' || pathname === '/video-calls/')) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, loginRedirect('/video-calls'));
      return;
    }
    await serveAppPage('videoCalls', res, { user });
    return;
  }

  const teacherVideoCallPage = pathname.match(/^\/video-calls\/([^/]+)$/);
  if (req.method === 'GET' && teacherVideoCallPage) {
    const user = getAuthenticatedUser(req, database);
    // Teachers sometimes send this address instead of the invite, so the student gets an explanation.
    if (!user) {
      serveStatic('/teacher-link.html', res, 401);
      return;
    }
    let callId = '';
    try { callId = decodeURIComponent(teacherVideoCallPage[1]); } catch (_error) { /* handled below */ }
    const call = findOwnedVideoCall(callId, user.id, database);
    if (!call) {
      json(res, 404, { error: 'Видеозвонок не найден.' });
      return;
    }
    serveStatic('/video-call-room.html', res);
    return;
  }

  const guestVideoCallPage = pathname.match(GUEST_CALL_PAGE);
  if (req.method === 'GET' && guestVideoCallPage) {
    if (!findVideoCallByInviteToken(guestVideoCallPage[1], database)) {
      json(res, 404, { error: 'Ссылка на видеозвонок недействительна.' });
      return;
    }
    serveStatic('/video-call-room.html', res);
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/lesson-drafts/') && pathname.endsWith('/edit')) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const draftId = getLessonIdFromPath(pathname, '/lesson-drafts/', '/edit');
    if (!findLessonDraft(draftId, user.id, database)) {
      json(res, 404, { error: 'Черновик урока не найден.' });
      return;
    }
    serveStatic('/lesson-editor.html', res);
    return;
  }

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    if (getAuthenticatedUser(req, database)) {
      redirect(res, '/app');
      return;
    }
    serveStatic('/index.html', res);
    return;
  }

  if (req.method === 'GET' && pathname === '/library.html') {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      redirect(res, registrationRedirect(pathname));
      return;
    }
    await serveAppPage('library', res, { user });
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/library') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    json(res, 200, { lessons: listLibraryLessons(database, user.role === 'admin' ? user.id : null) });
    return;
  }

  const libraryPage = pathname.match(/^\/library\/([a-z0-9-]+)\/?$/i);
  const libraryDetail = pathname.match(/^\/api\/library\/([a-z0-9-]+)$/i);
  if (req.method === 'GET' && (libraryPage || libraryDetail)) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      if (libraryPage) redirect(res, registrationRedirect(pathname));
      else json(res, 401, { error: 'Войдите для просмотра урока.' });
      return;
    }
    const lesson = findLibraryLesson((libraryPage || libraryDetail)[1], database);
    if (!lesson) { json(res, 404, { error: 'Урок недоступен.' }); return; }
    if (libraryPage) serveLibraryLessonPage(res, user);
    else json(res, 200, { lesson });
    return;
  }

  const libraryAsset = pathname.match(/^\/api\/library\/([a-z0-9-]+)\/assets\/([a-f0-9]{64}\.(?:jpg|png|webp|mp3|wav|m4a|mp4))$/i);
  if (libraryAsset && ['GET', 'HEAD'].includes(req.method)) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    if (!hasLibraryAsset(libraryAsset[1], libraryAsset[2], database, user.id)) { json(res, 404, { error: 'Файл недоступен.' }); return; }
    sendFile(req, res, mediaPath(MEDIA_DIR, libraryAsset[2]), IMMUTABLE_MEDIA);
    return;
  }

  const libraryUnpublish = pathname.match(/^\/api\/library\/([a-z0-9-]+)\/publication$/i);
  if (libraryUnpublish && req.method === 'DELETE') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const body = await readJsonBody(req);
      unpublishLibraryLesson(libraryUnpublish[1], user.id, body?.expectedRevision, database);
      json(res, 200, { ok: true });
    } catch (error) {
      json(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'Не удалось снять урок с публикации.' });
    }
    return;
  }

  const libraryBadge = pathname.match(/^\/api\/library\/([a-z0-9-]+)\/badge$/i);
  if (libraryBadge && req.method === 'PUT') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const body = await readJsonBody(req);
      setLibraryLessonBadge(libraryBadge[1], user.id, body?.badge ?? null, database);
      json(res, 200, { ok: true });
    } catch (error) {
      json(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'Не удалось изменить отметку урока.' });
    }
    return;
  }

  const libraryProgram = pathname.match(/^\/api\/library\/([a-z0-9-]+)\/program$/i);
  if (libraryProgram && req.method === 'PUT') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const lesson = setLibraryLessonProgram(libraryProgram[1], user.id, await readJsonBody(req), database);
      json(res, 200, { lesson });
    } catch (error) {
      json(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'Не удалось изменить урок.' });
    }
    return;
  }

  const publicationRoute = pathname.match(/^\/api\/lesson-drafts\/([a-f0-9-]{36})\/publication$/i);
  if (publicationRoute && ['POST', 'DELETE'].includes(req.method)) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const body = JSON.parse((await readRawBody(req, 7 * 1024 * 1024)).toString('utf8') || '{}');
      const publication = req.method === 'POST'
        ? await publishLesson(publicationRoute[1], user.id, body, database, DRAFT_ASSETS_DIR, MEDIA_DIR)
        : unpublishLesson(publicationRoute[1], user.id, body?.expectedRevision, database);
      json(res, 200, { publication });
    } catch (error) {
      json(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'Не удалось сохранить публикацию.' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/schedule') {
    const user = getAuthenticatedUser(req, database);
    if (!user) { redirect(res, loginRedirect(pathname)); return; }
    await serveAppPage('schedule', res, { user });
    return;
  }

  if (req.method === 'GET' && pathname === '/classes') {
    const user = getAuthenticatedUser(req, database);
    if (!user) { redirect(res, loginRedirect(pathname)); return; }
    await serveAppPage('classes', res, { user });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/classes') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    json(res, 200, { classes: listClasses(user.id, database) });
    return;
  }

  const classDetail = pathname.match(/^\/api\/classes\/([a-f0-9-]{36})$/i);
  if (req.method === 'PATCH' && classDetail) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    try { json(res, 200, { class: updateClass(classDetail[1], await readJsonBody(req), user.id, database) }); }
    catch (error) { json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось сохранить класс.' }); }
    return;
  }
  if (req.method === 'DELETE' && classDetail) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const sessionIds = deleteClass(classDetail[1], user.id, database);
    if (!sessionIds) { json(res, 404, { error: 'Класс не найден.' }); return; }
    sessionIds.forEach(endSessionCall);
    sessionChat.cleanup();
    json(res, 200, { deleted: true });
    return;
  }

  const classHistory = pathname.match(/^\/api\/classes\/([a-f0-9-]{36})\/sessions$/i);
  if (req.method === 'GET' && classHistory) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const sessions = listClassHistory(classHistory[1], user.id, database);
    if (sessions) json(res, 200, { sessions });
    else json(res, 404, { error: 'Класс не найден.' });
    return;
  }

  if (pathname === '/api/sessions' && ['GET', 'POST', 'DELETE'].includes(req.method)) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    if (req.method === 'GET') { json(res, 200, { sessions: listClassSessions(user.id, database) }); return; }
    if (req.method === 'DELETE') {
      const sessionIds = listClassSessions(user.id, database).map(session => session.id);
      const deleted = clearClassSessions(user.id, database);
      sessionIds.forEach(endSessionCall);
      sessionChat.cleanup();
      json(res, 200, { deleted });
      return;
    }
    try {
      const session = createClassSession(await readJsonBody(req), user.id, database, { canSchedule: canScheduleLessons(user) });
      json(res, 201, { session });
    } catch (error) {
      json(res, error.statusCode || 500, {
        error: error.statusCode ? error.message : 'Не удалось запланировать занятие.',
        ...(error.code ? { code: error.code } : {}),
      });
    }
    return;
  }

  const sessionPage = pathname.match(/^\/sessions\/([a-f0-9-]{36})\/?$/i);
  const sessionDetail = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})$/i);
  const studentPage = pathname.match(/^\/sessions\/([a-f0-9-]{36})\/student\/?$/i);
  const liveDetail = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/(live|board)$/i);
  const classInvite = pathname.match(CLASS_INVITE_PAGE);
  const classOverviewApi = pathname.match(CLASS_OVERVIEW_API);
  const classStudentApi = pathname.match(CLASS_STUDENT_API);
  // The invite token alone grants the class, as the class link does, so the overview needs no guest cookie.
  if (req.method === 'GET' && classOverviewApi) {
    try { json(res, 200, classOverview(req, classOverviewApi[1], database)); }
    catch (error) { json(res, error.statusCode || 500, { error: error.message }); }
    return;
  }
  if (req.method === 'POST' && classStudentApi) {
    try { json(res, 200, pickStudent(req, classStudentApi[1], await readJsonBody(req), database)); }
    catch (error) { json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось сохранить имя.' }); }
    return;
  }
  if (req.method === 'GET' && classInvite) {
    try {
      const joined = joinClass(req, classInvite[1], database, classInvite[2]);
      if (joined.cookie) res.setHeader('Set-Cookie', joined.cookie);
      if (joined.sessionId) redirect(res, `/sessions/${joined.sessionId}/student`);
      else serveStatic('/class-home.html', res);
    } catch (error) { json(res, error.statusCode || 500, { error: error.message }); }
    return;
  }
  if (req.method === 'GET' && (studentPage || liveDetail)) {
    const role = studentPage ? 'student' : new URL(req.url, 'http://localhost').searchParams.get('role');
    if (!['teacher', 'student'].includes(role)) { json(res, 400, { error: 'Укажите роль участника.' }); return; }
    const access = authorizeSession(req, (studentPage || liveDetail)[1], database, role);
    const board = liveDetail?.[2].toLowerCase() === 'board';
    if (!access || (board && access.role === 'student' && !isBoardShared(access.sessionId, database))) {
      json(res, 403, { error: 'Откройте действующую ссылку на класс.' });
      return;
    }
    try {
      if (studentPage) serveStatic('/lesson-editor.html', res);
      else if (board) json(res, 200, readBoard(access.sessionId, database));
      else json(res, 200, sessionPayload(access, database));
    } catch (error) { json(res, error.statusCode || 500, { error: error.message }); }
    return;
  }
  const boardImages = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/board\/images$/i);
  if (req.method === 'POST' && boardImages) {
    const access = authorizeSession(req, boardImages[1], database, 'teacher');
    if (!access) { json(res, 403, { error: 'Доску редактирует преподаватель.' }); return; }
    try {
      const name = await saveMedia(MEDIA_DIR, await toWebp((await readImageBody(req)).buffer), 'webp');
      addBoardImage(access.sessionId, name, database);
      json(res, 201, { asset: name });
    } catch (error) { json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось сохранить картинку.' }); }
    return;
  }
  const boardImage = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/board\/images\/([a-f0-9]{64}\.webp)$/);
  if (['GET', 'HEAD'].includes(req.method) && boardImage) {
    const role = new URL(req.url, 'http://localhost').searchParams.get('role');
    const access = ['teacher', 'student'].includes(role) && authorizeSession(req, boardImage[1], database, role);
    if (!access || (role === 'student' && !isBoardShared(access.sessionId, database))) {
      json(res, 403, { error: 'Откройте действующую ссылку на класс.' });
      return;
    }
    if (!hasBoardImage(access.sessionId, boardImage[2], database)) { json(res, 404, { error: 'Файл недоступен.' }); return; }
    sendFile(req, res, mediaPath(MEDIA_DIR, boardImage[2]), IMMUTABLE_MEDIA);
    return;
  }
  // The student enters the session's call with the class cookie, as they enter the lesson itself.
  // An individual class calls peer to peer; a group calls through LiveKit, and only those who have a place in the lesson.
  const sessionCall = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/call$/i);
  if (req.method === 'GET' && sessionCall) {
    const role = new URL(req.url, 'http://localhost').searchParams.get('role');
    const access = ['teacher', 'student'].includes(role) && authorizeSession(req, sessionCall[1], database, role);
    if (!access) { json(res, 403, { error: 'Откройте действующую ссылку на класс.' }); return; }
    const teacherName = findUserById(access.ownerId, database)?.display_name || 'Преподаватель';
    if (access.isGroup) {
      if (!classLiveSignaling.present(access.sessionId, access.identity)) { json(res, 403, { error: 'Звонок откроется, когда вы войдёте в занятие.' }); return; }
      try { json(res, 200, groupCall.join(access, role === 'teacher' ? teacherName : access.name)); }
      catch (error) { json(res, error.statusCode || 500, { error: error.message }); }
      return;
    }
    json(res, 200, {
      iceServers: getIceServers(`${role}-${access.sessionId.slice(0, 8)}`),
      names: { teacher: teacherName, student: findClassSession(access.sessionId, access.ownerId, database).class_name },
    });
    return;
  }
  // Ending the call disconnects everyone; anyone may join again. In a group the teacher also mutes and removes students.
  const sessionCallAction = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/call\/(end|mute|remove)$/i);
  if (req.method === 'POST' && sessionCallAction) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    const [, sessionId, action] = sessionCallAction;
    const access = authorizeSession(req, sessionId, database, 'teacher');
    if (!access) { json(res, 404, { error: 'Занятие не найдено.' }); return; }
    try {
      if (action === 'end') {
        if (access.isGroup) await groupCall.end(sessionId);
        else videoCallSignaling.closeSessionCall(sessionId);
      } else if (!access.isGroup) {
        json(res, 404, { error: 'В этом занятии нет группового звонка.' }); return;
      } else await groupCall[action](sessionId, await readJsonBody(req).catch(() => ({})));
      json(res, 200, { [action === 'end' ? 'ended' : 'done']: true });
    } catch (error) {
      json(res, error.statusCode || 502, { error: error.statusCode ? error.message : 'Сервер звонков не ответил. Попробуйте ещё раз.' });
    }
    return;
  }
  // LiveKit tells who joined or left a group call; only a webhook signed with our key is heard.
  if (req.method === 'POST' && pathname === '/api/livekit/webhook') {
    try {
      groupCall.webhook((await readRawBody(req, 64 * 1024)).toString('utf8'), req.headers.authorization);
      json(res, 200, { received: true });
    } catch (error) { json(res, error.statusCode || 400, { error: error.statusCode ? error.message : 'Некорректное событие.' }); }
    return;
  }
  if (req.method === 'PATCH' && sessionDetail) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    try {
      const session = updateClassSession(sessionDetail[1], await readJsonBody(req), user.id, database);
      // A cancelled session no longer opens, so its call ends as well.
      if (session.status === 'cancelled') endSessionCall(session.id);
      json(res, 200, { session });
    } catch (error) {
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось изменить занятие.' });
    }
    return;
  }
  if (req.method === 'GET' && (sessionPage || sessionDetail)) {
    const user = getAuthenticatedUser(req, database);
    if (!user) {
      if (sessionDetail) json(res, 401, { error: 'Требуется вход в кабинет преподавателя.' });
      else redirect(res, loginRedirect(pathname));
      return;
    }
    const session = findClassSession((sessionPage || sessionDetail)[1], user.id, database);
    if (!session) { json(res, 404, { error: 'Занятие не найдено.' }); return; }
    if (sessionPage) serveStatic('/lesson-editor.html', res);
    else json(res, 200, { session });
    return;
  }

  const sessionAsset = pathname.match(/^\/api\/sessions\/([a-f0-9-]{36})\/assets\/([a-f0-9]{64}\.(?:jpg|png|webp|mp3|wav|m4a|mp4))$/i);
  if (sessionAsset && ['GET', 'HEAD'].includes(req.method)) {
    const user = getAuthenticatedUser(req, database);
    const guest = authorizeSession(req, sessionAsset[1], database, 'student');
    let allowed = Boolean(user) && hasClassSessionAsset(sessionAsset[1], sessionAsset[2], user.id, database);
    if (!allowed && guest) {
      try {
        allowed = guestCanReadAsset(guest, sessionAsset[2], database) && hasClassSessionAsset(sessionAsset[1], sessionAsset[2], guest.ownerId, database);
      } catch {}
    }
    if (!user && !guest) { json(res, 401, { error: 'Требуется доступ к классу.' }); return; }
    if (!allowed) { json(res, 404, { error: 'Файл недоступен.' }); return; }
    sendFile(req, res, mediaPath(MEDIA_DIR, sessionAsset[2]), IMMUTABLE_MEDIA);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/home-content') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    json(res, 200, {
      libraryLessons: listNewLibraryLessons(database),
      hasClasses: Boolean(database.prepare('SELECT 1 FROM classes WHERE owner_id = ? LIMIT 1').get(user.id)),
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/video-calls') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    try {
      const call = createVideoCall({ ownerAdminId: user.id, name: (await readJsonBody(req))?.name }, database);
      json(res, 201, { call: { ...call, presence: videoCallSignaling.presence(call.id) } });
    } catch (error) {
      if (!error.statusCode) console.error('Cannot create video call:', error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось создать комнату.' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/video-calls') {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    json(res, 200, {
      calls: listVideoCalls(user.id, database).map(call => ({ ...call, presence: videoCallSignaling.presence(call.id) })),
    });
    return;
  }

  // Ending a call disconnects both participants; the room and its link stay.
  const videoCallEndRoute = pathname.match(/^\/api\/video-calls\/([^/]+)\/end$/);
  if (req.method === 'POST' && videoCallEndRoute) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    let callId = '';
    try { callId = decodeURIComponent(videoCallEndRoute[1]); } catch (_error) { /* handled below */ }
    if (!findOwnedVideoCall(callId, user.id, database)) {
      json(res, 404, { error: 'Видеозвонок не найден.' });
      return;
    }
    videoCallSignaling.closeRoom(callId);
    json(res, 200, { ended: true });
    return;
  }

  const publicVideoCallApi = pathname.match(/^\/api\/public\/video-calls\/([^/]+)$/);
  if (req.method === 'GET' && publicVideoCallApi) {
    let guestToken = '';
    try { guestToken = decodeURIComponent(publicVideoCallApi[1]); } catch (_error) { /* handled below */ }
    const call = findVideoCallByInviteToken(guestToken, database);
    if (!call) {
      json(res, 404, { error: 'Ссылка на видеозвонок недействительна.' });
      return;
    }
    json(res, 200, { call, iceServers: getIceServers(`guest-${call.id.slice(0, 8)}`) });
    return;
  }

  const ownedVideoCallApi = pathname.match(/^\/api\/video-calls\/([^/]+)$/);
  if (['GET', 'DELETE'].includes(req.method) && ownedVideoCallApi) {
    const user = requireTeacherAuth(req, res);
    if (!user) return;
    let callId = '';
    try { callId = decodeURIComponent(ownedVideoCallApi[1]); } catch (_error) { /* handled below */ }
    if (req.method === 'DELETE') {
      if (!deleteVideoCall(callId, user.id, database)) {
        json(res, 404, { error: 'Видеозвонок не найден.' });
        return;
      }
      videoCallSignaling.closeRoom(callId);
      videoCallChat.cleanup();
      json(res, 200, { deleted: true });
      return;
    }
    const call = findOwnedVideoCall(callId, user.id, database);
    if (!call) {
      json(res, 404, { error: 'Видеозвонок не найден.' });
      return;
    }
    json(res, 200, { call, iceServers: getIceServers(`teacher-${user.id.slice(0, 8)}`) });
    return;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/lesson-draft-assets/')) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const match = pathname.match(/^\/api\/lesson-draft-assets\/([^/]+)\/([^/]+)$/);
    let draftId = '';
    let fileName = '';
    try {
      draftId = match ? decodeURIComponent(match[1]) : '';
      fileName = match ? decodeURIComponent(match[2]) : '';
    } catch (_error) {
      // Invalid encoded path is handled as not found below.
    }
    const absolute = draftAssetPath(draftId, fileName);
    if (!absolute || !findLessonDraft(draftId, user.id, database)) {
      json(res, 404, { error: 'Файл не найден.' });
      return;
    }
    if (absolute.endsWith('.mp4')) { sendFile(req, res, absolute); return; }
    fs.stat(absolute, (statError, stats) => {
      if (statError || !stats.isFile()) {
        json(res, 404, { error: 'Файл не найден.' });
        return;
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': getContentType(absolute),
          'Content-Length': stats.size,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=3600',
        });
        res.end();
        return;
      }
      fs.readFile(absolute, (error, data) => {
        if (error) {
          json(res, 404, { error: 'Файл не найден.' });
          return;
        }
        sendDraftAsset(res, absolute, data, req.headers.range);
      });
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/lesson-templates') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    json(res, 200, { templates: listLessonTemplates(database) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/template-controls') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    json(res, 200, describeControls());
    return;
  }

  // The block catalog's sample of one control, built with its default parameters.
  const templateControlExample = pathname.match(/^\/api\/template-controls\/([A-Za-z]+)\/example$/);
  if (req.method === 'GET' && templateControlExample) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const example = controlExample(templateControlExample[1]);
      if (example) json(res, 200, example);
      else json(res, 404, { error: 'Такого блока нет в каталоге.' });
    } catch (error) {
      console.error('Cannot build control example:', error);
      json(res, 500, { error: 'Не удалось собрать пример блока.' });
    }
    return;
  }

  // The template editor's unsaved definition, built from sample data.
  if (req.method === 'POST' && pathname === '/api/lesson-templates/preview') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const { definition, systemTemplateId } = await readJsonBody(req)
        .catch(error => { throw Object.assign(error, { statusCode: 400 }); });
      json(res, 200, previewLessonTemplate({ definition, systemTemplateId }));
    } catch (error) {
      if (!error.statusCode) console.error('Cannot preview lesson template:', error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось собрать пример урока.' });
    }
    return;
  }

  const lessonTemplateCopy = pathname.match(/^\/api\/lesson-templates\/([^/]+)\/copy$/);
  const lessonTemplateDetail = pathname.match(/^\/api\/lesson-templates\/([^/]+)$/);
  if ((req.method === 'POST' && lessonTemplateCopy)
    || (['GET', 'PATCH', 'DELETE'].includes(req.method) && lessonTemplateDetail)) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const id = decodeURIComponent((lessonTemplateCopy || lessonTemplateDetail)[1]);
      if (req.method === 'GET') {
        const template = findLessonTemplate(id, database);
        if (!template) throw Object.assign(new Error('Шаблон не найден.'), { statusCode: 404 });
        json(res, 200, { template });
        return;
      }
      if (req.method === 'DELETE') {
        deleteLessonTemplate(id, database);
        json(res, 200, { ok: true });
        return;
      }
      const body = await readJsonBody(req).catch(error => { throw Object.assign(error, { statusCode: 400 }); });
      if (req.method === 'POST') {
        json(res, 201, { template: copyLessonTemplate({ id, title: body.title, createdBy: user.id }, database) });
      } else {
        const { revision, title, description, definition } = body;
        json(res, 200, { template: updateLessonTemplate({ id, revision, title, description, definition }, database) });
      }
    } catch (error) {
      if (!error.statusCode) console.error('Cannot change lesson template:', error);
      json(res, error.statusCode || 500, error.statusCode
        ? { error: error.message, ...(error.errors ? { errors: error.errors } : {}) }
        : { error: 'Не удалось изменить шаблон.' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/lesson-drafts') {
    const user = requireAdminAuth(req, res);
    if (!user) return;

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { error: error.message || 'Некорректный запрос.' });
      return;
    }

    const ageGroup = body.ageGroup === undefined ? '12-14' : body.ageGroup;
    const level = body.level === undefined ? 'A2' : body.level;
    const template = typeof body.template === 'string' ? body.template.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : null;
    const synthetic = body.synthetic === true;
    if (body.inputs !== undefined && (!body.inputs || typeof body.inputs !== 'object' || Array.isArray(body.inputs))) {
      json(res, 400, { error: 'Поля урока должны быть объектом.' });
      return;
    }
    if (!isAgeGroup(ageGroup)) {
      json(res, 400, { error: 'Выбрана неизвестная возрастная группа.' });
      return;
    }
    if (!LEVELS.includes(level)) {
      json(res, 400, { error: 'Выбран неизвестный уровень сложности.' });
      return;
    }
    const templateEntry = template ? findLessonTemplate(template, database) : null;
    if (!templateEntry) {
      json(res, 400, { error: 'Выбран неизвестный шаблон урока.' });
      return;
    }
    let inputs;
    try {
      inputs = resolveTemplateInputs(templateEntry.definition, body.inputs);
    } catch (error) {
      json(res, error.statusCode === 400 ? 400 : 500, { error: error.message || 'Не удалось разобрать поля урока.' });
      return;
    }
    const { topic } = inputs;
    if (!model || !LESSON_MODEL_OPTIONS[model]) {
      json(res, 400, { error: 'Выбрана неизвестная модель генерации.' });
      return;
    }
    if (body.synthetic !== undefined && typeof body.synthetic !== 'boolean') {
      json(res, 400, { error: 'Режим синтетического урока должен быть логическим значением.' });
      return;
    }
    if (!synthetic && !process.env.OPENROUTER_API_KEY) {
      json(res, 503, { error: 'Нейрогенерация временно недоступна: OPENROUTER_API_KEY не настроен.' });
      return;
    }

    try {
      let draft;
      let pendingDraft;
      let lesson;
      database.exec('BEGIN IMMEDIATE');
      try {
        lesson = synthetic
          ? createExampleLesson(templateEntry.definition, topic, { ageGroup, level })
          : createGenerationSkeleton(templateEntry.definition, topic, { ageGroup, level, model });
        lesson.meta.ageGroup = ageGroup;
        lesson.meta.level = level;
        pendingDraft = createLessonDraft({
          ownerAdminId: user.id,
          topic,
          inputs,
          ageGroup,
          level,
          template,
          templateSnapshot: templateEntry.definition,
          content: synthetic ? undefined : lesson,
        }, database);
        createLessonGeneration({
          draftId: pendingDraft.id,
          mode: synthetic ? 'synthetic' : 'ai',
          model: synthetic ? null : model,
        }, database);
        if (synthetic) {
          completeLessonDraft(pendingDraft.id, user.id, lesson, database);
          completeLessonGeneration({
            draftId: pendingDraft.id,
            reasoning: 'Синтетический урок создан по локальному шаблону без обращения к нейросети.',
            output: JSON.stringify(lesson, null, 2),
            usage: { cost: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0 },
          }, database);
          lessonImageGenerator.initialize(pendingDraft.id, lesson);
        }
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
      draft = findLessonDraft(pendingDraft.id, user.id, database);
      json(res, 201, { draft, lessonUrl: `/lesson-drafts/${encodeURIComponent(draft.id)}/edit` });
      if (synthetic) {
        lessonImageGenerator.enqueue(draft.id, user.id);
      } else {
        setImmediate(() => {
          runAiLessonGeneration({
            draftId: draft.id,
            ownerAdminId: user.id,
            inputs,
            ageGroup,
            level,
            templateDefinition: templateEntry.definition,
            model,
            skeleton: lesson,
          });
        });
      }
    } catch (error) {
      console.error('Cannot create lesson draft:', error);
      json(res, 500, { error: 'Не удалось создать черновик урока.' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/lesson-drafts') {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    json(res, 200, { drafts: listLessonDrafts(user.id, database) });
    return;
  }

  const lessonGenerationRetry = pathname.match(/^\/api\/lesson-drafts\/([^/]+)\/retry$/);
  if (req.method === 'POST' && lessonGenerationRetry) {
    const user = requireAdminAuth(req, res);
    if (!user) return;

    let draftId = '';
    try {
      draftId = decodeURIComponent(lessonGenerationRetry[1]);
      const draft = findLessonDraft(draftId, user.id, database);
      if (!draft) {
        json(res, 404, { error: 'Черновик урока не найден.' });
        return;
      }
      const generation = findLessonGeneration(draftId, database);
      if (!generation) {
        json(res, 404, { error: 'Журнал генерации не найден.' });
        return;
      }
      const model = typeof generation.model === 'string' ? generation.model.trim() : '';
      if (!model) {
        json(res, 409, { error: 'В журнале генерации не сохранена модель.' });
        return;
      }

      const templateDefinition = findLessonDraftTemplate(draftId, user.id, database);
      const skeleton = draft.content || createGenerationSkeleton(templateDefinition, draft.topic, {
        ageGroup: draft.ageGroup,
        level: draft.level,
        model,
      });
      const recovery = recoverLessonGeneration(generation.output, skeleton, createGenerationPlan(templateDefinition, {
        inputs: draft.inputs,
        ageGroup: draft.ageGroup,
        level: draft.level,
      }));
      if (!recovery.complete && !process.env.OPENROUTER_API_KEY) {
        json(res, 503, { error: 'Нейрогенерация временно недоступна: OPENROUTER_API_KEY не настроен.' });
        return;
      }

      database.exec('BEGIN IMMEDIATE');
      try {
        retryLessonDraft(draftId, user.id, database);
        retryLessonGeneration({ draftId, output: recovery.validOutput }, database);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }

      const retriedDraft = findLessonDraft(draftId, user.id, database);
      json(res, 202, { draft: retriedDraft });
      setImmediate(() => {
        runAiLessonGeneration({
          draftId,
          ownerAdminId: user.id,
          inputs: draft.inputs,
          ageGroup: draft.ageGroup,
          level: draft.level,
          templateDefinition,
          model,
          skeleton,
          recoveredSections: recovery.recoveredSections,
          initialOutput: recovery.validOutput,
          initialUsage: {
            cost: generation.costUsd,
            promptTokens: generation.promptTokens,
            completionTokens: generation.completionTokens,
            reasoningTokens: generation.reasoningTokens,
          },
        });
      });
    } catch (error) {
      json(res, error.statusCode || 500, {
        error: error.message || 'Не удалось повторить генерацию.',
      });
    }
    return;
  }

  if (req.method === 'GET'
    && /^\/api\/lesson-drafts\/[^/]+\/generation-stream$/.test(pathname)) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const draftId = getLessonIdFromPath(pathname, '/api/lesson-drafts/', '/generation-stream');
    const draft = findLessonDraft(draftId, user.id, database);
    if (!draft) {
      json(res, 404, { error: 'Черновик урока не найден.' });
      return;
    }
    const generation = findLessonGeneration(draftId, database);
    if (!generation) {
      json(res, 404, { error: 'Журнал генерации не найден.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    writeGenerationEvent(res, 'snapshot', publicGenerationSnapshot(generation));
    if (generation.status !== 'running') {
      writeGenerationEvent(res, generation.status === 'completed' ? 'done' : 'generation-error', {
        status: generation.status,
        message: generation.errorMessage,
        costUsd: generation.costUsd,
      });
      res.end();
      return;
    }
    if (!generationSubscribers.has(draftId)) generationSubscribers.set(draftId, new Set());
    generationSubscribers.get(draftId).add(res);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': heartbeat\n\n');
    }, 15000);
    req.on('close', () => {
      clearInterval(heartbeat);
      const subscribers = generationSubscribers.get(draftId);
      subscribers?.delete(res);
      if (subscribers?.size === 0) generationSubscribers.delete(draftId);
    });
    return;
  }

  const imageGenerationAction = pathname.match(
    /^\/api\/lesson-drafts\/([^/]+)\/image-generation\/(start|stop)$/,
  );
  if (req.method === 'POST' && imageGenerationAction) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    let draftId = '';
    try {
      draftId = decodeURIComponent(imageGenerationAction[1]);
      const action = imageGenerationAction[2];
      const draft = action === 'start'
        ? lessonImageGenerator.restart(draftId, user.id)
        : lessonImageGenerator.stop(draftId, user.id);
      json(res, 202, { draft });
    } catch (error) {
      json(res, error.statusCode || 500, {
        error: error.message || 'Не удалось изменить генерацию изображений.',
      });
    }
    return;
  }

  const videoQuestionsRoute = pathname.match(/^\/api\/lesson-drafts\/([a-f0-9-]{36})\/video-player\/([a-z0-9-]+)\/questions$/i);
  if (req.method === 'PUT' && videoQuestionsRoute) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    try {
      const body = await readJsonBody(req);
      const draft = updateVideoPlayerQuestions({ id: videoQuestionsRoute[1], ownerAdminId: user.id,
        componentId: videoQuestionsRoute[2], questions: body?.questions, expectedVideoSrc: body?.expectedVideoSrc }, database);
      json(res, 200, { draft });
    } catch (error) { json(res, error.statusCode || 500, { error: error.message }); }
    return;
  }

  if ((req.method === 'PUT' || req.method === 'DELETE') && pathname.startsWith('/api/lesson-drafts/')) {
    const videoRoute = pathname.match(/^\/api\/lesson-drafts\/([a-f0-9-]{36})\/video-player\/([a-z0-9-]+)\/video$/i);
    if (videoRoute) {
      const user = requireAdminAuth(req, res);
      if (!user) return;
      let newFile;
      try {
        const identity = { id: videoRoute[1], ownerAdminId: user.id, componentId: videoRoute[2] };
        updateVideoPlayerVideo(identity, database); // Authorize before receiving bytes.
        let videoSrc = null, durationMs;
        if (req.method === 'PUT') {
          const fileName = `${crypto.randomUUID()}.mp4`;
          newFile = draftAssetPath(identity.id, fileName);
          fs.mkdirSync(path.dirname(newFile), { recursive: true });
          ({ durationMs } = await receiveVideo(req, newFile));
          videoSrc = `/api/lesson-draft-assets/${identity.id}/${fileName}`;
        }
        const result = updateVideoPlayerVideo({ ...identity, videoSrc, durationMs }, database);
        const previous = assetFileFromUrl(result.previousVideoSrc);
        if (previous) fs.rmSync(previous, { force: true });
        json(res, 200, { draft: result.draft });
      } catch (error) {
        if (newFile) fs.rmSync(newFile, { force: true });
        json(res, error.statusCode || 500, { error: error.message });
      }
      return;
    }

    const audioPlayerAudioRoute = getAudioPlayerAudioRouteParams(pathname);
    if (audioPlayerAudioRoute) {
      const user = requireAdminAuth(req, res);
      if (!user) return;
      let newFile = null;
      try {
        if (!/^[a-f0-9-]{36}$/i.test(audioPlayerAudioRoute.draftId)) {
          const error = new Error('Некорректный идентификатор черновика.');
          error.statusCode = 400;
          throw error;
        }
        let audioSrc = null;
        if (req.method === 'PUT') {
          const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
          const audioType = DRAFT_AUDIO_TYPES[contentType];
          if (!audioType) {
            const error = new Error('Разрешены только MP3, WAV и M4A.');
            error.statusCode = 415;
            throw error;
          }
          const buffer = await readRawBody(req, MAX_DRAFT_AUDIO_BYTES);
          if (!buffer.length || !audioType.matches(buffer)) {
            const error = new Error('Содержимое файла не соответствует формату аудио.');
            error.statusCode = 415;
            throw error;
          }
          const fileName = `${crypto.randomUUID()}${audioType.extension}`;
          newFile = draftAssetPath(audioPlayerAudioRoute.draftId, fileName);
          if (!newFile) throw new Error('Некорректный путь аудио.');
          fs.mkdirSync(path.dirname(newFile), { recursive: true });
          const temporaryFile = `${newFile}.tmp-${crypto.randomUUID()}`;
          fs.writeFileSync(temporaryFile, buffer, { flag: 'wx' });
          fs.renameSync(temporaryFile, newFile);
          audioSrc = `/api/lesson-draft-assets/${encodeURIComponent(audioPlayerAudioRoute.draftId)}/${encodeURIComponent(fileName)}`;
        }
        const result = updateAudioPlayerAudio({
          id: audioPlayerAudioRoute.draftId,
          ownerAdminId: user.id,
          componentId: audioPlayerAudioRoute.componentId,
          audioSrc,
        }, database);
        const previousFile = assetFileFromUrl(result.previousAudioSrc);
        if (previousFile && previousFile !== newFile) fs.rmSync(previousFile, { force: true });
        json(res, 200, { draft: result.draft });
      } catch (error) {
        if (newFile) fs.rmSync(newFile, { force: true });
        json(res, error.statusCode || 500, { error: error.message || 'Не удалось сохранить аудио.' });
      }
      return;
    }

    const thisOrThatImageRoute = getThisOrThatImageRouteParams(pathname);
    const itemImageRoute = getItemImageRouteParams(pathname);
    const illustratedTextPanelImageRoute = getIllustratedTextPanelImageRouteParams(pathname);
    const textReadingImageRoute = getTextReadingImageRouteParams(pathname);
    const imageRoute = thisOrThatImageRoute || itemImageRoute || illustratedTextPanelImageRoute || textReadingImageRoute;
    if (imageRoute) {
      const user = requireAdminAuth(req, res);
      if (!user) return;
      let newFile = null;
      try {
        if (!/^[a-f0-9-]{36}$/i.test(imageRoute.draftId)) {
          const error = new Error('Некорректный идентификатор черновика.');
          error.statusCode = 400;
          throw error;
        }
        let imageSrc = null;
        if (req.method === 'PUT') {
          const image = await toWebp((await readImageBody(req)).buffer);
          const fileName = `${crypto.randomUUID()}.webp`;
          newFile = draftAssetPath(imageRoute.draftId, fileName);
          if (!newFile) throw new Error('Некорректный путь изображения.');
          fs.mkdirSync(path.dirname(newFile), { recursive: true });
          const temporaryFile = `${newFile}.tmp-${crypto.randomUUID()}`;
          fs.writeFileSync(temporaryFile, image, { flag: 'wx' });
          fs.renameSync(temporaryFile, newFile);
          imageSrc = `/api/lesson-draft-assets/${encodeURIComponent(imageRoute.draftId)}/${encodeURIComponent(fileName)}`;
        }
        let result;
        if (thisOrThatImageRoute) {
          result = updateThisOrThatImage({
            id: imageRoute.draftId,
            ownerAdminId: user.id,
            componentId: imageRoute.componentId,
            itemId: imageRoute.itemId,
            optionId: imageRoute.optionId,
            imageSrc,
          }, database);
        } else if (itemImageRoute) {
          result = updateItemImage({
            id: imageRoute.draftId,
            ownerAdminId: user.id,
            componentType: imageRoute.componentType,
            componentId: imageRoute.componentId,
            itemId: imageRoute.itemId,
            imageSrc,
          }, database);
        } else {
          if (textReadingImageRoute) {
            result = updateTextReadingImage({
              id: imageRoute.draftId,
              ownerAdminId: user.id,
              componentId: imageRoute.componentId,
              side: imageRoute.side,
              imageSrc,
            }, database);
          } else {
          result = updateIllustratedTextPanelImage({
            id: imageRoute.draftId,
            ownerAdminId: user.id,
            panelId: imageRoute.panelId,
            side: imageRoute.side,
            imageSrc,
          }, database);
          }
        }
        // Only files no slot shows any more: one picture can stand in several slots.
        for (const src of result.unusedImageSrcs) {
          const unusedFile = assetFileFromUrl(src);
          if (unusedFile && unusedFile !== newFile) fs.rmSync(unusedFile, { force: true });
        }
        json(res, 200, { draft: result.draft });
      } catch (error) {
        if (newFile) fs.rmSync(newFile, { force: true });
        json(res, error.statusCode || 500, { error: error.message || 'Не удалось сохранить изображение.' });
      }
      return;
    }
  }

  if (req.method === 'PATCH' && pathname.startsWith('/api/lesson-drafts/')) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const teacherNoteRoute = getTeacherNoteRouteParams(pathname);
    const taskPromptRoute = getTaskPromptRouteParams(pathname);
    const markdownCardRoute = getMarkdownCardRouteParams(pathname);
    const fillInBlanksRoute = getFillInBlanksRouteParams(pathname);
    const dragWordsInTextRoute = getDragWordsInTextRouteParams(pathname);
    const dropdownChoiceRoute = getDropdownChoiceRouteParams(pathname);
    const sentenceBuilderRoute = getSentenceBuilderRouteParams(pathname);
    const sentenceMatchingRoute = getSentenceMatchingRouteParams(pathname);
    const categorySortRoute = getCategorySortRouteParams(pathname);
    const lineOrderRoute = getLineOrderRouteParams(pathname);
    const taskCardsRoute = getTaskCardsRouteParams(pathname);
    const sentenceCorrectionRoute = getSentenceCorrectionRouteParams(pathname);
    const gapFillRoute = getGapFillRouteParams(pathname);
    const oddOneOutRoute = getOddOneOutRouteParams(pathname);
    const factOrMythRoute = getFactOrMythRouteParams(pathname);
    const multipleChoiceRoute = getMultipleChoiceRouteParams(pathname);
    const checkboxChoiceRoute = getCheckboxChoiceRouteParams(pathname);
    const personalizedQuestionsRoute = getPersonalizedQuestionsRouteParams(pathname);
    const describeAndGuessRoute = getDescribeAndGuessRouteParams(pathname);
    const howToPlayRoute = getHowToPlayRouteParams(pathname);
    const guidedRoleCardsRoute = getGuidedRoleCardsRouteParams(pathname);
    const speakingSupportRoute = getSpeakingSupportRouteParams(pathname);
    const threeTwoOneRoute = getThreeTwoOneRouteParams(pathname);
    const selfAssessmentRoute = getSelfAssessmentRouteParams(pathname);
    const embeddedActivityRoute = getEmbeddedActivityRouteParams(pathname);
    const homeworkWritingRoute = getHomeworkWritingRouteParams(pathname);
    const textPanelRoute = getTextPanelRouteParams(pathname);
    const illustratedTextPanelRoute = getIllustratedTextPanelRouteParams(pathname);
    const guidedCommunicationCardsRoute = getGuidedCommunicationCardsRouteParams(pathname);
    const messageThreadRoute = getMessageThreadRouteParams(pathname);
    const storyCardsRoute = getStoryCardsRouteParams(pathname);
    const textReadingRoute = getTextReadingRouteParams(pathname);
    const audioPlayerRoute = getAudioPlayerRouteParams(pathname);
    const miniSituationRoute = getMiniSituationRouteParams(pathname);
    if ((!teacherNoteRoute || !teacherNoteRoute.draftId || !teacherNoteRoute.noteId)
      && (!taskPromptRoute || !taskPromptRoute.draftId || !taskPromptRoute.promptId)
      && (!markdownCardRoute || !markdownCardRoute.draftId || !markdownCardRoute.componentId)
      && (!fillInBlanksRoute || !fillInBlanksRoute.draftId || !fillInBlanksRoute.componentId)
      && (!dragWordsInTextRoute || !dragWordsInTextRoute.draftId || !dragWordsInTextRoute.componentId)
      && (!dropdownChoiceRoute || !dropdownChoiceRoute.draftId || !dropdownChoiceRoute.componentId)
      && (!sentenceBuilderRoute || !sentenceBuilderRoute.draftId || !sentenceBuilderRoute.componentId)
      && (!sentenceMatchingRoute || !sentenceMatchingRoute.draftId || !sentenceMatchingRoute.componentId)
      && (!categorySortRoute || !categorySortRoute.draftId || !categorySortRoute.componentId)
      && (!lineOrderRoute || !lineOrderRoute.draftId || !lineOrderRoute.componentId)
      && (!taskCardsRoute || !taskCardsRoute.draftId || !taskCardsRoute.componentId)
      && (!sentenceCorrectionRoute || !sentenceCorrectionRoute.draftId || !sentenceCorrectionRoute.componentId)
      && (!gapFillRoute || !gapFillRoute.draftId || !gapFillRoute.componentId)
      && (!oddOneOutRoute || !oddOneOutRoute.draftId || !oddOneOutRoute.componentId)
      && (!factOrMythRoute || !factOrMythRoute.draftId || !factOrMythRoute.componentId)
      && (!multipleChoiceRoute || !multipleChoiceRoute.draftId || !multipleChoiceRoute.componentId)
      && (!checkboxChoiceRoute || !checkboxChoiceRoute.draftId || !checkboxChoiceRoute.componentId)
      && (!personalizedQuestionsRoute || !personalizedQuestionsRoute.draftId || !personalizedQuestionsRoute.componentId)
      && (!describeAndGuessRoute || !describeAndGuessRoute.draftId || !describeAndGuessRoute.componentId)
      && (!howToPlayRoute || !howToPlayRoute.draftId || !howToPlayRoute.componentId)
      && (!guidedRoleCardsRoute || !guidedRoleCardsRoute.draftId || !guidedRoleCardsRoute.componentId)
      && (!speakingSupportRoute || !speakingSupportRoute.draftId || !speakingSupportRoute.componentId)
      && (!threeTwoOneRoute || !threeTwoOneRoute.draftId || !threeTwoOneRoute.componentId)
      && (!selfAssessmentRoute || !selfAssessmentRoute.draftId || !selfAssessmentRoute.componentId)
      && !embeddedActivityRoute
      && (!homeworkWritingRoute || !homeworkWritingRoute.draftId || !homeworkWritingRoute.componentId)
      && (!textPanelRoute || !textPanelRoute.draftId || !textPanelRoute.panelId)
      && (!illustratedTextPanelRoute || !illustratedTextPanelRoute.draftId || !illustratedTextPanelRoute.panelId)
      && (!guidedCommunicationCardsRoute || !guidedCommunicationCardsRoute.draftId || !guidedCommunicationCardsRoute.componentId)
      && !messageThreadRoute
      && (!storyCardsRoute || !storyCardsRoute.draftId || !storyCardsRoute.componentId)
      && (!textReadingRoute || !textReadingRoute.draftId || !textReadingRoute.componentId)
      && (!audioPlayerRoute || !audioPlayerRoute.draftId || !audioPlayerRoute.componentId)
      && (!miniSituationRoute || !miniSituationRoute.draftId || !miniSituationRoute.componentId)) {
      json(res, 404, { error: 'Редактируемый компонент не найден.' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { error: error.message || 'Некорректный запрос.' });
      return;
    }

    try {
      let draft;
      if (teacherNoteRoute) {
        draft = updateTeacherNote({
          id: teacherNoteRoute.draftId,
          ownerAdminId: user.id,
          noteId: teacherNoteRoute.noteId,
          text: body.text,
          retainedBlockIds: body.retainedBlockIds,
          blocks: body.blocks,
          addedBlocks: body.addedBlocks,
        }, database);
      } else if (taskPromptRoute) {
        draft = updateTaskPrompt({
          id: taskPromptRoute.draftId,
          ownerAdminId: user.id,
          promptId: taskPromptRoute.promptId,
          title: body.title,
          text: body.text,
          support: body.support,
        }, database);
      } else if (markdownCardRoute) {
        draft = updateMarkdownCard({
          id: markdownCardRoute.draftId,
          ownerAdminId: user.id,
          componentId: markdownCardRoute.componentId,
          title: body.title,
          text: body.text,
          sections: body.sections,
          icon: body.icon,
          accentColor: body.accentColor,
          studentVisibility: body.studentVisibility,
        }, database);
      } else if (fillInBlanksRoute) {
        draft = updateFillInBlanks({
          id: fillInBlanksRoute.draftId,
          ownerAdminId: user.id,
          componentId: fillInBlanksRoute.componentId,
          items: body.items,
        }, database);
      } else if (dragWordsInTextRoute) {
        draft = updateDragWordsInText({
          id: dragWordsInTextRoute.draftId,
          ownerAdminId: user.id,
          componentId: dragWordsInTextRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          words: body.words,
          text: body.text,
        }, database);
      } else if (dropdownChoiceRoute) {
        draft = updateDropdownChoice({
          id: dropdownChoiceRoute.draftId,
          ownerAdminId: user.id,
          componentId: dropdownChoiceRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          text: body.text,
          choices: body.choices,
        }, database);
      } else if (sentenceBuilderRoute) {
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || Object.keys(body).some(key => !['title', 'instruction', 'items', 'hintsEnabled', 'completionText'].includes(key))) {
          throw Object.assign(new Error('Некорректные поля Sentence Builder.'), { statusCode: 400 });
        }
        draft = updateSentenceBuilder({
          id: sentenceBuilderRoute.draftId, ownerAdminId: user.id,
          componentId: sentenceBuilderRoute.componentId,
          title: body.title, instruction: body.instruction, items: body.items,
          hintsEnabled: body.hintsEnabled, completionText: body.completionText,
        }, database);
      } else if (sentenceMatchingRoute) {
        draft = updateSentenceMatching({
          id: sentenceMatchingRoute.draftId, ownerAdminId: user.id,
          componentId: sentenceMatchingRoute.componentId,
          title: body.title, instruction: body.instruction, items: body.items,
        }, database);
      } else if (categorySortRoute) {
        draft = updateCategorySort({
          id: categorySortRoute.draftId, ownerAdminId: user.id,
          componentId: categorySortRoute.componentId,
          title: body.title, instruction: body.instruction, categories: body.categories, items: body.items,
        }, database);
      } else if (lineOrderRoute) {
        draft = updateLineOrder({
          id: lineOrderRoute.draftId, ownerAdminId: user.id,
          componentId: lineOrderRoute.componentId,
          title: body.title, instruction: body.instruction, speakers: body.speakers, lines: body.lines,
        }, database);
      } else if (taskCardsRoute) {
        draft = updateTaskCards({
          id: taskCardsRoute.draftId, ownerAdminId: user.id,
          componentId: taskCardsRoute.componentId,
          instruction: body.instruction, items: body.items, help: body.help,
        }, database);
      } else if (sentenceCorrectionRoute) {
        draft = updateSentenceCorrection({
          id: sentenceCorrectionRoute.draftId, ownerAdminId: user.id,
          componentId: sentenceCorrectionRoute.componentId,
          title: body.title, instruction: body.instruction, items: body.items,
        }, database);
      } else if (gapFillRoute) {
        draft = updateGapFill({
          id: gapFillRoute.draftId,
          ownerAdminId: user.id,
          componentId: gapFillRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          text: body.text,
          gaps: body.gaps,
        }, database);
      } else if (multipleChoiceRoute) {
        draft = updateMultipleChoice({
          id: multipleChoiceRoute.draftId,
          ownerAdminId: user.id,
          componentId: multipleChoiceRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
        }, database);
      } else if (oddOneOutRoute) {
        draft = updateOddOneOut({
          id: oddOneOutRoute.draftId,
          ownerAdminId: user.id,
          componentId: oddOneOutRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
        }, database);
      } else if (factOrMythRoute) {
        draft = updateFactOrMyth({
          id: factOrMythRoute.draftId,
          ownerAdminId: user.id,
          componentId: factOrMythRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
        }, database);
      } else if (checkboxChoiceRoute) {
        draft = updateCheckboxChoice({
          id: checkboxChoiceRoute.draftId,
          ownerAdminId: user.id,
          componentId: checkboxChoiceRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
        }, database);
      } else if (personalizedQuestionsRoute) {
        draft = updatePersonalizedQuestions({
          id: personalizedQuestionsRoute.draftId,
          ownerAdminId: user.id,
          componentId: personalizedQuestionsRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
        }, database);
      } else if (describeAndGuessRoute) {
        draft = updateDescribeAndGuess({
          id: describeAndGuessRoute.draftId,
          ownerAdminId: user.id,
          componentId: describeAndGuessRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          items: body.items,
          howToPlay: body.howToPlay,
        }, database);
      } else if (howToPlayRoute) {
        draft = updateHowToPlay({
          id: howToPlayRoute.draftId,
          ownerAdminId: user.id,
          componentId: howToPlayRoute.componentId,
          title: body.title,
          steps: body.steps,
          tip: body.tip,
        }, database);
      } else if (guidedRoleCardsRoute) {
        draft = updateGuidedRoleCards({
          id: guidedRoleCardsRoute.draftId,
          ownerAdminId: user.id,
          componentId: guidedRoleCardsRoute.componentId,
          roles: body.roles,
        }, database);
      } else if (speakingSupportRoute) {
        draft = updateSpeakingSupport({
          id: speakingSupportRoute.draftId,
          ownerAdminId: user.id,
          componentId: speakingSupportRoute.componentId,
          title: body.title,
          sections: body.sections,
        }, database);
      } else if (threeTwoOneRoute) {
        draft = updateThreeTwoOne({
          id: threeTwoOneRoute.draftId,
          ownerAdminId: user.id,
          componentId: threeTwoOneRoute.componentId,
          steps: body.steps,
        }, database);
      } else if (selfAssessmentRoute) {
        draft = updateSelfAssessment({
          id: selfAssessmentRoute.draftId,
          ownerAdminId: user.id,
          componentId: selfAssessmentRoute.componentId,
          title: body.title,
        }, database);
      } else if (embeddedActivityRoute) {
        draft = updateEmbeddedActivity({
          id: embeddedActivityRoute.draftId,
          ownerAdminId: user.id,
          componentId: embeddedActivityRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          src: body.src,
          aspectRatio: body.aspectRatio,
        }, database);
      } else if (homeworkWritingRoute) {
        draft = updateHomeworkWriting({
          id: homeworkWritingRoute.draftId,
          ownerAdminId: user.id,
          componentId: homeworkWritingRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          task: body.task,
          minWords: body.minWords,
          maxWords: body.maxWords,
        }, database);
      } else if (textPanelRoute) {
        draft = updateTextPanel({
          id: textPanelRoute.draftId,
          ownerAdminId: user.id,
          panelId: textPanelRoute.panelId,
          text: body.text,
          backgroundColor: body.backgroundColor,
          accentColor: body.accentColor,
          showBorder: body.showBorder,
        }, database);
      } else if (guidedCommunicationCardsRoute) {
        draft = updateGuidedCommunicationCards({ id: guidedCommunicationCardsRoute.draftId, ownerAdminId: user.id,
          componentId: guidedCommunicationCardsRoute.componentId, items: body.items }, database);
      } else if (messageThreadRoute) {
        draft = updateMessageThread({ id: messageThreadRoute.draftId, ownerAdminId: user.id,
          componentId: messageThreadRoute.componentId, title: body.title, people: body.people, messages: body.messages }, database);
      } else if (storyCardsRoute) {
        draft = updateStoryCards({ id: storyCardsRoute.draftId, ownerAdminId: user.id,
          componentId: storyCardsRoute.componentId, title: body.title, items: body.items }, database);
      } else if (textReadingRoute) {
        draft = updateTextReading({
          id: textReadingRoute.draftId,
          ownerAdminId: user.id,
          componentId: textReadingRoute.componentId,
          title: body.title,
          subtitle: body.subtitle,
          text: body.text,
        }, database);
      } else if (audioPlayerRoute) {
        draft = updateAudioPlayer({
          id: audioPlayerRoute.draftId,
          ownerAdminId: user.id,
          componentId: audioPlayerRoute.componentId,
          title: body.title,
          script: body.script,
        }, database);
      } else if (miniSituationRoute) {
        draft = updateMiniSituation({
          id: miniSituationRoute.draftId,
          ownerAdminId: user.id,
          componentId: miniSituationRoute.componentId,
          title: body.title,
          instruction: body.instruction,
          sentenceCount: body.sentenceCount,
        }, database);
      } else {
        draft = updateIllustratedTextPanel({
          id: illustratedTextPanelRoute.draftId,
          ownerAdminId: user.id,
          panelId: illustratedTextPanelRoute.panelId,
          text: body.text,
          backgroundColor: body.backgroundColor,
          label: body.label,
        }, database);
      }
      json(res, 200, { draft });
    } catch (error) {
      json(res, error.statusCode || 500, { error: error.message || 'Не удалось сохранить компонент.' });
    }
    return;
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/lesson-drafts/')) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const draftId = getLessonIdFromPath(pathname, '/api/lesson-drafts/');
    try {
      lessonImageGenerator.remove(draftId);
      deleteLessonDraft(draftId, user.id, database);
      generationControllers.get(draftId)?.abort();
      finishGenerationStreams(draftId, 'generation-error', {
        status: 'failed', message: 'Черновик и его журнал были удалены.', costUsd: null,
      });
      if (/^[a-f0-9-]{36}$/i.test(draftId)) {
        fs.rmSync(path.join(DRAFT_ASSETS_DIR, draftId), { recursive: true, force: true });
      }
      json(res, 200, { ok: true });
    } catch (error) {
      json(res, error.statusCode || 500, { error: error.message || 'Не удалось удалить черновик.' });
    }
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/api/lesson-drafts/')) {
    const user = requireAdminAuth(req, res);
    if (!user) return;
    const draftId = getLessonIdFromPath(pathname, '/api/lesson-drafts/');
    const draft = findLessonDraft(draftId, user.id, database);
    if (!draft) {
      json(res, 404, { error: 'Черновик урока не найден.' });
      return;
    }
    json(res, 200, { draft });
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/assets/')) {
    // Browsers stream video in byte ranges (Safari refuses to play without them), which serveStatic does not do.
    const video = path.join(ROOT, safePathname(pathname.slice(1)));
    if (video.startsWith(path.join(ROOT, 'assets', 'video', path.sep))) { sendFile(req, res, video); return; }
    serveStatic(pathname, res);
    return;
  }

  if (req.method === 'GET') {
    json(res, 404, { error: 'Not found' });
    return;
  }

  json(res, 405, { error: 'Method not allowed' });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(error => {
    console.error('Unhandled request error:', req.method, req.url, error);
    if (!res.headersSent) json(res, 500, { error: 'Внутренняя ошибка сервера.' });
    else res.destroy();
  });
});

videoCallSignaling = createVideoCallSignaling({ server, database, attachUpgrade: false,
  onSessionPresence: (sessionId, presence) => classLiveSignaling.broadcast(sessionId, { type: 'call-presence', ...presence }) });
const videoCallChat = require('./lib/video-call-chat.js').createVideoCallChat({
  database, broadcast: (callId, payload) => videoCallSignaling.broadcast(callId, payload),
});
const classLiveSignaling = createClassLiveSignaling({ database,
  callPresence: access => access.isGroup ? groupCall.presence(access.sessionId) : videoCallSignaling.sessionPresence(access.sessionId) });
const groupCall = createGroupCall({ livekit: createLiveKit(), broadcast: (sessionId, payload) => classLiveSignaling.broadcast(sessionId, payload) });
// A session's call, of either kind, ends with the session.
function endSessionCall(sessionId) {
  videoCallSignaling.closeSessionCall(sessionId);
  groupCall.end(sessionId).catch(error => console.error('Group call end:', error.message));
}
const sessionChat = require('./lib/session-chat.js').createSessionChat({
  database, broadcast: (sessionId, payload) => classLiveSignaling.broadcast(sessionId, payload),
  present: (sessionId, identity) => classLiveSignaling.present(sessionId, identity),
});
const notesSignaling = require('./lib/lesson-notes-signaling.js').createNotesSignaling({ database });
server.on('upgrade', (req, socket, head) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; }
  catch { socket.destroy(); return; }
  if (pathname.startsWith('/ws/notes/')) notesSignaling.handleUpgrade(req, socket, head);
  else if (pathname.startsWith('/ws/sessions/')) classLiveSignaling.handleUpgrade(req, socket, head);
  else videoCallSignaling.handleUpgrade(req, socket, head);
});

server.listen(PORT, HOST, () => {
  console.log(`EasyClass server running on http://${HOST}:${PORT}`);
});
setInterval(reconcileRecentPendingPayments, PAYMENT_RECONCILE_INTERVAL_MS).unref();
