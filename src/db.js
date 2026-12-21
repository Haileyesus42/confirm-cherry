import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// All money is stored as integer santim (1 birr = 100 santim).
// The audit trail is protected by the database itself:
//  - events can never be updated or deleted
//  - orders, order items and payments can never be deleted
//  - a paid or cancelled order can never change again
//  - a payment's amount/reference never change, and it can be linked to an order only once
const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('cashier','owner')),
  pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_am TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price > 0),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('chapa','mock','sms')),
  trust TEXT NOT NULL CHECK (trust IN ('api','sms')),
  provider_ref TEXT NOT NULL,
  tx_ref TEXT,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'ETB',
  payer TEXT,
  channel TEXT,
  received_at TEXT NOT NULL,
  order_id INTEGER REFERENCES orders(id),
  issue TEXT,
  raw TEXT,
  UNIQUE (source, provider_ref)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  no INTEGER NOT NULL,
  cashier_id INTEGER NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  status TEXT NOT NULL CHECK (status IN ('awaiting','paid','cancelled')),
  method TEXT CHECK (method IN ('digital','cash')),
  tx_ref TEXT UNIQUE,
  checkout_url TEXT,
  payment_id INTEGER REFERENCES payments(id),
  cancel_reason TEXT,
  closed_at TEXT,
  closed_by INTEGER REFERENCES staff(id),
  UNIQUE (day, no)
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER REFERENCES products(id),
  name_en TEXT NOT NULL,
  name_am TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  day TEXT NOT NULL,
  actor TEXT,
  type TEXT NOT NULL,
  order_id INTEGER,
  payment_id INTEGER,
  data TEXT
);

CREATE TABLE IF NOT EXISTS cash_counts (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  counted_by INTEGER NOT NULL REFERENCES staff(id),
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  issue_key TEXT NOT NULL,
  reviewed_by INTEGER NOT NULL REFERENCES staff(id),
  note TEXT,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE INDEX IF NOT EXISTS orders_day ON orders(day);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS payments_day ON payments(day);
CREATE INDEX IF NOT EXISTS events_day ON events(day);

CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

CREATE TRIGGER IF NOT EXISTS orders_no_delete BEFORE DELETE ON orders
BEGIN SELECT RAISE(ABORT, 'orders cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS orders_closed BEFORE UPDATE ON orders
WHEN OLD.status IN ('paid','cancelled')
BEGIN SELECT RAISE(ABORT, 'order is closed'); END;
CREATE TRIGGER IF NOT EXISTS orders_fixed BEFORE UPDATE ON orders
WHEN NEW.total <> OLD.total OR NEW.cashier_id <> OLD.cashier_id OR NEW.created_at <> OLD.created_at OR NEW.no <> OLD.no OR NEW.day <> OLD.day
BEGIN SELECT RAISE(ABORT, 'order details cannot change'); END;

CREATE TRIGGER IF NOT EXISTS items_no_update BEFORE UPDATE ON order_items
BEGIN SELECT RAISE(ABORT, 'order items cannot change'); END;
CREATE TRIGGER IF NOT EXISTS items_no_delete BEFORE DELETE ON order_items
BEGIN SELECT RAISE(ABORT, 'order items cannot be deleted'); END;

CREATE TRIGGER IF NOT EXISTS payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'payments cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS payments_fixed BEFORE UPDATE ON payments
WHEN NEW.amount <> OLD.amount OR NEW.provider_ref <> OLD.provider_ref OR NEW.source <> OLD.source
  OR NEW.received_at <> OLD.received_at OR (OLD.order_id IS NOT NULL AND NEW.order_id IS NOT OLD.order_id)
BEGIN SELECT RAISE(ABORT, 'payment details cannot change'); END;

CREATE TRIGGER IF NOT EXISTS cash_no_change BEFORE UPDATE ON cash_counts
BEGIN SELECT RAISE(ABORT, 'cash counts are append-only'); END;
CREATE TRIGGER IF NOT EXISTS cash_no_delete BEFORE DELETE ON cash_counts
BEGIN SELECT RAISE(ABORT, 'cash counts are append-only'); END;
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

// Run fn inside a transaction (node:sqlite has no helper for this).
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
