const express = require('express');
const Database = require('better-sqlite3');

const app = express();
const db = new Database('power.db');

app.get('/api/stations', (req, res) => {
  const rows = db.prepare('SELECT * FROM stations').all();
  res.json(rows);
});

app.get('/api/consumers', (req, res) => {
    const rows = db.prepare('SELECT * FROM consumers').all();
    res.json(rows);
})

app.get('/api/losses', (req, res) => {
    const rows = db.prepare('SELECT ((SELECT SUM(measurement) FROM station_measurements) - (SELECT SUM(consumption) FROM consumption)) * 100.0 / (SELECT SUM(measurement) FROM station_measurements) AS loss_percentage').all();
    res.json(rows);
})

app.listen(3000, () => console.log('Server running on port 3000'));