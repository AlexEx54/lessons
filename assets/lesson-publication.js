(() => {
  'use strict';
  const skills = ['Vocabulary', 'Speaking', 'Listening', 'Watching', 'Writing', 'Grammar'];
  // Grammar, topic and season: chosen on publication and edited later from the library card.
  const PROGRAM_FIELDS = `<label>Грамматика по программе<select name="grammarPoint" required><option value="" disabled>Выберите грамматику</option><option value="none">Без грамматики</option></select>
        <small class="publication-hint" data-grammar-hint hidden></small></label>
      <div class="publication-row"><label>Тема<input name="topic" required maxlength="60" placeholder="Путешествия"></label>
      <label>Сезон<select name="season"><option value="">Не сезонный</option></select></label></div>`;
  let programRequest = null;
  // The program list is static, so it is loaded once per page.
  function loadProgram() {
    programRequest ??= fetch('/assets/lesson-program.json').then(response => {
      if (!response.ok) throw new Error('Не удалось загрузить программу уроков.');
      return response.json();
    }).catch(error => { programRequest = null; throw error; });
    return programRequest;
  }
  async function fillProgramFields(form, lesson) {
    const program = await loadProgram();
    const { grammarPoint, season } = form.elements;
    if (!grammarPoint.querySelector('optgroup')) {
      const levels = [...new Set(program.grammar.map(point => point.level))];
      grammarPoint.append(...levels.map(level => {
        const group = document.createElement('optgroup');
        group.label = level;
        group.append(...program.grammar.filter(point => point.level === level).map(point => new Option(`${point.title} — ${point.hint}`, point.key)));
        return group;
      }));
      season.append(...program.seasons.map(item => new Option(item.label, item.key)));
    }
    // A lesson without a topic predates the program fields, so its grammar is still to be chosen.
    grammarPoint.value = lesson?.grammar_point ?? (lesson?.topic ? 'none' : '');
    form.elements.topic.value = lesson?.topic || '';
    season.value = lesson?.season || '';
  }
  function programInput(form) {
    const { grammarPoint, topic, season } = form.elements;
    return { grammarPoint: grammarPoint.value === 'none' ? null : grammarPoint.value, topic: topic.value, season: season.value || null };
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'publication-dialog';
  dialog.innerHTML = `<form class="publication-form">
    <div class="publication-heading"><h2 id="publication-title">Добавить в библиотеку</h2><button type="button" data-close aria-label="Закрыть">×</button></div>
    <p data-intro>В библиотеке будет сохранена отдельная версия урока. Черновик останется доступен для правок.</p>
    <p data-error role="alert" hidden></p>
    <div data-fields>
      <label data-order hidden>Заказ<select name="order"></select>
        <small class="publication-hint publication-wishes" data-wishes></small></label>
      <label class="publication-check publication-mismatch" data-mismatch hidden><input type="checkbox" name="allowOtherProfile"><span></span></label>
      <label>Название<input name="title" required maxlength="120"></label>
      <label>Краткое описание<textarea name="description" required maxlength="500" rows="3"></textarea></label>
      <p data-profile></p>
      ${PROGRAM_FIELDS}
      <div class="publication-row"><label data-category>Категория<select name="category"><option>General English</option><option>Speaking</option><option>Grammar</option><option>ОГЭ / ЕГЭ</option></select></label>
      <label>Длительность<input name="duration" required maxlength="40" placeholder="45 мин"></label></div>
      <fieldset><legend>Навыки</legend>${skills.map(skill => `<label class="publication-check"><input type="checkbox" name="skills" value="${skill}">${skill}</label>`).join('')}</fieldset>
      <section class="publication-artwork">
        <h3>Обложка урока</h3>
        <p>Создайте картинку в удобном генераторе и загрузите её сюда.</p>
        <div data-prompt-block class="publication-prompt">
          <div class="publication-prompt-heading"><strong>Промпт для генерации</strong><button type="button" data-copy>Скопировать промпт</button></div>
          <textarea data-prompt readonly rows="4" aria-label="Промпт для генерации обложки"></textarea>
          <span data-copy-status role="status"></span>
        </div>
        <div class="publication-drop" data-drop>
          <img class="publication-cover" alt="Предпросмотр обложки урока" data-cover hidden>
          <p data-upload-hint>Перетащите изображение сюда</p>
          <button type="button" data-choose>Выбрать изображение</button>
          <input type="file" name="coverFile" accept="image/png,image/jpeg,image/webp" hidden>
          <small>PNG, JPEG или WebP · до 5 МБ · рекомендуем 16:10</small>
        </div>
      </section>
      <label class="publication-check" data-incomplete hidden><input type="checkbox" name="allowIncompleteImages">Опубликовать без всех иллюстраций</label>
    </div>
    <div class="publication-actions"><button type="button" data-unpublish hidden>Снять с публикации</button><button type="submit" data-submit>Опубликовать</button></div>
    <section data-success class="publication-success" hidden>
      <div class="publication-success-symbol" aria-hidden="true">✦</div>
      <p class="publication-eyebrow"></p>
      <h2 data-success-title tabindex="-1"></h2>
      <p data-success-note></p>
      <article class="publication-success-card"><img data-success-cover alt="Обложка урока"><div><h3 data-success-name></h3><p data-success-profile></p></div></article>
      <a data-success-open class="publication-primary">Открыть урок →</a>
      <button type="button" data-return>Вернуться к редактированию</button>
    </section>
    <a data-open hidden>Открыть урок в библиотеке →</a>
  </form>`;
  dialog.setAttribute('aria-labelledby', 'publication-title');
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const find = selector => dialog.querySelector(selector);
  let draft = null;
  let options = {};
  let trigger = null;
  let busy = false;
  // The orders to choose from when the lesson goes to the teacher who ordered it; null for the library.
  let orders = null;
  let coverUpload = null;
  let currentCover = null;
  function error(message) { find('[data-error]').textContent = message; find('[data-error]').hidden = !message; }
  function lock(value) {
    busy = value;
    form.querySelectorAll('button, input, select, textarea').forEach(element => { element.disabled = value; });
  }
  const chosenOrder = () => orders?.find(order => String(order.id) === form.elements.order.value);
  // A lesson of another level or age is given only after a confirmation, asked again for each order.
  function syncOrder() {
    const order = chosenOrder();
    const differs = Boolean(order) && (order.level !== draft.level || order.age !== draft.ageGroup);
    find('[data-wishes]').textContent = order?.wishes ?? '';
    find('[data-mismatch]').hidden = !differs;
    find('[data-mismatch] span').textContent = differs
      ? `Заказан урок ${order.level}, ${order.ageLabel}, а этот — ${draft.level}, ${draft.ageLabel}. Всё равно отдать` : '';
    form.elements.allowOtherProfile.checked = false;
    form.elements.allowOtherProfile.required = differs;
  }
  form.elements.order.addEventListener('change', syncOrder);
  function showOrders() {
    find('[data-order]').hidden = !orders;
    form.elements.order.required = Boolean(orders);
    find('[data-category]').hidden = Boolean(orders);
    const hint = new Option(orders?.length ? 'Выберите заказ' : 'Открытых заказов нет', '', true, true);
    hint.disabled = true;
    form.elements.order.replaceChildren(hint, ...(orders ?? []).map(order => (
      new Option(`№${order.id} · ${order.teacherName} · ${order.level}, ${order.ageLabel}`, order.id))));
    syncOrder();
  }
  function sync() {
    if (orders) {
      find('#publication-title').textContent = 'Отдать урок учителю';
      find('[data-submit]').textContent = 'Отдать учителю';
      return;
    }
    const publication = draft.publication;
    find('#publication-title').textContent = publication ? 'Публикация урока' : 'Добавить в библиотеку';
    find('[data-submit]').textContent = publication?.is_published ? 'Обновить опубликованную версию' : 'Опубликовать';
    find('[data-unpublish]').hidden = !publication?.is_published;
    find('[data-open]').hidden = !publication?.is_published;
    if (publication) find('[data-open]').href = `/library/${encodeURIComponent(publication.id)}`;
  }
  function hasMissingImages(value) {
    if (!value || typeof value !== 'object') return false;
    if (typeof value.imagePrompt === 'string' && value.imagePrompt.trim() && !value.imageSrc?.trim()) return true;
    return Object.values(value).some(hasMissingImages);
  }
  function close() { if (!busy) dialog.close(); }
  find('[data-close]').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => trigger?.focus());
  find('[data-return]').addEventListener('click', close);
  find('[data-choose]').addEventListener('click', () => form.elements.coverFile.click());
  find('[data-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(find('[data-prompt]').value);
      find('[data-copy-status]').textContent = 'Скопировано!';
    } catch {
      find('[data-prompt]').focus(); find('[data-prompt]').select();
      find('[data-copy-status]').textContent = 'Нажмите Ctrl+C или ⌘C, чтобы скопировать выделенный промпт.';
    }
  });
  async function selectCover(file) {
    if (!file || busy) return;
    error('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { error('Выберите PNG, JPEG или WebP.'); return; }
    if (!file.size || file.size > 5 * 1024 * 1024) { error('Изображение должно быть не больше 5 МБ.'); return; }
    lock(true);
    try {
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
      });
      const preview = new Image(); preview.src = url; await preview.decode();
      coverUpload = { type: file.type, data: url.split(',')[1] };
      find('[data-cover]').src = url; find('[data-cover]').hidden = false;
      find('[data-choose]').textContent = 'Заменить изображение';
      find('[data-upload-hint]').textContent = 'Так обложка будет выглядеть в библиотеке';
    } catch { error('Не удалось прочитать изображение. Выберите другой файл.'); }
    finally { lock(false); form.elements.coverFile.value = ''; }
  }
  form.elements.coverFile.addEventListener('change', () => selectCover(form.elements.coverFile.files[0]));
  const drop = find('[data-drop]');
  drop.addEventListener('dragover', event => { event.preventDefault(); if (!busy) drop.classList.add('is-dragging'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragging'));
  drop.addEventListener('drop', event => { event.preventDefault(); drop.classList.remove('is-dragging'); selectCover(event.dataTransfer.files[0]); });
  const LIBRARY_EYEBROW = 'ЕЩЁ ОДИН УРОК — БОЛЬШЕ ВОЗМОЖНОСТЕЙ';
  const LIBRARY_NOTE = 'Всё готово к новым занятиям. Пусть этот урок станет началом интересного разговора!';
  function showSuccess({ title, eyebrow, note, cover, name, address }) {
    find('[data-fields]').hidden = true;
    find('[data-intro]').hidden = true;
    find('.publication-actions').hidden = true;
    find('[data-open]').hidden = true;
    find('#publication-title').textContent = 'Готово!';
    find('[data-success-title]').textContent = title;
    find('.publication-eyebrow').textContent = eyebrow;
    find('[data-success-note]').textContent = note;
    find('[data-success-cover]').src = cover;
    find('[data-success-name]').textContent = name;
    find('[data-success-profile]').textContent = find('[data-profile]').textContent;
    find('[data-success-open]').hidden = !address;
    if (address) find('[data-success-open]').href = address;
    find('[data-success]').hidden = false;
    dialog.scrollTop = 0;
    find('[data-success-title]').focus();
  }

  async function request(address, method, body) {
    const response = await fetch(address, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Не удалось сохранить урок.');
    return payload;
  }

  // The checks before the lesson leaves the draft: true when the form is ready to be sent.
  function isReady() {
    if (!form.reportValidity()) return false;
    if (coverUpload || currentCover) return true;
    error('Загрузите обложку урока.');
    find('[data-choose]').focus();
    return false;
  }

  function lessonInput() {
    return {
      expectedUpdatedAt: draft.updatedAt,
      title: form.elements.title.value, description: form.elements.description.value, duration: form.elements.duration.value,
      ...programInput(form),
      cover: currentCover, ...(coverUpload ? { coverUpload } : {}),
      skills: [...form.querySelectorAll('[name="skills"]:checked')].map(input => input.value),
      allowIncompleteImages: form.elements.allowIncompleteImages.checked,
    };
  }

  // Runs one saving action of the window at a time and shows why it failed.
  async function run(action) {
    if (busy || !draft) return;
    if (options.isDirty?.()) { error('Сохраните изменения в упражнениях и попробуйте снова.'); return; }
    lock(true); error('');
    try { await action(); }
    catch (err) { error(err.message); }
    finally { lock(false); }
  }

  const publicationUrl = () => `/api/lesson-drafts/${encodeURIComponent(draft.id)}/publication`;

  function publish() {
    if (!isReady()) return;
    const wasPublished = draft.publication?.is_published;
    run(async () => {
      const { publication } = await request(publicationUrl(), 'POST', {
        expectedRevision: draft.publication?.revision || 0, category: form.elements.category.value, ...lessonInput(),
      });
      draft.publication = publication;
      sync();
      showSuccess({
        title: wasPublished ? 'Урок обновлён!' : 'Ваш урок теперь в библиотеке!', eyebrow: LIBRARY_EYEBROW, note: LIBRARY_NOTE,
        cover: publication.cover, name: publication.title, address: `/library/${encodeURIComponent(publication.id)}`,
      });
      options.onChange?.(publication);
    });
  }

  function unpublish() {
    run(async () => {
      const { publication } = await request(publicationUrl(), 'DELETE', { expectedRevision: draft.publication?.revision || 0 });
      draft.publication = publication;
      sync();
      find('[data-intro]').textContent = 'Урок скрыт из библиотеки. Вы можете опубликовать его снова.';
      options.onChange?.(publication);
    });
  }

  function deliver() {
    if (!isReady()) return;
    const order = chosenOrder();
    run(async () => {
      const { delivery } = await request(`/api/lesson-orders/${order.id}/delivery`, 'POST', {
        draftId: draft.id, allowOtherProfile: form.elements.allowOtherProfile.checked, ...lessonInput(),
      });
      showSuccess({
        title: 'Урок у учителя!', eyebrow: `ЗАКАЗ №${order.id} ВЫПОЛНЕН`,
        note: `${delivery.teacherName} увидит урок в «Моих материалах» и уведомление на сайте.${delivery.emailed ? ' Письмо тоже отправляем.' : ''}`,
        cover: find('[data-cover]').src, name: delivery.title, address: null,
      });
    });
  }

  form.addEventListener('submit', event => { event.preventDefault(); if (orders) deliver(); else publish(); });
  find('[data-unpublish]').addEventListener('click', unpublish);
  // Grammar, topic and season of a published lesson, edited from its library card without a new publication.
  const programDialog = document.createElement('dialog');
  programDialog.className = 'publication-dialog publication-dialog--program';
  programDialog.setAttribute('aria-labelledby', 'program-dialog-title');
  programDialog.innerHTML = `<form class="publication-form">
    <div class="publication-heading"><h2 id="program-dialog-title">Грамматика и тема</h2><button type="button" data-close aria-label="Закрыть">×</button></div>
    <p data-lesson></p>
    <p data-error role="alert" hidden></p>
    ${PROGRAM_FIELDS}
    <div class="publication-actions"><button type="button" data-close>Отмена</button><button type="submit" data-submit>Сохранить</button></div>
  </form>`;
  document.body.append(programDialog);
  const programForm = programDialog.querySelector('form');
  let programLesson = null;
  let programSaved = null;
  let programBusy = false;
  function programError(message) {
    const element = programDialog.querySelector('[data-error]');
    element.textContent = message;
    element.hidden = !message;
  }
  function lockProgram(value) {
    programBusy = value;
    programForm.querySelectorAll('button, input, select').forEach(element => { element.disabled = value; });
  }
  programDialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => { if (!programBusy) programDialog.close(); }));
  programDialog.addEventListener('cancel', event => { if (programBusy) event.preventDefault(); });
  programForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (programBusy) return;
    lockProgram(true); programError('');
    try {
      const response = await fetch(`/api/library/${encodeURIComponent(programLesson.id)}/program`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(programInput(programForm)),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось сохранить урок.');
      programSaved = payload.lesson;
      lockProgram(false);
      programDialog.close();
    } catch (err) { programError(err.message); lockProgram(false); }
  });

  window.LessonPublication = {
    loadProgram,
    // Resolves with the saved lesson card, or null when the window is closed without saving.
    editProgram(lesson) {
      if (programDialog.open) return Promise.resolve(null);
      const opener = document.activeElement;
      programLesson = lesson; programSaved = null;
      programForm.reset(); programError('');
      programDialog.querySelector('[data-lesson]').textContent = `${lesson.title} · ${lesson.age_label} · ${lesson.level}`;
      programDialog.showModal(); lockProgram(true);
      fillProgramFields(programForm, lesson)
        .then(() => { lockProgram(false); programForm.elements.grammarPoint.focus(); })
        .catch(err => { programError(err.message); lockProgram(false); programForm.elements.grammarPoint.disabled = true; programDialog.querySelector('[data-submit]').disabled = true; });
      return new Promise(resolve => programDialog.addEventListener('close', () => { opener?.focus(); resolve(programSaved); }, { once: true }));
    },
    // config.forOrder gives the lesson to a teacher who ordered one instead of the library.
    async open(draftId, config = {}) {
      if (dialog.open) return;
      options = config; trigger = document.activeElement; draft = null; orders = null;
      form.reset(); error(''); coverUpload = null; currentCover = null;
      find('[data-success]').hidden = true; find('[data-intro]').hidden = false;
      find('.publication-actions').hidden = false; find('[data-copy-status]').textContent = '';
      find('[data-cover]').hidden = true; find('[data-cover]').removeAttribute('src');
      find('[data-choose]').textContent = 'Выбрать изображение';
      find('[data-upload-hint]').textContent = 'Перетащите изображение сюда'; find('[data-fields]').hidden = true;
      find('[data-open]').hidden = true; find('[data-unpublish]').hidden = true;
      find('[data-intro]').textContent = 'Загружаем данные урока…';
      dialog.showModal(); lock(true);
      try {
        if (options.isDirty?.()) throw new Error('Сохраните изменения в упражнениях и попробуйте снова.');
        const response = await fetch(`/api/lesson-drafts/${encodeURIComponent(draftId)}`, { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Не удалось загрузить черновик.');
        draft = payload.draft;
        if (draft.status !== 'review') throw new Error('Дождитесь завершения генерации урока.');
        if (options.forOrder) {
          const answer = await fetch('/api/lesson-orders/open', { cache: 'no-store' });
          const open = await answer.json();
          if (!answer.ok) throw new Error(open.error || 'Не удалось загрузить заказы.');
          orders = open.orders;
        }
        showOrders();
        const pub = draft.publication;
        const meta = draft.content?.meta || {};
        form.elements.title.value = pub?.title || meta.title || draft.topic;
        form.elements.description.value = pub?.description || meta.description || '';
        form.elements.category.value = pub?.category || 'General English';
        await fillProgramFields(form, pub);
        const grammarHint = draft.inputs?.grammarTopic?.trim();
        find('[data-grammar-hint]').textContent = grammarHint ? `В задании на генерацию: ${grammarHint}` : '';
        find('[data-grammar-hint]').hidden = !grammarHint;
        form.elements.duration.value = pub?.duration || `${meta.durationMinutes || 45} мин`;
        currentCover = pub?.cover || null;
        if (currentCover) { find('[data-cover]').src = currentCover; find('[data-cover]').hidden = false; find('[data-choose]').textContent = 'Заменить изображение'; }
        find('[data-prompt]').value = meta.coverImagePrompt || '';
        find('[data-prompt-block]').hidden = !meta.coverImagePrompt;
        form.querySelectorAll('[name="skills"]').forEach(input => { input.checked = (pub?.skills || ['Vocabulary', 'Speaking']).includes(input.value); });
        find('[data-profile]').textContent = `${draft.ageLabel} · ${draft.level}`;
        find('[data-incomplete]').hidden = !hasMissingImages(draft.content);
        find('[data-fields]').hidden = false;
        find('[data-intro]').textContent = orders
          ? 'У учителя появится своя копия урока. Черновик останется у вас, его можно отдельно добавить в библиотеку.'
          : 'В библиотеке будет сохранена отдельная версия урока. Черновик останется доступен для правок.';
        sync();
      } catch (err) { error(err.message); find('[data-intro]').textContent = ''; }
      finally {
        lock(false);
        if (!draft || draft.status !== 'review') find('[data-submit]').disabled = true;
        if (draft?.status === 'review') form.elements.title.focus();
        else find('[data-close]').focus();
      }
    },
  };
})();
