'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { escapeHtml } = require('./app-shell.js');
const { mediaPath } = require('./media-store.js');

const LOGO_FILE = path.join(__dirname, '../assets/images/easyclass-mark-cropped.png');
const COVER_WIDTH = 496;
const COVER_HEIGHT = 279;

// A lesson file opens only for its owner, so the letter carries the cover inside.
// It becomes JPEG, as some mail programs cannot show WebP, twice as large as shown for sharp screens.
// Without a readable cover the letter still goes out, only without the picture.
async function readCover(address, mediaDirectory) {
  try {
    return await sharp(await fs.promises.readFile(mediaPath(mediaDirectory, path.basename(address))))
      .resize(COVER_WIDTH * 2, COVER_HEIGHT * 2, { fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch (error) {
    console.error('Cannot put the cover into a letter:', address, error.code ?? error.message);
    return null;
  }
}

const picture = (cid, filename, content) => ({ cid, filename, contentDisposition: 'inline', ...content });

// Tables and inline styles: mail programs ignore most of the modern layout.
function letterHtml({ title, address, hasCover }) {
  const link = `href="${address}" target="_blank"`;
  const cover = hasCover ? `
        <tr><td style="padding:0 0 24px;"><a ${link}><img src="cid:cover" width="${COVER_WIDTH}" alt="Обложка урока" style="display:block;width:100%;max-width:${COVER_WIDTH}px;height:auto;border:0;border-radius:16px;"></a></td></tr>` : '';
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Ваш урок готов</title>
</head>
<body style="margin:0;padding:0;background:#f4f2ff;">
  <div style="display:none;max-height:0;overflow:hidden;">«${title}» ждёт вас в «Моих материалах».</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f2ff"><tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:560px;background:#ffffff;border-radius:24px;font-family:Arial,Helvetica,sans-serif;color:#171335;">
      <tr><td style="padding:28px 32px 32px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="padding:0 0 24px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="padding:0 8px 0 0;"><img src="cid:logo" width="34" height="28" alt="" style="display:block;border:0;"></td>
            <td style="font-size:24px;font-weight:bold;letter-spacing:-1px;color:#171335;">Easy<span style="color:#5937ef;">Class</span></td>
          </tr></table>
        </td></tr>${cover}
        <tr><td style="padding:0 0 12px;font-size:26px;line-height:1.25;font-weight:bold;">Ваш урок готов!</td></tr>
        <tr><td style="padding:0 0 24px;font-size:16px;line-height:1.55;color:#5d586b;">Урок <b style="color:#171335;">«${title}»</b>, который вы заказывали, уже лежит в разделе «Мои материалы».</td></tr>
        <tr><td style="padding:0 0 28px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#5937ef" style="border-radius:14px;">
            <a ${link} style="display:inline-block;padding:15px 30px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:14px;">Открыть урок</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:20px 0 0;border-top:1px solid #ebe8f7;font-size:14px;line-height:1.55;color:#77718a;">Если захотите что-то изменить, отредактируйте свою копию или напишите нам в чат поддержки.<br><br>Команда EasyClass</td></tr>
      </table>
      </td></tr>
    </table>
  </td></tr></table>
</body>
</html>`;
}

// The letter to the teacher whose ordered lesson is ready: `lesson` has a title and a cover, `address` opens it.
async function lessonReadyLetter({ title, cover }, address, mediaDirectory) {
  const coverPicture = await readCover(cover, mediaDirectory);
  return {
    subject: 'Ваш урок готов',
    text: [
      'Здравствуйте!',
      `Урок «${title}», который вы заказывали, готов и уже лежит в разделе «Мои материалы».`,
      `Открыть урок: ${address}`,
      'Если захотите что-то изменить, отредактируйте свою копию или напишите нам в чат поддержки.',
      'Команда EasyClass',
    ].join('\n\n'),
    html: letterHtml({ title: escapeHtml(title), address, hasCover: Boolean(coverPicture) }),
    attachments: [
      picture('logo', 'easyclass.png', { path: LOGO_FILE }),
      ...(coverPicture ? [picture('cover', 'cover.jpg', { content: coverPicture })] : []),
    ],
  };
}

module.exports = { lessonReadyLetter };
