'use strict';

// A picture is drawn 512 px square unless its component asks for a bigger one.
const DEFAULT_IMAGE_SIZE = 512;
const IMAGE_SIZES = [DEFAULT_IMAGE_SIZE, 1024];

function imageSlots(value) {
  const slots = [];

  function visit(candidate, path) {
    if (!candidate || typeof candidate !== 'object') return;
    if (!Array.isArray(candidate)
      && typeof candidate.imagePrompt === 'string'
      && candidate.imagePrompt.trim()) {
      slots.push({
        path: [...path],
        prompt: candidate.imagePrompt.trim(),
        imageSrc: typeof candidate.imageSrc === 'string' && candidate.imageSrc.trim()
          ? candidate.imageSrc.trim()
          : null,
        size: IMAGE_SIZES.includes(candidate.imageSize) ? candidate.imageSize : DEFAULT_IMAGE_SIZE,
      });
    }
    if (Array.isArray(candidate)) {
      candidate.forEach((item, index) => visit(item, [...path, index]));
      return;
    }
    Object.entries(candidate).forEach(([key, item]) => {
      if (key !== 'imageSrc') visit(item, [...path, key]);
    });
  }

  visit(value, []);
  return slots;
}

function pendingImageSlots(value) {
  return imageSlots(value).filter(slot => !slot.imageSrc);
}

function resolveImageSlot(value, path) {
  if (!Array.isArray(path)) return null;
  let candidate = value;
  for (const segment of path) {
    if (!candidate || typeof candidate !== 'object') return null;
    if (typeof segment === 'number') {
      if (!Array.isArray(candidate) || !Number.isInteger(segment) || segment < 0) return null;
    } else if (typeof segment !== 'string' || Array.isArray(candidate)) {
      return null;
    }
    candidate = candidate[segment];
  }
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : null;
}

// Slots with one prompt show one picture: a lesson that opens and closes with the same
// scene keeps it the same, whichever place the admin replaces or removes it in.
// `target` is the slot the admin picked; a slot without a prompt changes alone.
// Returns the files that no part of the content refers to any more.
function setSlotImage(content, target, imageSrc) {
  const prompt = typeof target.imagePrompt === 'string' ? target.imagePrompt.trim() : '';
  const targets = new Set([target]);
  if (prompt) {
    imageSlots(content)
      .filter(slot => slot.prompt === prompt)
      .forEach(slot => targets.add(resolveImageSlot(content, slot.path)));
  }
  const previous = new Set();
  for (const slot of targets) {
    if (typeof slot.imageSrc === 'string' && slot.imageSrc) previous.add(slot.imageSrc);
    if (imageSrc == null) delete slot.imageSrc;
    else slot.imageSrc = String(imageSrc);
  }
  const json = JSON.stringify(content);
  return [...previous].filter(src => !json.includes(JSON.stringify(src)));
}

module.exports = { imageSlots, pendingImageSlots, resolveImageSlot, setSlotImage };
