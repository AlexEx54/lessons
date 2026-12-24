(() => {
  'use strict';
  // The editor of a lesson, shared by the drafts (draft-editor.js) and by a teacher's own lessons
  // (my-lesson-editor.js). Each page opens it with the place its lesson is kept in.

  // Exercises whose key card the server rebuilds from their answers.
  const ANSWER_KEY_TYPES = ['oddOneOut', 'factOrMyth', 'sentenceCorrection'];

  // Where the server keeps the pictures of a component: the name of its type in the address and the path
  // to one picture, made of the ids the component passes after its own.
  const itemPicture = itemId => ['items', itemId];
  const sidePicture = side => ['pictures', side];
  const PICTURES = {
    thisOrThat: { segment: 'this-or-that', path: (itemId, optionId) => ['items', itemId, 'options', optionId] },
    matchWords: { segment: 'match-words', path: itemPicture },
    anagrams: { segment: 'anagrams', path: itemPicture },
    fastWords: { segment: 'fast-words', path: itemPicture },
    illustratedTextPanel: { segment: 'illustrated-text-panels', path: sidePicture },
    textReading: { segment: 'text-readings', path: sidePicture },
  };

  const byId = id => document.getElementById(id);
  const toast = byId('lesson-toast');
  let toastTimer;

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('lesson-toast--visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('lesson-toast--visible'), 2600);
  }

  function showError(message) {
    byId('lesson-loading').hidden = true;
    byId('lesson-content').hidden = true;
    byId('lesson-error').hidden = false;
    byId('lesson-error-message').textContent = message;
  }

  // api         the address of the lesson; the changes are saved under it (lib/lesson-edit-routes.js)
  // read        takes the lesson { content, … } out of an answer of the server
  // isEditable  whether the lesson may be changed now
  // acceptsVideo  whether a video may be uploaded or taken away
  // onLoad      is given the loaded lesson to set up the rest of the page
  function open({ api, read, isEditable = () => true, acceptsVideo = true, onLoad }) {
    const state = { lesson: null, editable: false, activeIndex: 0, dirtyComponents: new Set() };
    const address = (...parts) => [api, ...parts.map(encodeURIComponent)].join('/');
    const whenEditable = action => (state.editable ? action : undefined);

    const componentOptions = {
      teacherNote: () => formOptions('teacherNote'),
      taskPrompt: () => formOptions('taskPrompt'),
      thisOrThat: () => pictureOptions('thisOrThat'),
      matchWords: () => ({ ...pictureOptions('matchWords'), viewerRole: 'teacher' }),
      anagrams: () => pictureOptions('anagrams'),
      fastWords: () => ({ ...pictureOptions('fastWords'), viewerRole: 'teacher' }),
      dropdownChoice: () => formOptions('dropdownChoice'),
      gapFill: () => formOptions('gapFill'),
      sentenceMatching: () => ({ viewerRole: 'teacher', ...formOptions('sentenceMatching') }),
      categorySort: () => ({ viewerRole: 'teacher', ...formOptions('categorySort') }),
      lineOrder: () => formOptions('lineOrder'),
      taskCards: () => formOptions('taskCards'),
      sentenceBuilder: () => ({ viewerRole: 'teacher', ...formOptions('sentenceBuilder') }),
      sentenceCorrection: () => formOptions('sentenceCorrection'),
      fillInBlanks: () => ({ viewerRole: 'teacher', ...formOptions('fillInBlanks') }),
      dragWordsInText: () => formOptions('dragWordsInText'),
      personalizedQuestions: () => formOptions('personalizedQuestions'),
      describeAndGuess: () => formOptions('describeAndGuess'),
      howToPlay: () => formOptions('howToPlay'),
      guidedRoleCards: () => ({ viewerRole: 'teacher', ...formOptions('guidedRoleCards') }),
      speakingSupport: () => formOptions('speakingSupport'),
      threeTwoOne: () => formOptions('threeTwoOne'),
      selfAssessment: () => formOptions('selfAssessment'),
      embeddedActivity: () => formOptions('embeddedActivity'),
      homeworkWriting: () => formOptions('homeworkWriting'),
      textPanel: () => ({ ...formOptions('textPanel'), onMessage: showToast }),
      illustratedTextPanel: () => ({ ...formOptions('illustratedTextPanel'), ...pictureOptions('illustratedTextPanel') }),
      miniSituation: () => {
        const panel = pictureOptions('illustratedTextPanel');
        return {
          ...formOptions('miniSituation'),
          onSituationSave: formOptions('illustratedTextPanel').onSave,
          onSituationUpload: panel.onUpload,
          onSituationDelete: panel.onDelete,
          onMessage: showToast,
        };
      },
      multipleChoice: () => ({ viewerRole: 'teacher', ...formOptions('multipleChoice') }),
      oddOneOut: () => ({ viewerRole: 'teacher', ...formOptions('oddOneOut') }),
      factOrMyth: () => ({ viewerRole: 'teacher', ...formOptions('factOrMyth') }),
      checkboxChoice: () => ({ viewerRole: 'teacher', ...formOptions('checkboxChoice') }),
      guidedCommunicationCards: () => formOptions('guidedCommunicationCards'),
      messageThread: () => ({
        ...formOptions('messageThread'),
        // Voice messages are audio players with their own recording and transcript.
        componentOptions: child => componentOptions[child.type]?.() || {},
      }),
      storyCards: () => formOptions('storyCards'),
      textReading: () => ({ ...formOptions('textReading'), ...pictureOptions('textReading') }),
      videoPlayer: () => ({
        viewerRole: 'teacher',
        onSaveQuestions: whenEditable(saveVideoQuestions),
        onDirtyChange: trackDirty,
        onUpload: acceptsVideo ? whenEditable((file, id) => saveVideo('PUT', id, file)) : undefined,
        onDelete: acceptsVideo ? whenEditable(id => saveVideo('DELETE', id)) : undefined,
      }),
      audioPlayer: () => ({
        ...formOptions('audioPlayer'),
        onUpload: whenEditable((file, id) => saveAudio('PUT', id, file)),
        onDelete: whenEditable(id => saveAudio('DELETE', id)),
        onMessage: showToast,
      }),
      markdownCard: () => ({ viewerRole: 'teacher', studentVisible: false, ...formOptions('markdownCard') }),
      cardRow: () => ({ viewerRole: 'teacher', studentVisible: false, ...formOptions('markdownCard') }),
    };

    const { render, renderStageContent, redrawComponent, formatTime } = window.LessonView.create({
      state,
      componentOptions: component => {
        const options = componentOptions[component.type]?.() || {};
        // Linked answer keys are edited through their exercise to avoid two sources of truth.
        if (component.type === 'markdownCard' && component.id.endsWith('-answer-key')) {
          const exerciseId = component.id.slice(0, -'-answer-key'.length);
          if (ANSWER_KEY_TYPES.some(type => findComponent(state.lesson, type, exerciseId))) options.onSave = undefined;
        }
        return options;
      },
      beforeSelect: () => {
        if (state.dirtyComponents.size === 0) return true;
        if (!window.confirm('Есть несохранённые изменения. Отменить их и перейти к другой стадии?')) return false;
        state.dirtyComponents.clear();
        return true;
      },
    });

    // The one way to find a block: the common walk also finds the blocks inside others (a panel in a
    // miniSituation, cards in a cardRow), because components register their slots in ComponentTree.
    function findComponent(lesson, type, componentId) {
      const [match] = window.ComponentTree.findComponentMatches(lesson?.stages || [], type, componentId);
      return match || null;
    }

    // Asks the server and takes over the lesson it answers with.
    async function request(url, options, failure) {
      // A fetch that never reached the server fails with a technical message.
      const response = await fetch(url, options).catch(() => { throw new Error(failure); });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || failure);
      const lesson = read(payload);
      if (!lesson?.content?.stages?.length) throw new Error('В уроке пока нет стадий.');
      state.lesson = lesson.content;
      state.editable = isEditable(lesson);
      return lesson;
    }

    // Saves a change of one block and returns the block as the server keeps it.
    async function save(type, componentId, url, { method, body, contentType, failure }) {
      await request(url, { method, body, headers: contentType ? { 'Content-Type': contentType } : undefined }, failure);
      const saved = findComponent(state.lesson, type, componentId);
      if (!saved) throw new Error('Сохранённый блок не найден в уроке.');
      return saved;
    }

    const saveJson = (type, componentId, url, method, value, failure) => save(type, componentId, url,
      { method, body: JSON.stringify(value), contentType: 'application/json', failure });
    const saveFile = (type, componentId, url, method, file, failure) => save(type, componentId, url,
      { method, body: file, contentType: file?.type, failure });

    // The block shows its own state, the toast says how the saving ended.
    async function announced(saving, message) {
      try {
        const saved = await saving;
        showToast(message);
        return saved;
      } catch (error) {
        showToast(error.message);
        throw error;
      }
    }

    function pictureOptions(type) {
      const { segment, path } = PICTURES[type];
      const savePicture = (method, componentId, place, file) => announced(
        saveFile(type, componentId, address(segment, componentId, ...path(...place), 'image'), method, file, 'Не удалось сохранить изображение.'),
        method === 'DELETE' ? 'Изображение удалено.' : 'Изображение сохранено.',
      );
      return {
        onUpload: whenEditable((file, componentId, ...place) => savePicture('PUT', componentId, place, file)),
        onDelete: whenEditable((componentId, ...place) => savePicture('DELETE', componentId, place)),
        onMessage: showToast,
      };
    }

    function saveAudio(method, componentId, file) {
      return announced(
        saveFile('audioPlayer', componentId, address('audio-player', componentId, 'audio'), method, file, 'Не удалось сохранить аудио.'),
        method === 'DELETE' ? 'Аудио удалено.' : 'Аудио сохранено.',
      );
    }

    // The player tells about its video and questions itself.
    function saveVideo(method, componentId, file) {
      return saveFile('videoPlayer', componentId, address('video-player', componentId, 'video'), method, file, 'Не удалось сохранить видео.');
    }

    function saveVideoQuestions(questions, componentId, expectedVideoSrc) {
      return saveJson('videoPlayer', componentId, address('video-player', componentId, 'questions'), 'PUT',
        { questions, expectedVideoSrc }, 'Не удалось сохранить вопросы.');
    }

    // Saves the form of any block listed in lib/lesson-component-edits.js.
    async function saveComponent(type, changes, componentId) {
      const saved = await announced(
        saveJson(type, componentId, address('components', type, componentId), 'PATCH', changes, 'Не удалось сохранить изменения.'),
        'Изменения сохранены.',
      );
      // The block repaints itself; its key card is another component.
      if (ANSWER_KEY_TYPES.includes(type)) redrawComponent(findComponent(state.lesson, 'markdownCard', `${componentId}-answer-key`));
      return saved;
    }

    function trackDirty(dirty, componentId) {
      if (dirty) state.dirtyComponents.add(componentId);
      else state.dirtyComponents.delete(componentId);
    }

    // Options that open the form of a block saved by saveComponent.
    function formOptions(type) {
      return {
        onSave: whenEditable((changes, componentId) => saveComponent(type, changes, componentId)),
        onDirtyChange: trackDirty,
        onError: showToast,
      };
    }

    // Applies a change made outside the forms; change(content) says whether it changed anything.
    // Drawn anew, a stage starts its games and answers over, so an open form keeps the old look.
    function changeContent(change) {
      if (change(state.lesson) && state.dirtyComponents.size === 0) renderStageContent(state.lesson.stages[state.activeIndex]);
    }

    async function load() {
      try {
        const lesson = await request(api, { cache: 'no-store' }, 'Не удалось загрузить урок.');
        render(lesson.content);
        window.LessonNotes.mount({ mode: 'draft', id: lesson.id, url: address('notes') });
        // There is no second participant here, so reactions only play locally as a preview.
        window.ClassReactions?.create();
        onLoad(lesson);
      } catch (error) {
        showError(error.message);
      }
    }

    const lessonTimer = window.LessonTimer.create({ formatTime });
    window.addEventListener('pagehide', () => lessonTimer.stop());
    window.addEventListener('beforeunload', event => {
      if (state.dirtyComponents.size === 0) return;
      event.preventDefault();
      event.returnValue = '';
    });
    load();

    return {
      changeContent,
      isDirty: () => state.dirtyComponents.size > 0 || window.LessonNotes.isDirty(),
    };
  }

  window.LessonEditor = { open, showToast };
})();
