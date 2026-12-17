-- Demo data for the CUBRID live container: dba.flights and the view
-- dba.carrier_delays in the database demo. Safe to run again.
DROP VIEW IF EXISTS carrier_delays;
DROP TABLE IF EXISTS flights;
CREATE TABLE flights (
  flight_id INT AUTO_INCREMENT PRIMARY KEY,
  carrier VARCHAR(8) NOT NULL,
  flight_no INT NOT NULL,
  origin CHAR(3) NOT NULL,
  dest CHAR(3) NOT NULL,
  departs DATETIME NOT NULL,
  delay_minutes INT
);
INSERT INTO flights (carrier, flight_no, origin, dest, departs, delay_minutes) VALUES
  ('AA', 100, 'JFK', 'LAX', DATETIME '2026-12-01 07:30:00', 12),
  ('AA', 2401, 'MIA', 'JFK', DATETIME '2026-12-01 09:15:00', 0),
  ('DL', 405, 'ATL', 'SEA', DATETIME '2026-12-01 10:00:00', 45),
  ('DL', 88, 'JFK', 'ATL', DATETIME '2026-12-01 13:20:00', -5),
  ('UA', 1, 'SFO', 'ORD', DATETIME '2026-12-02 06:45:00', 30),
  ('UA', 917, 'ORD', 'DEN', DATETIME '2026-12-02 11:10:00', NULL),
  ('B6', 615, 'BOS', 'MCO', DATETIME '2026-12-02 15:05:00', 8),
  ('WN', 2244, 'DAL', 'HOU', DATETIME '2026-12-02 18:40:00', 22);
CREATE VIEW carrier_delays AS
  SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay, MAX(delay_minutes) AS max_delay
  FROM flights GROUP BY carrier;
GRANT SELECT ON flights TO studio;
GRANT SELECT ON carrier_delays TO studio;
COMMIT;
