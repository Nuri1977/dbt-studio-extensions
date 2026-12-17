-- Demo data for the OpenLink Virtuoso extension of Rosetta DBT Studio:
-- catalog Demo, owner demo (tables customers and orders, view
-- customer_totals) and a small RDF graph <urn:studio:demo> for SPARQL.
-- Run by the image on the first start (initdb.d), or by hand:
--   isql 1111 dba <password> /seed/seed.sql
-- isql reads the file byte by byte, so text beyond ASCII goes through
-- charset_recode (SQL) or \u escapes (SPARQL).
CREATE TABLE Demo.demo.customers (
  id INTEGER NOT NULL PRIMARY KEY,
  name NVARCHAR(60) NOT NULL,
  city NVARCHAR(40),
  country VARCHAR(2),
  joined DATE
);

CREATE TABLE Demo.demo.orders (
  id INTEGER IDENTITY PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES Demo.demo.customers (id),
  ordered DATETIME,
  amount DECIMAL(10,2),
  status VARCHAR(12)
);

CREATE VIEW Demo.demo.customer_totals AS
  SELECT c.name, c.country, COUNT(o.id) AS orders, SUM(o.amount) AS total
  FROM Demo.demo.customers c LEFT JOIN Demo.demo.orders o ON o.customer_id = c.id
  GROUP BY c.name, c.country;

INSERT INTO Demo.demo.customers VALUES (1, N'Ada Lovelace', N'London', 'GB', CAST('2024-03-01' AS DATE));
INSERT INTO Demo.demo.customers VALUES (2, N'Linus Torvalds', N'Portland', 'US', CAST('2024-05-17' AS DATE));
INSERT INTO Demo.demo.customers VALUES (3, N'Grace Hopper', N'Arlington', 'US', CAST('2024-07-09' AS DATE));
INSERT INTO Demo.demo.customers VALUES (4, charset_recode('Zoë Müller', 'UTF-8', '_WIDE_'), charset_recode('Zürich', 'UTF-8', '_WIDE_'), 'CH', CAST('2025-01-20' AS DATE));
INSERT INTO Demo.demo.customers VALUES (5, N'Kenji Sato', charset_recode('東京', 'UTF-8', '_WIDE_'), 'JP', CAST('2025-06-02' AS DATE));

INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (1, CAST('2026-01-05 09:30:00' AS DATETIME), 129.90, 'shipped');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (1, CAST('2026-02-11 14:05:00' AS DATETIME), 42.50, 'shipped');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (2, CAST('2026-02-20 11:00:00' AS DATETIME), 310.00, 'open');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (3, CAST('2026-03-02 16:45:00' AS DATETIME), 75.25, 'shipped');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (4, CAST('2026-03-15 08:10:00' AS DATETIME), 18.00, 'cancelled');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (5, CAST('2026-04-01 10:20:00' AS DATETIME), 560.75, 'open');
INSERT INTO Demo.demo.orders (customer_id, ordered, amount, status) VALUES (5, CAST('2026-04-09 19:55:00' AS DATETIME), 99.99, 'shipped');

SPARQL
PREFIX ex: <urn:studio:demo:>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
INSERT DATA { GRAPH <urn:studio:demo> {
  ex:ada a foaf:Person ; foaf:name "Ada Lovelace" ; ex:city "London" ; ex:knows ex:grace .
  ex:grace a foaf:Person ; foaf:name "Grace Hopper" ; ex:city "Arlington" ; ex:knows ex:linus .
  ex:linus a foaf:Person ; foaf:name "Linus Torvalds" ; ex:city "Portland" .
  ex:kenji a foaf:Person ; foaf:name "Kenji Sato"@en ; foaf:name "\u4F50\u85E4\u5065\u4E8C"@ja ; ex:city "Tokyo" .
} };
