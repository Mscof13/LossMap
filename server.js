const express = require('express');
const Database = require('better-sqlite3');

const app = express();
app.use(express.static('public'));
const db = new Database('power.db');

app.get('/api/stations', (req, res) => {
  const rows = db.prepare('SELECT * FROM stations').all();
  res.json(rows);
});

app.get('/api/stations/:id', (req, res) => {
  const rows = db.prepare('SELECT * FROM stations WHERE id = ?').all(req.params.id);
  res.json(rows);
});

app.get('/api/consumers', (req, res) => {
    const rows = db.prepare('SELECT * FROM consumers').all();
    res.json(rows);
})

app.get('/api/consumers/:id', (req, res) => {
    const rows = db.prepare('SELECT * FROM consumers WHERE id = ?').all(req.params.id);
    res.json(rows);
})

app.get('/api/stations/:id/consumers', (req, res) => {
    const rows = db.prepare('SELECT id, name FROM consumers WHERE station_id = ?').all(req.params.id);
    res.json(rows);
})

app.get('/api/consumers/:id/consumption', (req, res) => {
    const rows = db.prepare(`SELECT a.name, b.year, b.month, b.consumption FROM consumers AS a 
        JOIN consumption AS b ON a.id = b.consumer_id
        WHERE b.consumer_id = ? ORDER BY year,month`).all(req.params.id);
    res.json(rows);
})

app.get('/api/losses/:id', (req, res) => {
    const rows = db.prepare(`SELECT ((SELECT SUM(measurement) FROM station_measurements WHERE station_id = ?) - (SELECT SUM(consumption) FROM consumption WHERE consumer_id IN (SELECT id FROM consumers WHERE station_id = ?))) * 100.0 / (SELECT SUM(measurement) FROM station_measurements WHERE station_id = ?) AS loss_percentage`).get(req.params.id, req.params.id, req.params.id);
    res.json(rows);
})

app.get('/api/monthly_losses/:id', (req, res) => {
    const rows = db.prepare(`
    SELECT a.year, a.month,
        a.measurement AS delivered,
        b.consumed,
        ROUND((a.measurement - b.consumed) * 100.0 / a.measurement, 1) AS loss_percentage
    FROM station_measurements AS a
    JOIN (
        SELECT year, month, SUM(consumption) AS consumed FROM consumption WHERE consumer_id IN (SELECT id FROM consumers WHERE station_id = ?) GROUP BY month,year
    ) AS b
    ON a.year = b.year AND a.month = b.month
    WHERE a.station_id = ? ORDER BY a.year, a.month`).all(req.params.id, req.params.id);
    res.json(rows);
})

app.get('/api/stations/:id/drops', (req, res) => {
    const T = db.prepare('SELECT MAX(year*12 + month) AS T FROM consumption').get().T;

    const rows = db.prepare(`
        SELECT a.id, a.name,
            SUM(CASE WHEN b.year*12 + b.month BETWEEN @T - 2  AND @T      THEN b.consumption ELSE 0 END) AS recent,
            SUM(CASE WHEN b.year*12 + b.month BETWEEN @T - 14 AND @T - 12 THEN b.consumption ELSE 0 END) AS last_year
        FROM consumers AS a
        JOIN consumption AS b ON a.id = b.consumer_id
        WHERE a.station_id = @id
        GROUP BY a.id
    `).all({ T: T, id: req.params.id });

    res.json(rows);
});

app.listen(3000, () => console.log('Server running on port 3000'));