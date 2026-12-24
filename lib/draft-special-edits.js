'use strict';

// Blocks whose form is more than a list of fields. Each function gets the stored block and
// what its form sent, and changes the block in place or refuses with a message and a status.
const { normalizeMarkdownCard } = require('../assets/components/markdown-card.js');
const { normalizeTeacherNoteBlock } = require('../assets/components/teacher-note-block.js');

function refusal(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// A Teacher's Notes sub-block as the draft keeps it: checked by the component, no empty tip.
function storedTeacherNoteBlock(block) {
  let normalized;
  try {
    normalized = normalizeTeacherNoteBlock({ ...block, type: 'teacherNoteBlock' });
  } catch (_error) {
    throw refusal('Подблок Teacher’s Notes содержит недопустимые изменения.');
  }
  const { tip, ...rest } = normalized;
  return tip ? { ...rest, tip } : rest;
}

// `blocks` changes existing sub-blocks (a `tip` of null takes the tip away), `addedBlocks`
// go after the retained ones.
function editTeacherNote(note, { text, retainedBlockIds, blocks, addedBlocks }) {
  if (retainedBlockIds !== undefined && !Array.isArray(retainedBlockIds)) {
    throw refusal('Список подблоков Teacher’s Notes должен быть массивом.');
  }
  if (Array.isArray(retainedBlockIds)
    && (retainedBlockIds.some(value => typeof value !== 'string' || !value.trim())
      || new Set(retainedBlockIds).size !== retainedBlockIds.length)) {
    throw refusal('Список подблоков Teacher’s Notes содержит некорректные или повторяющиеся id.');
  }
  if ((blocks !== undefined && !Array.isArray(blocks)) || (addedBlocks !== undefined && !Array.isArray(addedBlocks))) {
    throw refusal('Изменения подблоков Teacher’s Notes должны быть массивом.');
  }

  if (note.blocks != null && !Array.isArray(note.blocks)) throw refusal('Структура Teacher’s Notes повреждена.', 409);
  const existingBlocks = note.blocks || [];
  const existingIds = new Set();
  for (const block of existingBlocks) {
    if (!block || typeof block.id !== 'string' || existingIds.has(block.id)) {
      throw refusal('Структура Teacher’s Notes повреждена.', 409);
    }
    existingIds.add(block.id);
  }

  const updatedBlocks = new Map();
  for (const update of blocks || []) {
    if (!update || typeof update !== 'object' || typeof update.id !== 'string'
      || typeof update.title !== 'string' || typeof update.text !== 'string'
      || updatedBlocks.has(update.id)) {
      throw refusal('Изменение подблока Teacher’s Notes имеет некорректный формат.');
    }
    const existing = existingBlocks.find(block => block.id === update.id);
    if (!existing) throw refusal('Подблок Teacher’s Notes содержит недопустимые изменения.');
    const { icon, titleColor, tip } = update;
    updatedBlocks.set(update.id, storedTeacherNoteBlock({
      ...existing,
      title: update.title,
      text: update.text,
      ...(icon !== undefined && { icon }),
      ...(titleColor !== undefined && { titleColor }),
      ...(tip !== undefined && { tip }),
    }));
  }
  const newBlocks = (addedBlocks || []).map(storedTeacherNoteBlock);
  const newIds = newBlocks.map(block => block.id);
  if (newIds.some(blockId => existingIds.has(blockId)) || new Set(newIds).size !== newIds.length) {
    throw refusal('Новый подблок Teacher’s Notes повторяет id другого подблока.');
  }
  const retainedIds = new Set(retainedBlockIds === undefined ? existingIds : retainedBlockIds);
  if ([...retainedIds].some(blockId => !existingIds.has(blockId))) {
    throw refusal('Teacher’s Notes содержит неизвестный подблок.');
  }
  const nextBlocks = [
    ...existingBlocks.filter(block => retainedIds.has(block.id)).map(block => updatedBlocks.get(block.id) || block),
    ...newBlocks,
  ];

  const hasTextChange = text !== undefined;
  const newText = typeof text === 'string' ? text.trim() : '';
  const nextText = hasTextChange ? newText : (typeof note.text === 'string' ? note.text.trim() : '');
  if (!nextText && nextBlocks.length === 0) {
    throw refusal(existingBlocks.length === 0
      ? 'Содержимое Teacher’s Notes не может быть пустым.'
      : 'Teacher’s Notes должна содержать текст или хотя бы один подблок.');
  }

  if (hasTextChange) {
    if (newText) note.text = newText;
    else delete note.text;
  }
  if (nextBlocks.length > 0) note.blocks = nextBlocks;
  else delete note.blocks;
}

function editTaskPrompt(prompt, { title, text, support }) {
  const normalizeTitle = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  const normalizeText = value => typeof value === 'string' ? value.trim() : '';
  const next = { title: normalizeTitle(title), text: normalizeText(text) };
  if (!next.title || !next.text) throw refusal('Заголовок и текст блока задания не могут быть пустыми.');
  const nextSupport = support == null ? null : { title: normalizeTitle(support.title), text: normalizeText(support.text) };
  if (nextSupport && (!nextSupport.title || !nextSupport.text)) {
    throw refusal('Заголовок и текст дополнительной секции не могут быть пустыми.');
  }
  if (prompt.variant !== 'followUp') throw refusal('Вариант блока задания не поддерживается.', 409);

  Object.assign(prompt, next);
  if (nextSupport) prompt.support = nextSupport;
  else delete prompt.support;
}

// The card keeps its format: one text or sections.
function editMarkdownCard(card, { title, text, sections, icon, accentColor, studentVisibility }) {
  const sectioned = Array.isArray(card.sections);
  if ((sectioned && (!Array.isArray(sections) || text != null))
    || (!sectioned && (sections != null || typeof text !== 'string'))) {
    throw refusal('Формат содержимого карточки нельзя изменить через редактор.');
  }

  // The look is optional: a field left out keeps the card's own.
  const look = Object.fromEntries(Object.entries({ icon, accentColor, studentVisibility }).filter(([, value]) => value !== undefined));
  let normalized;
  try {
    normalized = normalizeMarkdownCard({ ...card, ...look, title, ...(sectioned ? { sections } : { text }) });
  } catch (error) {
    throw refusal(`Заголовок и содержимое карточки не могут быть пустыми или некорректными: ${error.message}`);
  }
  for (const field of ['title', 'icon', 'accentColor', 'studentVisibility', sectioned ? 'sections' : 'text']) {
    card[field] = normalized[field];
  }
}

function panelColor(value, name) {
  const color = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^#[0-9A-F]{6}$/.test(color)) throw refusal(`${name} панели должен быть в формате #RRGGBB.`);
  return color;
}

// What the forms of both text panels share.
function panelBasics({ text, backgroundColor }) {
  const nextText = typeof text === 'string' ? text.trim() : '';
  if (!nextText) throw refusal('Текст панели не может быть пустым.');
  return { text: nextText, backgroundColor: panelColor(backgroundColor, 'Цвет фона') };
}

// The accent and the border are optional: a field left out keeps the panel's own.
function editTextPanel(panel, { accentColor, showBorder, ...changes }) {
  const next = panelBasics(changes);
  if (accentColor != null) next.accentColor = panelColor(accentColor, 'Цвет акцента');
  if (showBorder != null) {
    if (typeof showBorder !== 'boolean') throw refusal('Настройка рамки панели должна быть boolean.');
    next.showBorder = showBorder;
  }
  Object.assign(panel, next);
}

// A scene or poster panel sends its label every time: an empty one removes it.
function editIllustratedTextPanel(panel, { label, ...changes }) {
  const next = panelBasics(changes);
  if (label != null && typeof label !== 'string') throw refusal('Метка панели должна быть строкой.');
  const nextLabel = label?.trim();
  if (nextLabel && !['scene', 'poster'].includes(panel.layout)) {
    throw refusal('Метка бывает только у панели с раскладкой «scene» или «poster».');
  }
  Object.assign(panel, next);
  if (nextLabel) panel.label = nextLabel;
  else if (label !== undefined) delete panel.label;
}

module.exports = { editIllustratedTextPanel, editMarkdownCard, editTaskPrompt, editTeacherNote, editTextPanel };
