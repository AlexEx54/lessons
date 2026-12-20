'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { findTariffPlan } = require('../assets/tariff.js');
const { openDatabase } = require('../lib/db.js');
const { createSession } = require('../lib/session-store.js');
const { createUser } = require('../lib/user-store.js');
const {
  ROBOKASSA_PAYMENT_URL,
  buildPaymentFormFields,
  fetchOperationState,
  parseInvId,
  parseOutSumKopecks,
  resultSignature,
  robokassaConfig,
  verifySignature,
} = require('../lib/robokassa.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { startServer } = require('./helpers/server.js');

const TEST_ENV = Object.freeze({
  ROBOKASSA_MERCHANT_LOGIN: 'easyclass_shop',
  ROBOKASSA_PASSWORD1: 'pass1_secret',
  ROBOKASSA_PASSWORD2: 'pass2_secret',
  ROBOKASSA_HASH_ALGORITHM: 'SHA256',
  ROBOKASSA_IS_TEST: '1',
});

const EMPTY_ROBOKASSA_ENV = Object.freeze({
  ROBOKASSA_MERCHANT_LOGIN: '',
  ROBOKASSA_PASSWORD1: '',
  ROBOKASSA_PASSWORD2: '',
  ROBOKASSA_HASH_ALGORITHM: '',
  ROBOKASSA_IS_TEST: '',
});

test('robokassaConfig reads credentials, normalizes algorithm, and throws on invalid algorithm', () => {
  assert.equal(robokassaConfig({}), null);
  assert.equal(robokassaConfig({ ...TEST_ENV, ROBOKASSA_PASSWORD2: '   ' }), null);
  assert.throws(
    () => robokassaConfig({ ...TEST_ENV, ROBOKASSA_HASH_ALGORITHM: 'SHA1' }),
    /Unsupported ROBOKASSA_HASH_ALGORITHM: SHA1/,
  );

  assert.deepEqual(robokassaConfig(TEST_ENV), {
    merchantLogin: 'easyclass_shop',
    password1: 'pass1_secret',
    password2: 'pass2_secret',
    hashAlgorithm: 'sha256',
    isTest: true,
  });

  const md5Prod = robokassaConfig({
    ROBOKASSA_MERCHANT_LOGIN: ' shop ',
    ROBOKASSA_PASSWORD1: 'p1',
    ROBOKASSA_PASSWORD2: 'p2',
    ROBOKASSA_HASH_ALGORITHM: 'md5',
    ROBOKASSA_IS_TEST: '0',
  });
  assert.equal(md5Prod.merchantLogin, 'shop');
  assert.equal(md5Prod.hashAlgorithm, 'md5');
  assert.equal(md5Prod.isTest, false);

  const sha512 = robokassaConfig({
    ...TEST_ENV,
    ROBOKASSA_HASH_ALGORITHM: 'SHA-512',
    ROBOKASSA_IS_TEST: 'yes',
  });
  assert.equal(sha512.hashAlgorithm, 'sha512');
  assert.equal(sha512.isTest, true);
});

test('parseInvId and parseOutSumKopecks parse Robokassa formats without floating-point errors', () => {
  assert.equal(parseInvId('1'), 1);
  assert.equal(parseInvId(42), 42);
  assert.equal(parseInvId(' 105 '), 105);
  assert.equal(parseInvId('0'), null);
  assert.equal(parseInvId('-5'), null);
  assert.equal(parseInvId('01'), null);
  assert.equal(parseInvId('12.5'), null);
  assert.equal(parseInvId('abc'), null);
  assert.equal(parseInvId(''), null);

  assert.equal(parseOutSumKopecks('690'), 69000);
  assert.equal(parseOutSumKopecks('690.00'), 69000);
  assert.equal(parseOutSumKopecks('690.000000'), 69000);
  assert.equal(parseOutSumKopecks('3720.5'), 372050);
  assert.equal(parseOutSumKopecks('3720.50'), 372050);
  assert.equal(parseOutSumKopecks('690.005'), null);
  assert.equal(parseOutSumKopecks('-690.00'), null);
  assert.equal(parseOutSumKopecks('690,00'), null);
  assert.equal(parseOutSumKopecks(''), null);
});

test('buildPaymentFormFields produces NPD fiscal receipt, Moscow ExpirationDate, and valid SignatureValue', () => {
  const config = robokassaConfig(TEST_ENV);
  const plan = findTariffPlan('6m');
  const payment = {
    id: 17,
    amountRub: 3720,
    expiresAt: '2026-04-01T10:30:00.000Z',
  };

  const fields = buildPaymentFormFields(config, payment, plan, ' teacher@example.com ');
  assert.equal(fields.MerchantLogin, 'easyclass_shop');
  assert.equal(fields.OutSum, '3720.00');
  assert.equal(fields.InvId, '17');
  assert.equal(fields.Description, 'Подписка EasyClass (6 месяцев)');
  assert.equal(fields.ExpirationDate, '2026-04-01T13:30');
  assert.equal(fields.Email, 'teacher@example.com');
  assert.equal(fields.Culture, 'ru');
  assert.equal(fields.IsTest, '1');

  const receipt = JSON.parse(decodeURIComponent(fields.Receipt));
  assert.deepEqual(receipt, {
    items: [{
      name: 'Подписка EasyClass (6 месяцев)',
      quantity: 1,
      sum: 3720,
      tax: 'none',
      payment_method: 'full_payment',
      payment_object: 'service',
    }],
  });
  assert.equal('sno' in receipt, false);

  const expectedSignature = crypto
    .createHash('sha256')
    .update(`easyclass_shop:3720.00:17:${fields.Receipt}:pass1_secret`, 'utf8')
    .digest('hex');
  assert.equal(fields.SignatureValue, expectedSignature);

  const withoutEmail = buildPaymentFormFields({ ...config, isTest: false }, payment, plan, '   ');
  assert.equal('Email' in withoutEmail, false);
  assert.equal(withoutEmail.IsTest, '0');
});

test('resultSignature and verifySignature handle case-insensitive hex and raw OutSum', () => {
  const config = robokassaConfig(TEST_ENV);
  const resSig = resultSignature(config, '690.000000', '9');
  const otherSig = resultSignature(config, '690.00', '9');

  assert.equal(verifySignature(resSig, resSig.toUpperCase()), true);
  assert.equal(verifySignature(resSig, otherSig), false);
  assert.equal(verifySignature(resSig, 'z'.repeat(resSig.length)), false);
  assert.equal(verifySignature(resSig, resSig.slice(0, -2)), false);
});

test('fetchOperationState skips OpStateExt in test mode and parses live XML responses', async t => {
  const testConfig = robokassaConfig(TEST_ENV);
  let fetchHandler = async () => {
    throw new Error('fetch should not be called in test mode');
  };
  const fetchMock = t.mock.method(globalThis, 'fetch', (...args) => fetchHandler(...args));
  assert.deepEqual(await fetchOperationState(testConfig, 12), { status: 'unsupported' });
  assert.equal(fetchMock.mock.callCount(), 0);

  const liveConfig = robokassaConfig({ ...TEST_ENV, ROBOKASSA_IS_TEST: '0' });
  let capturedUrl = '';
  fetchHandler = async url => {
    capturedUrl = url;
    return {
      ok: true,
      status: 200,
      text: async () => `<?xml version="1.0" encoding="utf-8"?>
        <ns:OperationStateResponse xmlns:ns="http://merchant.roboxchange.com/WebService/">
          <ns:Result><ns:Code>0</ns:Code></ns:Result>
          <ns:State>
            <ns:Code>100</ns:Code>
            <ns:StateDate>2026-04-01T15:30:00</ns:StateDate>
          </ns:State>
          <ns:Info>
            <ns:OutSum>690.000000</ns:OutSum>
          </ns:Info>
        </ns:OperationStateResponse>`,
    };
  };

  const found = await fetchOperationState(liveConfig, 12);
  const parsedUrl = new URL(capturedUrl);
  assert.equal(parsedUrl.origin + parsedUrl.pathname, 'https://auth.robokassa.ru/Merchant/WebService/Service.asmx/OpStateExt');
  assert.equal(parsedUrl.searchParams.get('MerchantLogin'), 'easyclass_shop');
  assert.equal(parsedUrl.searchParams.get('InvoiceID'), '12');
  assert.equal(
    parsedUrl.searchParams.get('Signature'),
    crypto.createHash('sha256').update('easyclass_shop:12:pass2_secret', 'utf8').digest('hex'),
  );
  assert.deepEqual(found, {
    status: 'found',
    code: 100,
    outSumKopecks: 69000,
    stateDateMs: Date.parse('2026-04-01T12:30:00.000Z'),
  });

  fetchHandler = async () => ({
    ok: true,
    status: 200,
    text: async () => '<OperationStateResponse><Result><Code>0</Code></Result><State><Code>100</Code></State><Info /></OperationStateResponse>',
  });
  assert.deepEqual(await fetchOperationState(liveConfig, 12), {
    status: 'found',
    code: 100,
    outSumKopecks: null,
    stateDateMs: null,
  });

  fetchHandler = async () => ({
    ok: true,
    status: 200,
    text: async () => '<OperationStateResponse><Result><Code>3</Code></Result></OperationStateResponse>',
  });
  assert.deepEqual(await fetchOperationState(liveConfig, 999), { status: 'not_found' });

  fetchHandler = async () => ({
    ok: false,
    status: 502,
    text: async () => '',
  });
  await assert.rejects(() => fetchOperationState(liveConfig, 12), /HTTP 502/);
});

test('payment endpoints return 503 when Robokassa is not configured', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robokassa-off-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'app.sqlite');
  const db = openDatabase(dbPath);
  t.after(() => db.close());

  const teacher = createUser({
    email: 'off@test.local',
    displayName: 'Teacher',
    role: 'teacher',
    passwordHash: 'unused',
  }, db);
  const cookie = `teach_session=${createSession(teacher.id, db).token}`;
  const base = await startServer(t, dir, dbPath, EMPTY_ROBOKASSA_ENV);

  const checkout = await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '1m' }),
  });
  assert.equal(checkout.status, 503);

  const result = await fetch(`${base}/api/payments/robokassa/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'OutSum=690.00&InvId=1&SignatureValue=abc',
  });
  assert.equal(result.status, 503);

  const success = await fetch(`${base}/api/payments/robokassa/success?OutSum=690.00&InvId=abc`, {
    redirect: 'manual',
  });
  assert.equal(success.status, 303);
  assert.equal(success.headers.get('location'), '/settings?tab=subscription');
});

test('Robokassa checkout, ResultURL idempotency, Success/Fail 303 redirects, and scheduling unlock work end to end', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'robokassa-http-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'app.sqlite');
  const db = openDatabase(dbPath);
  t.after(() => db.close());

  const teacher = createUser({
    email: 'expired@test.local',
    displayName: 'Teacher',
    role: 'teacher',
    passwordHash: 'unused',
  }, db);
  const otherTeacher = createUser({
    email: 'other@test.local',
    displayName: 'Other',
    role: 'teacher',
    passwordHash: 'unused',
  }, db);
  const admin = createUser({
    email: 'admin@test.local',
    displayName: 'Admin',
    role: 'admin',
    passwordHash: 'unused',
  }, db);
  const expiredCreatedAt = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('UPDATE users SET created_at = ? WHERE id = ?').run(expiredCreatedAt, teacher.id);
  addLibraryLesson(db, {
    meta: { title: 'Demo lesson' },
    stages: [{ id: 'intro', title: 'Intro', content: [] }],
  }, 'demo-lesson');

  const teacherCookie = `teach_session=${createSession(teacher.id, db).token}`;
  const otherCookie = `teach_session=${createSession(otherTeacher.id, db).token}`;
  const adminCookie = `teach_session=${createSession(admin.id, db).token}`;
  const config = robokassaConfig(TEST_ENV);
  const base = await startServer(t, dir, dbPath, TEST_ENV);

  // Scheduling is blocked before payment.
  const sessionBody = {
    className: 'Иван',
    level: 'A2',
    age: '12-14',
    lessonId: 'demo-lesson',
    expectedRevision: 1,
    scheduledAt: '2099-01-01T10:00:00.000Z',
    timeZone: 'Europe/Moscow',
    requestKey: crypto.randomUUID(),
  };
  const blockedSchedule = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(sessionBody),
  });
  assert.equal(blockedSchedule.status, 402);

  // Checkout auth & validation.
  assert.equal((await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m' }),
  })).status, 401);
  assert.equal((await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m' }),
  })).status, 403);
  assert.equal((await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: 'unknown' }),
  })).status, 400);

  // Create checkout for 6m plan.
  const checkoutRes = await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m' }),
  });
  assert.equal(checkoutRes.status, 201);
  assert.equal(checkoutRes.headers.get('cache-control'), 'no-store');
  const checkout = await checkoutRes.json();
  assert.equal(checkout.action, ROBOKASSA_PAYMENT_URL);
  assert.equal(typeof checkout.paymentId, 'number');
  assert.equal(checkout.fields.MerchantLogin, 'easyclass_shop');
  assert.equal(checkout.fields.OutSum, '3720.00');
  assert.equal(checkout.fields.InvId, String(checkout.paymentId));
  assert.equal(checkout.fields.Email, 'expired@test.local');
  assert.equal(checkout.fields.IsTest, '1');

  // Payment status endpoint authorization and pending state.
  assert.equal((await fetch(`${base}/api/payments/${checkout.paymentId}`)).status, 401);
  assert.equal((await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: otherCookie },
  })).status, 404);
  assert.equal((await fetch(`${base}/api/payments/not-a-number`, {
    headers: { Cookie: teacherCookie },
  })).status, 400);

  const pendingStatus = await (await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: teacherCookie },
  })).json();
  assert.equal(pendingStatus.payment.status, 'pending');
  assert.equal(pendingStatus.tariff.status, 'expired');

  // SuccessURL returns 303 with parsed InvId and never activates subscription.
  const successPost = await fetch(`${base}/api/payments/robokassa/success`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      OutSum: '3720.00',
      InvId: String(checkout.paymentId),
    }).toString(),
  });
  assert.equal(successPost.status, 303);
  assert.equal(
    successPost.headers.get('location'),
    `/settings?tab=subscription&payment=success&invId=${checkout.paymentId}`,
  );

  const invalidSuccess = await fetch(
    `${base}/api/payments/robokassa/success?OutSum=3720.00&InvId=bad`,
    { redirect: 'manual' },
  );
  assert.equal(invalidSuccess.status, 303);
  assert.equal(invalidSuccess.headers.get('location'), '/settings?tab=subscription');

  const stillPending = await (await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: teacherCookie },
  })).json();
  assert.equal(stillPending.payment.status, 'pending');
  assert.equal(stillPending.tariff.status, 'expired');

  // FailURL returns 303 to fail notice.
  const failPost = await fetch(`${base}/api/payments/robokassa/fail`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `OutSum=3720.00&InvId=${checkout.paymentId}`,
  });
  assert.equal(failPost.status, 303);
  assert.equal(failPost.headers.get('location'), '/settings?tab=subscription&payment=fail');

  // ResultURL rejects malformed, bad signature, unknown InvId, and mismatched amount.
  const postResult = params => fetch(`${base}/api/payments/robokassa/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });

  assert.equal((await postResult({ OutSum: '3720.00' })).status, 400);
  assert.equal((await postResult({
    OutSum: '3720.00',
    InvId: String(checkout.paymentId),
    SignatureValue: '0'.repeat(64),
  })).status, 403);
  assert.equal((await postResult({
    OutSum: '3720.00',
    InvId: '999999',
    SignatureValue: resultSignature(config, '3720.00', '999999'),
  })).status, 404);
  assert.equal((await postResult({
    OutSum: '100.00',
    InvId: String(checkout.paymentId),
    SignatureValue: resultSignature(config, '100.00', String(checkout.paymentId)),
  })).status, 400);

  // ResultURL accepts trailing-zero OutSum + uppercase signature and activates subscription.
  const rawOutSum = '3720.000000';
  const validResultSig = resultSignature(config, rawOutSum, String(checkout.paymentId)).toUpperCase();
  const okRes = await postResult({
    OutSum: rawOutSum,
    InvId: String(checkout.paymentId),
    SignatureValue: validResultSig,
  });
  assert.equal(okRes.status, 200);
  assert.equal(await okRes.text(), `OK${checkout.paymentId}`);

  const paidStatus = await (await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: teacherCookie },
  })).json();
  assert.equal(paidStatus.payment.status, 'paid');
  assert.equal(paidStatus.tariff.status, 'active');
  assert.equal(paidStatus.tariff.subscriptionEndsAt, paidStatus.payment.periodEndsAt);

  // Duplicate ResultURL (POST and GET) is idempotent and does not shift subscriptionEndsAt.
  const dupPost = await postResult({
    OutSum: rawOutSum,
    InvId: String(checkout.paymentId),
    SignatureValue: validResultSig,
  });
  assert.equal(dupPost.status, 200);
  assert.equal(await dupPost.text(), `OK${checkout.paymentId}`);

  const dupGet = await fetch(
    `${base}/api/payments/robokassa/result?${new URLSearchParams({
      OutSum: rawOutSum,
      InvId: String(checkout.paymentId),
      SignatureValue: validResultSig,
    })}`,
  );
  assert.equal(dupGet.status, 200);
  assert.equal(await dupGet.text(), `OK${checkout.paymentId}`);

  const afterDup = await (await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: teacherCookie },
  })).json();
  assert.equal(afterDup.tariff.subscriptionEndsAt, paidStatus.tariff.subscriptionEndsAt);

  // Scheduling is now unlocked!
  const unlockedSchedule = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...sessionBody, requestKey: crypto.randomUUID() }),
  });
  assert.equal(unlockedSchedule.status, 201);
});

test('promo code endpoint validates code and lowers checkout amount and receipt sum', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-robokassa-promo-'));
  const dbPath = path.join(dir, 'app.sqlite');
  const db = openDatabase(dbPath);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const teacher = createUser({
    email: 'promo@test.local',
    displayName: 'Promo Teacher',
    role: 'teacher',
    passwordHash: 'unused',
  }, db);
  const teacherCookie = `teach_session=${createSession(teacher.id, db).token}`;
  const env = { ...TEST_ENV, PAYMENT_PROMO_CODES: 'demo_ten:10' };
  const config = robokassaConfig(env);
  const base = await startServer(t, dir, dbPath, env);

  const badPromo = await fetch(`${base}/api/payments/promo`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m', promoCode: 'nope' }),
  });
  assert.equal(badPromo.status, 400);

  const okPromo = await fetch(`${base}/api/payments/promo`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m', promoCode: ' DEMO_TEN ' }),
  });
  assert.equal(okPromo.status, 200);
  assert.deepEqual(await okPromo.json(), { promoCode: 'demo_ten', amountRub: 10 });

  const badCheckout = await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m', promoCode: 'nope' }),
  });
  assert.equal(badCheckout.status, 400);

  const checkoutRes = await fetch(`${base}/api/payments/checkout`, {
    method: 'POST',
    headers: { Cookie: teacherCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ planId: '6m', promoCode: 'demo_ten' }),
  });
  assert.equal(checkoutRes.status, 201);
  const checkout = await checkoutRes.json();
  assert.equal(checkout.fields.OutSum, '10.00');
  const receipt = JSON.parse(decodeURIComponent(checkout.fields.Receipt));
  assert.equal(receipt.items[0].sum, 10);

  const resultRes = await fetch(`${base}/api/payments/robokassa/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      OutSum: '10.00',
      InvId: String(checkout.paymentId),
      SignatureValue: resultSignature(config, '10.00', String(checkout.paymentId)),
    }).toString(),
  });
  assert.equal(resultRes.status, 200);
  assert.equal(await resultRes.text(), `OK${checkout.paymentId}`);

  const paidStatus = await (await fetch(`${base}/api/payments/${checkout.paymentId}`, {
    headers: { Cookie: teacherCookie },
  })).json();
  assert.equal(paidStatus.payment.status, 'paid');
  assert.equal(paidStatus.payment.amountRub, 10);
  assert.equal(paidStatus.payment.promoCode, 'demo_ten');
  assert.equal(paidStatus.tariff.status, 'active');
});
