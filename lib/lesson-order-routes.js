'use strict';

const { json, readJsonBody, readRawBody } = require('./http.js');
const { createLessonOrder, deliverLessonOrder, listOpenOrders, orderQuota } = require('./lesson-order-store.js');
const { sendLessonOrder, sendLessonReady } = require('./mailer.js');

const PATH = /^\/api\/lesson-orders(?:\/(open)|\/(\d{1,9})\/(delivery))?$/;
// A cover in base64 is above the limit of an ordinary request.
const MAX_DELIVERY_BYTES = 7 * 1024 * 1024;

// «Урок на заказ». For a teacher: GET tells how many lessons they may still order, POST places an order.
// For admins: GET /open lists the orders to make, POST /:id/delivery gives the lesson of a draft to the teacher.
// Letters go out after the answer: what they tell about is saved whether or not they arrive.
function createLessonOrderRoutes({ database, draftAssetsDirectory, mediaDirectory, requireUser, requireAdmin }) {
  const letterFailed = (what, id) => error => console.error(`Cannot send ${what}:`, id, error.code ?? error.message);

  function writeToAdmins(teacher, { id, text }) {
    const admins = database.prepare("SELECT email FROM users WHERE role = 'admin' AND status = 'active'").all();
    if (!admins.length) return;
    sendLessonOrder(admins.map(admin => admin.email), { id, text, teacher }).catch(letterFailed('a lesson order to admins', id));
  }

  const quota = (_req, res, teacher) => json(res, 200, { quota: orderQuota(teacher, database) });

  async function place(req, res, teacher) {
    const { created, changed, quota: left, ...order } = createLessonOrder(teacher, await readJsonBody(req), database);
    json(res, created ? 201 : 200, { quota: left, changed });
    if (created) writeToAdmins(teacher, order);
  }

  const listOpen = (_req, res) => json(res, 200, { orders: listOpenOrders(database) });

  async function deliver(req, res, admin, id) {
    let input;
    try { input = JSON.parse((await readRawBody(req, MAX_DELIVERY_BYTES)).toString('utf8')); }
    catch (error) { throw Object.assign(new Error('Некорректные данные урока.'), { statusCode: error.statusCode ?? 400 }); }
    const { email, ...delivery } = await deliverLessonOrder(id, admin, input, { database, draftAssetsDirectory, mediaDirectory });
    json(res, 200, { delivery: { ...delivery, emailed: Boolean(email) } });
    if (email) sendLessonReady(email, delivery, mediaDirectory).catch(letterFailed('a letter about a ready lesson', id));
  }

  function findAction(method, [, open, , delivery]) {
    if (open) return method === 'GET' && { run: listOpen, signIn: requireAdmin };
    if (delivery) return method === 'POST' && { run: deliver, signIn: requireAdmin };
    return { GET: { run: quota, signIn: requireUser }, POST: { run: place, signIn: requireUser } }[method];
  }

  async function handle(req, res, pathname) {
    const match = pathname.match(PATH);
    const action = match && findAction(req.method, match);
    if (!action) return false;
    const user = action.signIn(req, res);
    if (!user) return true;
    try {
      await action.run(req, res, user, Number(match[2]));
    } catch (error) {
      if (!error.statusCode) console.error('Lesson orders:', req.method, pathname, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не получилось. Попробуйте ещё раз.' });
    }
    return true;
  }

  return { handle };
}

module.exports = { createLessonOrderRoutes };
