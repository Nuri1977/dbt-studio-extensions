CREATE DATABANK demobank;
CREATE SCHEMA demo;
CREATE TABLE demo.flights (
  flight_id INTEGER NOT NULL PRIMARY KEY,
  carrier CHAR(2) NOT NULL,
  flight_no VARCHAR(8) NOT NULL,
  origin CHAR(3) NOT NULL,
  dest CHAR(3) NOT NULL,
  departs TIMESTAMP(0) NOT NULL,
  delay_minutes INTEGER
) IN demobank;
INSERT INTO demo.flights VALUES (1, 'AA', 'AA100', 'JFK', 'LAX', TIMESTAMP '2026-12-01 08:00:00', 12);
INSERT INTO demo.flights VALUES (2, 'UA', 'UA215', 'SFO', 'ORD', TIMESTAMP '2026-12-01 09:30:00', 0);
INSERT INTO demo.flights VALUES (3, 'DL', 'DL404', 'ATL', 'SEA', TIMESTAMP '2026-12-01 11:15:00', 45);
INSERT INTO demo.flights VALUES (4, 'AA', 'AA732', 'DFW', 'MIA', TIMESTAMP '2026-12-01 13:05:00', 5);
INSERT INTO demo.flights VALUES (5, 'WN', 'WN1201', 'DEN', 'PHX', TIMESTAMP '2026-12-01 14:40:00', 30);
INSERT INTO demo.flights VALUES (6, 'B6', 'B6915', 'BOS', 'MCO', TIMESTAMP '2026-12-01 16:20:00', NULL);
INSERT INTO demo.flights VALUES (7, 'UA', 'UA88', 'EWR', 'SFO', TIMESTAMP '2026-12-01 18:00:00', 75);
INSERT INTO demo.flights VALUES (8, 'DL', 'DL1776', 'MSP', 'JFK', TIMESTAMP '2026-12-01 20:45:00', 2);
CREATE VIEW demo.delayed_flights AS
  SELECT carrier, flight_no, origin, dest, departs, delay_minutes
  FROM demo.flights WHERE delay_minutes >= 15;
COMMIT;
SELECT carrier, flight_no, delay_minutes FROM demo.delayed_flights ORDER BY delay_minutes DESC;
