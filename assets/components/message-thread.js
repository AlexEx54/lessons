(function initMessageThread(root) {
  'use strict';

  // A chat between two to four people. Any message may be a voice message: a nested
  // audioPlayer with its own recording, transcript and visibility in class.
  const tree = root.ComponentTree || require('./component-tree.js');
  const audioPlayer = () => root.AudioPlayerComponent || require('./audio-player.js');
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  tree.registerChildSlots('messageThread', data => (data?.messages || []).flatMap(message => (message.audio ? [message.audio] : [])));

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function plain(value, limit, what) {
    check(typeof value === 'string' && value.trim() && value.trim().length <= limit && !/<[^>]*>/.test(value),
      `${what}: нужен текст без HTML, до ${limit} символов.`);
    return value.trim();
  }

  // Each stamp is on every message or on none: a day label alone would leave messages undated.
  function stamps(messages, key) {
    const count = messages.filter(message => message[key] !== undefined).length;
    check(count === 0 || count === messages.length, key === 'day' ? 'Укажите день у всех сообщений или ни у одного.'
      : 'Укажите время у всех сообщений или ни у одного.');
    return count > 0;
  }

  function normalizeMessageThread(data) {
    check(data?.type === 'messageThread' && ID.test(data.id || ''), 'Переписке нужен kebab-case id.');
    check(Array.isArray(data.people) && data.people.length >= 2 && data.people.length <= 4, 'Нужно от двух до четырёх участников.');
    const people = data.people.map((name, index) => plain(name, 60, `Участник ${index + 1}`));
    check(new Set(people.map(name => name.toLocaleLowerCase())).size === people.length, 'Имена участников должны различаться.');
    check(Array.isArray(data.messages) && data.messages.length >= 3 && data.messages.length <= 12, 'Нужно от 3 до 12 сообщений.');
    const dated = stamps(data.messages, 'day'), timed = stamps(data.messages, 'time');
    const messages = data.messages.map((message, index) => {
      const where = `Сообщение ${index + 1}`;
      check(Number.isInteger(message.speaker) && people[message.speaker], `${where}: неизвестный автор.`);
      if (timed) check(TIME.test(message.time), `${where}: укажите время в формате ЧЧ:ММ.`);
      const head = { speaker: message.speaker, ...(dated && { day: plain(message.day, 40, `${where}, день`) }), ...(timed && { time: message.time }) };
      if (!message.audio) return { ...head, text: plain(message.text, 1000, where) };
      check(message.audio.id === `${data.id}-voice-${index + 1}`, `${where}: проверьте id голосового сообщения.`);
      return { ...head, audio: audioPlayer().normalizeAudioPlayer(message.audio) };
    });
    check(new Set(messages.map(message => message.speaker)).size === people.length, 'У каждого участника должно быть сообщение.');
    return { type: 'messageThread', id: data.id, title: plain(data.title, 200, 'Заголовок'), people, messages };
  }

  // The thread as the model reads it in a later stage, voice messages included.
  function messageThreadText(data) {
    let day;
    return data.messages.flatMap(message => {
      const lines = message.day && message.day !== day ? [`[${message.day}]`] : [];
      day = message.day;
      const who = `${data.people[message.speaker]}${message.audio ? ' (voice message)' : ''}`;
      return [...lines, `${message.time ? `${message.time} ` : ''}${who}: ${message.audio ? message.audio.script : message.text}`];
    }).join('\n');
  }

  // Only the words change in the editor; speakers, the order and the recordings stay as they are.
  function mergeMessageThread(data, { title, people, messages }) {
    check(Array.isArray(people) && people.length === data.people.length
      && Array.isArray(messages) && messages.length === data.messages.length, 'Проверьте участников и сообщения.');
    return {
      ...data,
      title,
      people,
      messages: data.messages.map((message, index) => {
        const edited = messages[index] || {};
        return {
          speaker: message.speaker,
          ...(message.day !== undefined && { day: edited.day }),
          ...(message.time !== undefined && { time: edited.time }),
          ...(message.audio ? { audio: message.audio } : { text: edited.text }),
        };
      }),
    };
  }

  function renderMessageThread(data, settings = {}, doc = root.document) {
    // A student gets a projection whose voice messages carry only presentation data,
    // so the thread is drawn as it comes and normalized on the server.
    let current = data;
    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      if (name) node.className = `message-thread__${name}`;
      if (text !== undefined) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    const section = el('section');
    section.className = 'message-thread';
    section.dataset.componentId = data.id;
    section.componentNodes = new Map();
    const header = el('header', 'header'), title = el('h2', 'title'), body = el('div', 'messages');
    const edit = el('button', 'edit', 'Редактировать');
    header.append(title);
    if (settings.onSave) header.append(edit);
    section.append(header, body);

    section.dispose = () => {
      section.componentNodes.forEach(node => node.dispose?.());
      section.componentNodes.clear();
    };

    function paint() {
      section.dispose();
      body.replaceChildren();
      title.textContent = current.title;
      let day;
      current.messages.forEach(message => {
        if (message.day && message.day !== day) body.append(el('p', 'day', message.day));
        day = message.day;
        const bubble = el('div', message.audio ? 'message message-thread__message--voice' : 'message');
        bubble.dataset.speaker = message.speaker;
        const by = el('div', 'by');
        by.append(el('strong', '', current.people[message.speaker]));
        if (message.time) by.append(el('time', '', message.time));
        bubble.append(by);
        if (message.audio) {
          const child = audioPlayer().renderAudioPlayer(message.audio, settings.componentOptions?.(message.audio) || {}, doc);
          section.componentNodes.set(message.audio.id, child);
          bubble.append(child);
        } else {
          bubble.append(el('p', 'text', message.text));
        }
        body.append(bubble);
      });
    }

    function field(label, value, multiline) {
      const row = el('label', 'field', label);
      const input = el(multiline ? 'textarea' : 'input', 'input');
      input.value = value;
      input.required = true;
      input.addEventListener('input', () => settings.onDirtyChange?.(true, current.id));
      row.append(input);
      return { row, input };
    }

    edit.addEventListener('click', () => {
      const form = el('form', 'form');
      const titleField = field('Заголовок', current.title);
      const names = current.people.map((name, index) => field(`Участник ${index + 1}`, name));
      const people = el('div', 'form-people');
      people.append(...names.map(item => item.row));
      form.append(titleField.row, people);
      const messages = current.messages.map((message, index) => {
        const group = el('fieldset', 'form-message');
        group.append(el('legend', '', `${index + 1}. ${current.people[message.speaker]}${message.audio ? ' · голосовое' : ''}`));
        const stamp = el('div', 'form-stamp');
        const day = message.day !== undefined ? field('День', message.day) : null;
        const time = message.time !== undefined ? field('Время', message.time) : null;
        if (day) stamp.append(day.row);
        if (time) stamp.append(time.row);
        if (day || time) group.append(stamp);
        const text = message.audio ? null : field('Текст', message.text, true);
        if (text) group.append(text.row);
        else group.append(el('p', 'form-note', 'Текст голосового меняется в его плеере.'));
        form.append(group);
        return () => ({ day: day?.input.value, time: time?.input.value, text: text?.input.value });
      });
      const error = el('p', 'error'), actions = el('div', 'form-actions');
      const save = el('button', 'save', 'Сохранить'), cancel = el('button', 'cancel', 'Отмена');
      save.type = 'submit';
      actions.append(save, cancel);
      form.append(error, actions);
      const close = () => {
        form.remove();
        edit.hidden = body.hidden = false;
        settings.onDirtyChange?.(false, current.id);
      };
      cancel.addEventListener('click', close);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const changes = { title: titleField.input.value, people: names.map(item => item.input.value), messages: messages.map(read => read()) };
        save.disabled = cancel.disabled = true;
        try {
          normalizeMessageThread(mergeMessageThread(current, changes));
          current = await settings.onSave(changes, current.id);
          close();
          paint();
        } catch (failure) {
          error.textContent = failure.message;
        } finally {
          save.disabled = cancel.disabled = false;
        }
      });
      edit.hidden = body.hidden = true;
      section.append(form);
      titleField.input.focus();
    });

    paint();
    return section;
  }

  const api = { normalizeMessageThread, messageThreadText, mergeMessageThread, renderMessageThread };
  root.MessageThreadComponent = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
