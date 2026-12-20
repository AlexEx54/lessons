ALTER TABLE users ADD COLUMN subscription_ends_at TEXT;

CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL CHECK (length(plan_id) > 0),
  promo_code TEXT,
  amount_rub INTEGER NOT NULL CHECK (amount_rub > 0),
  months INTEGER NOT NULL CHECK (months > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  period_starts_at TEXT,
  period_ends_at TEXT
) STRICT;

CREATE INDEX idx_payments_user_created ON payments(user_id, created_at DESC);
