CREATE DATABASE demo WITH LOG;
DATABASE demo;
CREATE TABLE flights (
  id SERIAL PRIMARY KEY,
  carrier CHAR(2) NOT NULL,
  flight_no INTEGER NOT NULL,
  origin CHAR(3) NOT NULL,
  dest CHAR(3) NOT NULL,
  departs DATETIME YEAR TO MINUTE NOT NULL,
  delay_minutes INTEGER,
  fare DECIMAL(8,2)
);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('AA', 100, 'JFK', 'LAX', '2026-12-01 08:00', 12, 329.00);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('DL', 220, 'ATL', 'SEA', '2026-12-01 09:15', 0, 289.50);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('UA', 335, 'ORD', 'SFO', '2026-12-01 10:30', 45, 310.25);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('WN', 412, 'DAL', 'HOU', '2026-12-01 11:05', 5, 89.00);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('AA', 518, 'MIA', 'BOS', '2026-12-01 13:40', 30, 215.75);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('B6', 623, 'JFK', 'FLL', '2026-12-01 15:20', 0, 159.00);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('DL', 731, 'DTW', 'MSP', '2026-12-01 17:55', 18, 140.40);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes, fare) VALUES ('UA', 846, 'DEN', 'IAH', '2026-12-01 19:10', 62, 199.99);
CREATE VIEW carrier_delays (carrier, flights, avg_delay, max_delay) AS
  SELECT carrier, COUNT(*), AVG(delay_minutes), MAX(delay_minutes) FROM flights GROUP BY carrier;
