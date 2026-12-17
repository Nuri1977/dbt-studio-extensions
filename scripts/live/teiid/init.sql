-- Demo data for the Teiid live tests and screenshots. H2 runs this script
-- each time Teiid opens a connection to the source (INIT=RUNSCRIPT), so
-- every statement is safe to repeat.
CREATE TABLE IF NOT EXISTS "customers" (
  "id" INT PRIMARY KEY,
  "name" VARCHAR(100) NOT NULL,
  "country" CHAR(2),
  "signed_up" DATE,
  "credit" DECIMAL(10,2)
);
CREATE TABLE IF NOT EXISTS "orders" (
  "id" INT PRIMARY KEY,
  "customer_id" INT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "ordered_at" TIMESTAMP,
  CONSTRAINT "orders_customer_fk" FOREIGN KEY ("customer_id") REFERENCES "customers" ("id")
);
-- Rows the live tests write and delete through Teiid.
CREATE TABLE IF NOT EXISTS "studio_live_orders" (
  "id" BIGINT PRIMARY KEY,
  "customer" VARCHAR(40),
  "amount" DECIMAL(10,2),
  "ordered" TIMESTAMP
);
MERGE INTO "customers" KEY ("id") VALUES
  (1, 'Ada Lovelace', 'GB', DATE '2025-01-15', 1200.00),
  (2, 'Grace Hopper', 'US', DATE '2025-02-03', 850.50),
  (3, 'Linus Torvalds', 'FI', DATE '2025-03-21', 400.00),
  (4, 'Margaret Hamilton', 'US', DATE '2025-04-09', 2300.75),
  (5, 'Edsger Dijkstra', 'NL', DATE '2025-05-30', 0.00);
MERGE INTO "orders" KEY ("id") VALUES
  (101, 1, 120.00, TIMESTAMP '2026-01-02 09:15:00'),
  (102, 1, 75.25, TIMESTAMP '2026-01-20 14:02:11'),
  (103, 2, 310.40, TIMESTAMP '2026-02-11 08:30:00'),
  (104, 4, 999.99, TIMESTAMP '2026-03-05 17:45:30'),
  (105, 4, 42.00, TIMESTAMP '2026-03-06 10:00:00'),
  (106, 3, 18.50, TIMESTAMP '2026-04-01 12:00:00');
