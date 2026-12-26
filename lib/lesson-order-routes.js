'use strict';

const { json, readJsonBody } = require('./http.js');
const { createLessonOrder, orderQuota } = require('./lesson-order-store.js');
const { sendLessonOrder } = require('./mailer.js');

const PATH = '/api/lesson-orders';

// «Урок на заказ»: GET tells how many lessons the teacher may still order, POST places an order.
function createLessonOrderRoutes({ database, requireUser }) {
  // The bell shows only on the site, so admins also get a letter. The order is saved whether or not it goes out.
  function writeToAdmins(teacher, { id, text }) {
    const admins = database.prepare("SELECT email FROM users WHERE role = 'admin' AND status = 'active'").all();
    if (!admins.length) return;
    sendLessonOrder(admins.map(admin => admin.email), { id, text, teacher })
      .catch(error => console.error('Cannot send a lesson order to admins:', id, error.code ?? error.message));
  }

  async function handle(req, res, pathname) {
    if (pathname !== PATH || !['GET', 'POST'].includes(req.method)) return false;
    const teacher = requireUser(req, res);
    if (!teacher) return true;
    try {
      if (req.method === 'GET') {
        json(res, 200, { quota: orderQuota(teacher, database) });
        return true;
      }
      const { created, quota, ...order } = createLessonOrder(teacher, await readJsonBody(req), database);
      json(res, created ? 201 : 200, { quota });
      if (created) writeToAdmins(teacher, order);
    } catch (error) {
      if (!error.statusCode) console.error('Lesson orders:', req.method, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось отправить заказ. Попробуйте ещё раз.' });
    }
    return true;
  }

  return { handle };
}

module.exports = { createLessonOrderRoutes };
