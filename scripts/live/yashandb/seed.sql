CREATE USER studio_demo IDENTIFIED BY "Studio_demo123";
GRANT CONNECT, RESOURCE TO studio_demo;
GRANT CREATE VIEW TO studio_demo;
ALTER USER studio_demo QUOTA UNLIMITED ON USERS;
CREATE TABLE studio_demo.customers (
  id NUMBER(10) PRIMARY KEY,
  name VARCHAR2(60) NOT NULL,
  city VARCHAR2(40),
  signup_date DATE,
  balance NUMBER(10,2)
);
INSERT INTO studio_demo.customers VALUES (1, 'Ada Lovelace', 'London', DATE '2024-01-15', 120.50);
INSERT INTO studio_demo.customers VALUES (2, 'Alan Turing', 'Manchester', DATE '2024-02-03', 75.00);
INSERT INTO studio_demo.customers VALUES (3, 'Grace Hopper', 'New York', DATE '2024-03-21', 310.25);
INSERT INTO studio_demo.customers VALUES (4, 'Edsger Dijkstra', 'Rotterdam', DATE '2024-04-09', 42.10);
INSERT INTO studio_demo.customers VALUES (5, 'Barbara Liskov', 'Boston', DATE '2024-05-30', 198.00);
CREATE TABLE studio_demo.orders (
  order_id NUMBER(10) PRIMARY KEY,
  customer_id NUMBER(10) REFERENCES studio_demo.customers(id),
  amount NUMBER(10,2),
  ordered_at TIMESTAMP
);
INSERT INTO studio_demo.orders VALUES (101, 1, 20.00, TIMESTAMP '2024-06-01 10:00:00');
INSERT INTO studio_demo.orders VALUES (102, 3, 55.50, TIMESTAMP '2024-06-02 11:30:00');
INSERT INTO studio_demo.orders VALUES (103, 3, 12.75, TIMESTAMP '2024-06-03 09:15:00');
CREATE VIEW studio_demo.customer_totals AS
  SELECT c.id, c.name, NVL(SUM(o.amount), 0) AS total
  FROM studio_demo.customers c LEFT JOIN studio_demo.orders o ON o.customer_id = c.id
  GROUP BY c.id, c.name;
COMMIT;
SELECT * FROM studio_demo.customer_totals ORDER BY id;
