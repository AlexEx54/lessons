'use strict';

// What a teacher may change in each block of a lesson draft, and the check the result must pass.
// The form of a block sends all of its fields: one that is missing has been cleared.
const { normalizeCategorySort } = require('../assets/components/category-sort.js');
const { normalizeLineOrder } = require('../assets/components/line-order.js');
const { normalizeTaskCards } = require('../assets/components/task-cards-model.js');

const EDITS = new Map(Object.entries({
  categorySort: { fields: ['title', 'instruction', 'categories', 'items'], normalize: normalizeCategorySort },
  lineOrder: { fields: ['title', 'instruction', 'speakers', 'lines'], normalize: normalizeLineOrder },
  taskCards: { fields: ['instruction', 'items', 'help'], normalize: normalizeTaskCards },
}));

function copyFields(target, source, fields) {
  for (const field of fields) {
    if (source[field] === undefined) delete target[field];
    else target[field] = source[field];
  }
  return target;
}

function isEditableType(type) {
  return EDITS.has(type);
}

// Changes the component in place, and only when the whole result is valid.
function applyComponentEdit(component, changes) {
  const { fields, normalize } = EDITS.get(component.type);
  const candidate = copyFields({ ...component }, changes, fields);
  let normalized;
  try {
    normalized = normalize(candidate);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  copyFields(component, normalized, fields);
}

module.exports = { applyComponentEdit, isEditableType };
