(function initEmbeddedActivityComponent(root) {
  'use strict';

  const KEBAB_CASE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const COMPONENT_KEYS = ['type', 'id', 'title', 'instruction', 'src', 'aspectRatio'];
  const DEFAULT_ASPECT_RATIO = 4 / 3;
  const MIN_ASPECT_RATIO = 0.25;
  const MAX_ASPECT_RATIO = 4;
  const MAX_SRC_LENGTH = 2000;
  // The frame runs the other site's scripts but cannot navigate the lesson page itself.
  const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';
  const INVALID_SOURCE = 'Вставьте ссылку https://… или код встраивания <iframe>.';

  function singleLine(value) {
    return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  }

  // Any https page is accepted: the frame is sandboxed, and it is put there by an admin or, in their own lesson, by the teacher.
  function httpsUrl(value) {
    if (typeof value !== 'string' || value.length > MAX_SRC_LENGTH) return '';
    let url;
    try {
      url = new URL(value.trim());
    } catch (_error) {
      return '';
    }
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.href : '';
  }

  function validAspectRatio(value) {
    return Number.isFinite(value) && value >= MIN_ASPECT_RATIO && value <= MAX_ASPECT_RATIO;
  }

  // Optional fields are absent when null or empty, so an editor can clear one by sending null.
  function normalizeEmbeddedActivity(data) {
    if (!data || data.type !== 'embeddedActivity' || !KEBAB_CASE.test(String(data.id || ''))) {
      throw new Error('EmbeddedActivity requires type "embeddedActivity" and a kebab-case id.');
    }
    if (Object.keys(data).some(key => !COMPONENT_KEYS.includes(key))) {
      throw new Error('EmbeddedActivity contains unsupported fields.');
    }
    const title = singleLine(data.title);
    if (!title) throw new Error('EmbeddedActivity requires a title.');
    const normalized = { type: 'embeddedActivity', id: data.id, title };
    if (data.instruction != null && typeof data.instruction !== 'string') {
      throw new Error('EmbeddedActivity instruction must be a string.');
    }
    const instruction = singleLine(data.instruction);
    if (instruction) normalized.instruction = instruction;
    if (data.src != null && data.src !== '') {
      const src = httpsUrl(data.src);
      if (!src) throw new Error('EmbeddedActivity src must be an https URL.');
      normalized.src = src;
    }
    if (data.aspectRatio != null) {
      if (!validAspectRatio(data.aspectRatio)) throw new Error('EmbeddedActivity aspectRatio is out of range.');
      normalized.aspectRatio = Math.round(data.aspectRatio * 1000) / 1000;
    }
    return normalized;
  }

  function decodeAttribute(value) {
    return value.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#0*39;/g, "'");
  }

  function iframeAttribute(tag, name) {
    const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
    return match ? decodeAttribute(match[1] ?? match[2] ?? match[3]) : '';
  }

  // The teacher pastes either a link or a site's embed code. Only the frame's src and
  // proportions are kept from the code, never its markup. Throws a message for the editor.
  function parseEmbedSource(text) {
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) return { src: '' };
    if (!/^<|<iframe\b/i.test(value)) {
      const src = httpsUrl(value);
      if (!src) throw new Error(INVALID_SOURCE);
      return { src };
    }
    const tag = /<iframe\b[^>]*>/i.exec(value)?.[0];
    const src = tag ? httpsUrl(iframeAttribute(tag, 'src')) : '';
    if (!src) throw new Error(INVALID_SOURCE);
    const width = Number(/^\s*(\d+)\s*(?:px)?\s*$/i.exec(iframeAttribute(tag, 'width'))?.[1]);
    const height = Number(/^\s*(\d+)\s*(?:px)?\s*$/i.exec(iframeAttribute(tag, 'height'))?.[1]);
    const aspectRatio = width > 0 && height > 0 ? Math.round((width / height) * 1000) / 1000 : NaN;
    return validAspectRatio(aspectRatio) ? { src, aspectRatio } : { src };
  }

  // A known link that opens the site's page instead of its embeddable player.
  function sourceHint(src) {
    let url;
    try {
      url = new URL(src);
    } catch (_error) {
      return '';
    }
    if (/^(?:www\.)?wordwall\.net$/i.test(url.hostname) && /^\/(?:[a-z]{2}\/)?resource\//i.test(url.pathname)) {
      return 'Это ссылка на страницу Wordwall. Для встройки возьмите код в «Поделиться» → «Встроить».';
    }
    return '';
  }

  function svgElement(doc, tag, attributes) {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    return node;
  }

  function puzzleIcon(doc) {
    const svg = svgElement(doc, 'svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    svg.classList.add('embedded-activity__icon');
    svg.append(svgElement(doc, 'path', {
      d: 'M10 4.5a2 2 0 0 1 4 0V6h3.5a.5.5 0 0 1 .5.5V10h1.5a2 2 0 0 1 0 4H18v3.5a.5.5 0 0 1-.5.5H14v-1.5a2 2 0 0 0-4 0V18H6.5a.5.5 0 0 1-.5-.5V14h1.5a2 2 0 0 0 0-4H6V6.5a.5.5 0 0 1 .5-.5H10Z',
    }));
    return svg;
  }

  function plainTextPaste(doc) {
    return (event) => {
      event.preventDefault();
      const plainText = event.clipboardData?.getData('text/plain') || '';
      if (typeof doc.execCommand === 'function') doc.execCommand('insertText', false, plainText);
    };
  }

  function renderEmbeddedActivity(data, options = {}, documentRef = root.document) {
    const settings = options || {};
    const doc = documentRef;
    if (!doc) throw new Error('EmbeddedActivity requires a document.');

    let current = normalizeEmbeddedActivity(data);
    const canEdit = typeof settings.onSave === 'function';
    let editing = false;
    let saving = false;
    let initialSnapshot = '';
    let titleField = null;
    let instructionField = null;
    let sourceField = null;
    let sourceNote = null;

    const component = doc.createElement('section');
    component.className = 'embedded-activity';
    component.dataset.componentId = current.id;

    function editedValues() {
      return {
        title: titleField ? titleField.textContent : current.title,
        instruction: instructionField ? instructionField.textContent : current.instruction || '',
        source: sourceField ? sourceField.value : current.src || '',
      };
    }

    function setDirty(value) {
      if (typeof settings.onDirtyChange === 'function') settings.onDirtyChange(value, current.id);
    }

    function updateSourceNote() {
      if (!sourceNote) return;
      let message = '';
      let error = false;
      try {
        message = sourceHint(parseEmbedSource(sourceField.value).src);
      } catch (parseError) {
        message = parseError.message;
        error = true;
      }
      sourceNote.textContent = message;
      sourceNote.hidden = !message;
      sourceNote.classList.toggle('embedded-activity__note--error', error);
    }

    function onInput() {
      if (!editing) return;
      updateSourceNote();
      setDirty(JSON.stringify(editedValues()) !== initialSnapshot);
    }

    function beginEditing() {
      editing = true;
      initialSnapshot = JSON.stringify(editedValues());
      setDirty(false);
      render();
      sourceField.focus();
    }

    function cancelEditing() {
      if (!editing || saving) return;
      editing = false;
      setDirty(false);
      render();
    }

    async function saveEditing() {
      if (!editing || saving) return;
      const values = editedValues();
      let changes;
      try {
        const source = parseEmbedSource(values.source);
        // A link left as it was keeps the proportions taken from the embed code earlier.
        const aspectRatio = source.aspectRatio ?? (source.src && source.src === current.src ? current.aspectRatio : undefined);
        const next = normalizeEmbeddedActivity({
          type: 'embeddedActivity',
          id: current.id,
          title: values.title,
          instruction: values.instruction,
          src: source.src,
          aspectRatio,
        });
        changes = {
          title: next.title,
          instruction: next.instruction ?? null,
          src: next.src ?? null,
          aspectRatio: next.aspectRatio ?? null,
        };
      } catch (error) {
        const message = error.message === INVALID_SOURCE ? error.message : 'Введите заголовок упражнения.';
        if (typeof settings.onError === 'function') settings.onError(message);
        return;
      }
      saving = true;
      component.classList.add('embedded-activity--saving');
      try {
        const saved = await settings.onSave(changes, current.id);
        current = saved ? normalizeEmbeddedActivity(saved) : normalizeEmbeddedActivity({ ...current, ...changes });
        editing = false;
        setDirty(false);
        render();
      } catch (error) {
        if (typeof settings.onError === 'function') {
          settings.onError(error.message || 'Не удалось сохранить упражнение.');
        }
      } finally {
        saving = false;
        component.classList.remove('embedded-activity--saving');
      }
    }

    function renderHeader() {
      const header = doc.createElement('header');
      header.className = 'embedded-activity__header';
      const heading = doc.createElement('h3');
      heading.textContent = current.title;
      header.append(puzzleIcon(doc), heading);
      if (editing) {
        titleField = heading;
        heading.contentEditable = 'true';
        heading.setAttribute('role', 'textbox');
        heading.setAttribute('aria-label', 'Заголовок упражнения');
        heading.dataset.placeholder = 'Заголовок';
        heading.addEventListener('input', onInput);
        heading.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
        heading.addEventListener('paste', plainTextPaste(doc));
      }
      return header;
    }

    function renderInstruction() {
      if (!editing && !current.instruction) return null;
      const instruction = doc.createElement('p');
      instruction.className = 'embedded-activity__instruction';
      instruction.textContent = current.instruction || '';
      if (editing) {
        instructionField = instruction;
        instruction.contentEditable = 'true';
        instruction.setAttribute('role', 'textbox');
        instruction.setAttribute('aria-label', 'Инструкция к упражнению');
        instruction.dataset.placeholder = 'Инструкция (необязательно)';
        instruction.addEventListener('input', onInput);
        instruction.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
        instruction.addEventListener('paste', plainTextPaste(doc));
      }
      return instruction;
    }

    function renderSourceEditor() {
      const label = doc.createElement('label');
      label.className = 'embedded-activity__source';
      const caption = doc.createElement('span');
      caption.textContent = 'Ссылка или код встраивания';
      sourceField = doc.createElement('textarea');
      sourceField.rows = 3;
      sourceField.spellcheck = false;
      sourceField.placeholder = 'https://… или <iframe src="https://…"></iframe>';
      sourceField.value = current.src || '';
      sourceField.addEventListener('input', onInput);
      sourceNote = doc.createElement('p');
      sourceNote.className = 'embedded-activity__note';
      sourceNote.setAttribute('aria-live', 'polite');
      label.append(caption, sourceField, sourceNote);
      updateSourceNote();
      return label;
    }

    function renderFrame() {
      if (!current.src) {
        const empty = doc.createElement('p');
        empty.className = 'embedded-activity__empty';
        empty.textContent = 'Упражнение пока не добавлено';
        return [empty];
      }
      const frame = doc.createElement('div');
      frame.className = 'embedded-activity__frame';
      frame.style.setProperty('--embedded-activity-ratio', String(current.aspectRatio || DEFAULT_ASPECT_RATIO));
      const iframe = doc.createElement('iframe');
      iframe.src = current.src;
      iframe.title = current.title;
      iframe.setAttribute('sandbox', SANDBOX);
      iframe.setAttribute('allow', 'fullscreen; autoplay');
      iframe.setAttribute('allowfullscreen', '');
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      iframe.setAttribute('loading', 'lazy');
      frame.append(iframe);
      const link = doc.createElement('a');
      link.className = 'embedded-activity__open';
      link.href = current.src;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Открыть в новой вкладке';
      return [frame, link];
    }

    function renderActions() {
      if (editing) {
        const actions = doc.createElement('div');
        actions.className = 'embedded-activity__editor-actions';
        const cancel = doc.createElement('button');
        cancel.type = 'button';
        cancel.textContent = 'Отмена';
        cancel.addEventListener('click', cancelEditing);
        const save = doc.createElement('button');
        save.type = 'button';
        save.className = 'embedded-activity__save';
        save.textContent = 'Сохранить';
        save.addEventListener('click', saveEditing);
        actions.append(cancel, save);
        return actions;
      }
      if (!canEdit) return null;
      const edit = doc.createElement('button');
      edit.type = 'button';
      edit.className = 'embedded-activity__edit';
      edit.textContent = '✎';
      edit.setAttribute('aria-label', 'Редактировать упражнение');
      edit.addEventListener('click', beginEditing);
      return edit;
    }

    function render() {
      titleField = null;
      instructionField = null;
      sourceField = null;
      sourceNote = null;
      component.classList.toggle('embedded-activity--editing', editing);
      const children = [renderHeader(), renderInstruction()];
      if (editing) children.push(renderSourceEditor());
      children.push(...renderFrame(), renderActions());
      component.replaceChildren(...children.filter(Boolean));
    }

    component.addEventListener('keydown', (event) => {
      if (editing && event.key === 'Escape') {
        event.preventDefault();
        cancelEditing();
      }
    });
    render();
    return component;
  }

  const api = {
    DEFAULT_ASPECT_RATIO,
    SANDBOX,
    normalizeEmbeddedActivity,
    parseEmbedSource,
    sourceHint,
    renderEmbeddedActivity,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EmbeddedActivityComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
