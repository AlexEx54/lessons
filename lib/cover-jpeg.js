'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { mediaPath } = require('./media-store.js');

// The cover of a lesson for places outside the site: some mail programs and messengers cannot show WebP.
async function coverJpeg(address, mediaDirectory, { width, height }) {
  return sharp(await fs.promises.readFile(mediaPath(mediaDirectory, path.basename(address))))
    .resize(width, height, { fit: 'cover' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82 })
    .toBuffer();
}

module.exports = { coverJpeg };
