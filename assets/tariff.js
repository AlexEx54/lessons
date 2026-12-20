(() => {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const TRIAL_DAYS = 14;
  const EXPIRED_TRIAL_NOTE = 'Ваши классы, заметки, библиотека уроков и видеозвонки остаются доступны. Чтобы планировать новые занятия с учениками, оформите подписку.';

  const TARIFF_PLANS = Object.freeze([
    Object.freeze({
      id: '1m',
      months: 1,
      title: '1 месяц',
      monthlyPrice: 690,
      totalPrice: 690,
      billingSuffix: 'раз в месяц',
      savings: 0,
      featured: false,
    }),
    Object.freeze({
      id: '6m',
      months: 6,
      title: '6 месяцев',
      monthlyPrice: 620,
      totalPrice: 3720,
      billingSuffix: 'за полгода',
      savings: 420,
      featured: true,
    }),
    Object.freeze({
      id: '12m',
      months: 12,
      title: '1 год',
      monthlyPrice: 550,
      totalPrice: 6600,
      billingSuffix: 'за год',
      savings: 1680,
      featured: false,
    }),
  ]);

  function findTariffPlan(planId) {
    return TARIFF_PLANS.find(plan => plan.id === planId) || null;
  }

  function getUserTariff(user, now = Date.now()) {
    if (user.role !== 'teacher') return null;
    const nowMs = Number(now);
    const trialEndsAtMs = Date.parse(user.created_at) + TRIAL_DAYS * DAY_MS;
    const trialEndsAt = new Date(trialEndsAtMs).toISOString();
    const subscriptionEndsAt = user.subscription_ends_at || null;
    const subscriptionEndsAtMs = subscriptionEndsAt ? Date.parse(subscriptionEndsAt) : NaN;
    if (subscriptionEndsAtMs > nowMs) {
      return {
        status: 'active',
        trialEndsAt,
        subscriptionEndsAt,
        daysLeft: Math.ceil((subscriptionEndsAtMs - nowMs) / DAY_MS),
      };
    }
    const remainingMs = trialEndsAtMs - nowMs;
    const daysLeft = remainingMs > 0 ? Math.ceil(remainingMs / DAY_MS) : 0;
    return {
      status: daysLeft > 0 ? 'trial' : 'expired',
      trialEndsAt,
      subscriptionEndsAt,
      daysLeft,
    };
  }

  function canScheduleLessons(user) {
    return !user?.tariff || user.tariff.status === 'trial' || user.tariff.status === 'active';
  }

  function formatDays(days) {
    const mod100 = days % 100;
    const mod10 = days % 10;
    if (mod100 >= 11 && mod100 <= 14) return `${days} дней`;
    if (mod10 === 1) return `${days} день`;
    if (mod10 >= 2 && mod10 <= 4) return `${days} дня`;
    return `${days} дней`;
  }

  function formatRubles(amount) {
    return `${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0₽`;
  }

  function formatDateRu(value) {
    const date = value instanceof Date ? value : new Date(value);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  }

  function addMonthsUtc(baseDate, months) {
    const targetYear = baseDate.getUTCFullYear();
    const targetMonth = baseDate.getUTCMonth() + months;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return new Date(Date.UTC(
      targetYear,
      targetMonth,
      Math.min(baseDate.getUTCDate(), lastDay),
      baseDate.getUTCHours(),
      baseDate.getUTCMinutes(),
      baseDate.getUTCSeconds(),
      baseDate.getUTCMilliseconds(),
    ));
  }

  function getSubscriptionStartDate(tariff, now = Date.now()) {
    if (tariff.status === 'active' && tariff.subscriptionEndsAt) return new Date(tariff.subscriptionEndsAt);
    if (tariff.status === 'trial') return new Date(tariff.trialEndsAt);
    return new Date(now);
  }

  function getSubscriptionEndDate(plan, tariff, now = Date.now()) {
    return addMonthsUtc(getSubscriptionStartDate(tariff, now), plan.months);
  }

  const api = Object.freeze({
    EXPIRED_TRIAL_NOTE,
    TRIAL_DAYS,
    TARIFF_PLANS,
    canScheduleLessons,
    findTariffPlan,
    formatDateRu,
    formatDays,
    formatRubles,
    getSubscriptionEndDate,
    getSubscriptionStartDate,
    getUserTariff,
  });

  if (typeof window !== 'undefined') window.Tariff = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
