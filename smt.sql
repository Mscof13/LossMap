SELECT * FROM readings AS a 
   JOIN meters AS b ON b.id = a.meter_id
   JOIN metering_points AS c ON c.id = b.metering_point_id WHERE c.id = 50 ORDER BY read_on;

SELECT substr(read_on, 1, 7) AS month, read_type, COUNT(*) FROM readings WHERE month >= '2025-03' GROUP BY month,read_type;

SELECT a.name, COUNT(b.id) FROM stations AS a LEFT JOIN station_energy as b ON a.id = b.station_id GROUP BY a.id;

SELECT a.station_id, date(a.day, '+1 day') AS missing_day
FROM station_energy AS a
WHERE NOT EXISTS (
    SELECT 1 FROM station_energy AS b
    WHERE b.station_id = a.station_id
      AND b.day = missing_day
) AND a.day < '2026-01-15';

SELECT COUNT(*) FROM (SELECT a.station_id, date(a.day, '+1 day') AS missing_day
FROM station_energy AS a
WHERE NOT EXISTS (
    SELECT 1 FROM station_energy AS b
    WHERE b.station_id = a.station_id
      AND b.day = missing_day
) AND a.day < '2026-01-15');

SELECT a.id, substr(c.read_on, 1, 7) AS month, c.register_export FROM metering_points AS a 
JOIN meters AS b ON a.id = b.metering_point_id
JOIN readings as c ON b.id = c.meter_id WHERE b.bidirectional = 1 ORDER BY read_on;

SELECT a.id, substr(c.read_on, 1, 7) AS month, c.register_export - LAG(register_export) OVER (ORDER BY read_on) FROM metering_points AS a 
JOIN meters AS b ON a.id = b.metering_point_id
JOIN readings as c ON b.id = c.meter_id WHERE b.bidirectional = 1 ORDER BY read_on LIMIT 1,-1;

CREATE TABLE monthly_consumption (
    id INTEGER,
    metering_point_id INTEGER,
    year,
    month,
    kWh,
    PRIMARY KEY(id),
    FOREIGN KEY(metering_point_id) REFERENCES metering_points(id));

SELECT * FROM (
    SELECT c.meter_id,
           b.metering_point_id,
           LAG(c.read_on) OVER w AS from_date,
           c.read_on AS to_date,
           (c.register_vt + COALESCE(c.register_nt, 0))
             - LAG(c.register_vt + COALESCE(c.register_nt, 0)) OVER w AS kwh,
           COALESCE(c.register_export, 0)
             - LAG(COALESCE(c.register_export, 0)) OVER w AS export_kwh
    FROM readings AS c
    JOIN meters AS b ON b.id = c.meter_id
    WHERE c.read_type != 'estimated'
    WINDOW w AS (PARTITION BY c.meter_id ORDER BY c.read_on)
)
WHERE from_date IS NOT NULL
ORDER BY meter_id, from_date LIMIT 10;

SELECT metering_point_id, MAX(gap_days) AS longest
FROM (
    SELECT b.metering_point_id,
           LAG(c.read_on) OVER w AS from_date,
           c.read_on AS to_date,
           julianday(c.read_on) - julianday(LAG(c.read_on) OVER w) AS gap_days
    FROM readings AS c
    JOIN meters AS b ON b.id = c.meter_id
    WHERE c.read_type != 'estimated'
    WINDOW w AS (PARTITION BY c.meter_id ORDER BY c.read_on)
)
WHERE 
GROUP BY metering_point_id;

WITH intervals AS (
    SELECT * FROM (
        SELECT b.metering_point_id,
               LAG(c.read_on) OVER w AS from_date,
               c.read_on AS to_date
        FROM readings AS c
        JOIN meters AS b ON b.id = c.meter_id
        WHERE c.read_type != 'estimated'
        WINDOW w AS (PARTITION BY c.meter_id ORDER BY c.read_on)
    )
    WHERE from_date IS NOT NULL
),
years AS (
    SELECT DISTINCT substr(read_on, 1, 4) AS year FROM readings
)
SELECT i.metering_point_id,
       y.year,
       MAX(julianday(i.to_date) - julianday(i.from_date)) AS longest_gap,
       MIN(i.from_date) <= y.year || '-01-01'
         AND MAX(i.to_date) > y.year || '-12-31'
         AND MAX(julianday(i.to_date) - julianday(i.from_date)) <= 70 AS clean
FROM intervals AS i
JOIN years AS y
  ON i.from_date <= y.year || '-12-31' AND i.to_date > y.year || '-01-01'
GROUP BY i.metering_point_id, y.year
ORDER BY i.metering_point_id, y.year;

SELECT station_id,
       CAST(substr(day, 1, 4) AS INTEGER) AS year,
       CAST(substr(day, 6, 2) AS INTEGER) AS month,
       COUNT(*) AS days_with_data,
       SUM(energy_kwh) * (julianday(date(MIN(day), 'start of month', '+1 month'))
                        - julianday(date(MIN(day), 'start of month')))
                       / COUNT(*) AS delivered
FROM station_energy
GROUP BY station_id, year, month;

SELECT metering_point_id,
       COUNT(*) AS days_with_data,
       (kwh - export_kwh) AS consumed
FROM monthly_consumption
GROUP BY metering_point_id, year, month;

WITH delivered AS (
    SELECT station_id,
           CAST(substr(day, 1, 4) AS INTEGER) AS year,
           CAST(substr(day, 6, 2) AS INTEGER) AS month,
           SUM(energy_kwh) * (julianday(date(MIN(day), 'start of month', '+1 month'))
                            - julianday(date(MIN(day), 'start of month')))
                           / COUNT(*) AS delivered
    FROM station_energy
    GROUP BY station_id, year, month
),
consumed AS (
    SELECT mp.station_id, c.year, c.month,
           SUM(c.kwh)          AS consumed,
           SUM(c.export_kwh)   AS export_kwh,
           MIN(c.days_covered) AS min_days,
           CAST(strftime('%d', date(printf('%04d-%02d-01', c.year, c.month),
                                    '+1 month', '-1 day')) AS INTEGER) AS days_in_month
    FROM monthly_consumption AS c
    JOIN metering_points AS mp ON mp.id = c.metering_point_id
    GROUP BY mp.station_id, c.year, c.month
)
SELECT c.station_id, c.year, c.month,
       d.delivered, c.consumed, c.export_kwh,
       (d.delivered + c.export_kwh - c.consumed) * 100.0
         / (d.delivered + c.export_kwh) AS loss_pct,
       SUM(d.delivered + c.export_kwh - c.consumed) OVER w * 100.0
         / SUM(d.delivered + c.export_kwh) OVER w AS loss_3m
FROM consumed AS c
LEFT JOIN delivered AS d
  ON d.station_id = c.station_id AND d.year = c.year AND d.month = c.month
WHERE c.min_days = c.days_in_month
WINDOW w AS (PARTITION BY c.station_id ORDER BY c.year, c.month ROWS 2 PRECEDING)
ORDER BY c.station_id, c.year, c.month;
