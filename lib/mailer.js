'use strict';

const nodemailer = require('nodemailer');
const { CODE_TTL_MINUTES } = require('./email-code.js');

let transport = null;

function mailConfig() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  if (!host || !user || !pass) return null;
  return {
    host,
    port: Number(process.env.SMTP_PORT || 465),
    user,
    pass,
    from: process.env.MAIL_FROM || `EasyClass <${user}>`,
  };
}

// Port 465 is implicit TLS; Stalwart on the prod VPS has no 587 listener.
function getTransport(config) {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transport;
}

const CODE_MESSAGES = {
  registration: {
    subject: 'Регистрация в EasyClass',
    prompt: 'Введите этот код для регистрации в EasyClass',
    notice: 'Если вы не регистрировались, проигнорируйте письмо.',
  },
  profile: {
    subject: 'Подтверждение почты в EasyClass',
    prompt: 'Введите этот код в настройках EasyClass, чтобы подтвердить почту',
    notice: 'Если вы не запрашивали код, проигнорируйте письмо. Никому не сообщайте код.',
  },
};

function codeMessage(code, { subject, prompt, notice }) {
  const lifetime = `Код действует ${CODE_TTL_MINUTES} минут.`;
  const text = ['Здравствуйте!', '', prompt, code, lifetime, '', notice].join('\n');
  const html = `<!doctype html>
<html lang="ru">
<body style="margin:0;padding:32px 16px;background:#f4f2ff;font-family:Arial,Helvetica,sans-serif;color:#171335;">
  <div style="max-width:480px;margin:0 auto;padding:32px;border-radius:16px;background:#ffffff;">
    <p style="margin:0 0 24px;font-size:20px;font-weight:bold;">Easy<span style="color:#5937ef;">Class</span></p>
    <p style="margin:0 0 16px;font-size:16px;line-height:1.5;">${prompt}</p>
    <p style="margin:0 0 16px;font-size:34px;font-weight:bold;letter-spacing:8px;color:#5937ef;">${code}</p>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#5d586b;">${lifetime}</p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#85808f;">${notice}</p>
  </div>
</body>
</html>`;
  return { subject, text, html };
}

// Without SMTP settings outside production the code goes to the server log, so local registration still works.
async function sendEmailCode(email, code, purpose) {
  const config = mailConfig();
  if (!config && purpose === 'registration' && process.env.NODE_ENV !== 'production') {
    console.log(`Registration code for ${email}: ${code}`);
    return;
  }
  if (!config) throw new Error('SMTP is not configured: set SMTP_HOST, SMTP_USER, SMTP_PASSWORD.');
  await getTransport(config).sendMail({
    from: config.from, to: { address: email }, ...codeMessage(code, CODE_MESSAGES[purpose]),
  });
}

// Logs in to the SMTP server without sending anything; used by `npm run mail:check`.
async function verifyMailConnection() {
  const config = mailConfig();
  if (!config) throw new Error('SMTP не настроен: задайте SMTP_HOST, SMTP_USER, SMTP_PASSWORD.');
  await getTransport(config).verify();
  return config;
}

module.exports = { sendEmailCode, verifyMailConnection };
