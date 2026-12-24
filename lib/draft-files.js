'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DRAFT_ID = /^[a-f0-9-]{36}$/i;
const FILE_NAME = /^[a-f0-9-]{36}\.(?:jpg|png|webp|mp3|wav|m4a|mp4)$/i;
const FILE_URL = /^\/api\/lesson-draft-assets\/([^/]+)\/([^/]+)$/;

// Files of lesson drafts: a folder per draft, a random name per file.
function createDraftFiles(directory) {
  function filePath(draftId, name) {
    return DRAFT_ID.test(draftId) && FILE_NAME.test(name) ? path.join(directory, draftId, name) : null;
  }

  // `write` puts the bytes at the path it gets; a failed one leaves nothing behind.
  async function save(draftId, extension, write) {
    const name = `${crypto.randomUUID()}${extension}`;
    const target = filePath(draftId, name);
    const temporary = `${target}.tmp`;
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    try {
      const written = await write(temporary);
      await fs.promises.rename(temporary, target);
      return { src: `/api/lesson-draft-assets/${draftId}/${name}`, written };
    } finally {
      await fs.promises.rm(temporary, { force: true });
    }
  }

  function remove(sources) {
    for (const source of sources) {
      const match = String(source).match(FILE_URL);
      const file = match && filePath(match[1], match[2]);
      if (file) fs.rmSync(file, { force: true });
    }
  }

  return { path: filePath, remove, save };
}

module.exports = { createDraftFiles };
