'use strict';

const crypto = require('crypto');

const ROBOKASSA_PAYMENT_URL = 'https://auth.robokassa.ru/Merchant/Index.aspx';
const OPERATION_STATE_URL = 'https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt';
const REQUEST_TIMEOUT_MS = 10_000;

const HASH_ALGORITHMS = Object.freeze({
  MD5: 'md5',
  SHA256: 'sha256',
  SHA512: 'sha512',
});

const MSK_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function robokassaConfig(env = process.env) {
  const merchantLogin = String(env.ROBOKASSA_MERCHANT_LOGIN || '').trim();
  const password1 = String(env.ROBOKASSA_PASSWORD1 || '').trim();
  const password2 = String(env.ROBOKASSA_PASSWORD2 || '').trim();
  if (!merchantLogin || !password1 || !password2) return null;

  const rawAlgorithm = String(env.ROBOKASSA_HASH_ALGORITHM || 'SHA256').trim().toUpperCase().replace(/-/g, '');
  const hashAlgorithm = HASH_ALGORITHMS[rawAlgorithm];
  if (!hashAlgorithm) return null;

  const rawIsTest = String(env.ROBOKASSA_IS_TEST || '').trim().toLowerCase();
  const isTest = rawIsTest === '1' || rawIsTest === 'true' || rawIsTest === 'yes';

  return { merchantLogin, password1, password2, hashAlgorithm, isTest };
}

function hashHex(algorithm, value) {
  return crypto.createHash(algorithm).update(value, 'utf8').digest('hex');
}

function parseInvId(raw) {
  const text = String(raw ?? '').trim();
  if (!/^[1-9]\d*$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function parseOutSumKopecks(raw) {
  const text = String(raw ?? '').trim();
  const match = text.match(/^(\d+)(?:\.(\d{1,6}))?$/);
  if (!match) return null;
  const fraction = (match[2] || '').padEnd(6, '0');
  if (fraction.slice(2) !== '0000') return null;
  const kopecks = Number(match[1]) * 100 + Number(fraction.slice(0, 2));
  return Number.isSafeInteger(kopecks) ? kopecks : null;
}

function formatExpirationDateMsk(value) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = Object.fromEntries(MSK_DATE_FORMATTER.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function resultSignature(config, outSum, invId) {
  return hashHex(config.hashAlgorithm, `${outSum}:${invId}:${config.password2}`);
}

function successSignature(config, outSum, invId) {
  return hashHex(config.hashAlgorithm, `${outSum}:${invId}:${config.password1}`);
}

function verifySignature(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  if (actual.length !== expected.length || !/^[0-9a-fA-F]+$/.test(actual)) return false;
  return crypto.timingSafeEqual(
    Buffer.from(expected.toLowerCase(), 'ascii'),
    Buffer.from(actual.toLowerCase(), 'ascii'),
  );
}

function buildPaymentFormFields(config, payment, plan, buyerEmail) {
  const outSum = `${payment.amountRub}.00`;
  const invId = String(payment.id);
  const description = `Подписка EasyClass (${plan.title})`;
  const receipt = JSON.stringify({
    items: [{
      name: description,
      quantity: 1,
      sum: payment.amountRub,
      tax: 'none',
      payment_method: 'full_payment',
      payment_object: 'service',
    }],
  });
  const encodedReceipt = encodeURIComponent(receipt);
  const signature = hashHex(
    config.hashAlgorithm,
    `${config.merchantLogin}:${outSum}:${invId}:${encodedReceipt}:${config.password1}`,
  );
  const email = typeof buyerEmail === 'string' ? buyerEmail.trim() : '';

  return {
    MerchantLogin: config.merchantLogin,
    OutSum: outSum,
    InvId: invId,
    Description: description,
    ExpirationDate: formatExpirationDateMsk(payment.expiresAt),
    ...(email ? { Email: email } : {}),
    SignatureValue: signature,
    Receipt: encodedReceipt,
    Culture: 'ru',
    IsTest: config.isTest ? '1' : '0',
  };
}

function readXmlTag(xml, tagName) {
  const match = xml.match(new RegExp(`<(?:[\\w-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`));
  return match ? match[1] : null;
}

function readXmlNestedText(xml, parentTag, childTag) {
  const block = readXmlTag(xml, parentTag);
  if (block === null) return null;
  const value = readXmlTag(block, childTag);
  return value === null ? null : value.trim();
}

function parseStateDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)
    ? text
    : (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text) ? `${text}+03:00` : '');
  if (!normalized) return null;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function parseOperationStateXml(xml) {
  const resultCodeRaw = readXmlNestedText(xml, 'Result', 'Code');
  const resultCode = resultCodeRaw !== null && /^-?\d+$/.test(resultCodeRaw) ? Number(resultCodeRaw) : null;
  if (resultCode === null) throw new Error('Robokassa OpStateExt response has no Result.Code');
  if (resultCode === 3) return { status: 'not_found' };
  if (resultCode !== 0) throw new Error(`Robokassa OpStateExt returned Result.Code=${resultCode}`);

  const stateCodeRaw = readXmlNestedText(xml, 'State', 'Code');
  const stateCode = stateCodeRaw !== null && /^-?\d+$/.test(stateCodeRaw) ? Number(stateCodeRaw) : null;
  if (stateCode === null) throw new Error('Robokassa OpStateExt response has no State.Code');

  const outSumRaw = readXmlNestedText(xml, 'Info', 'OutSum');
  const outSumKopecks = outSumRaw ? parseOutSumKopecks(outSumRaw) : null;
  if (outSumRaw && outSumKopecks === null) throw new Error('Robokassa OpStateExt has invalid OutSum');
  const stateDateRaw = readXmlNestedText(xml, 'State', 'StateDate');
  const stateDateMs = stateDateRaw ? parseStateDate(stateDateRaw) : null;
  if (stateDateRaw && stateDateMs === null) throw new Error('Robokassa OpStateExt has invalid StateDate');

  return { status: 'found', code: stateCode, outSumKopecks, stateDateMs };
}

async function fetchOperationState(config, invId) {
  if (!config || config.isTest) return { status: 'unsupported' };
  const signature = hashHex(config.hashAlgorithm, `${config.merchantLogin}:${invId}:${config.password2}`);
  const url = new URL(OPERATION_STATE_URL);
  url.search = new URLSearchParams({
    MerchantLogin: config.merchantLogin,
    InvoiceID: String(invId),
    Signature: signature,
  }).toString();

  const response = await fetch(url.href, {
    method: 'GET',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Robokassa OpStateExt returned HTTP ${response.status}`);
  return parseOperationStateXml(await response.text());
}

module.exports = {
  ROBOKASSA_PAYMENT_URL,
  buildPaymentFormFields,
  fetchOperationState,
  parseInvId,
  parseOutSumKopecks,
  resultSignature,
  robokassaConfig,
  successSignature,
  verifySignature,
};
