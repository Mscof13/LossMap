const fs = require('fs');
const express = require('express');
const Database = require('better-sqlite3');
const build = require('./build');
const { FORMATS, importCsv } = require('./importer');

const app = express();
app.use(express.static('public'));
const db = new Database('lossmap.db');

// Create any missing tables and indexes (safe to run every time: IF NOT EXISTS)
db.exec(fs.readFileSync('schema.sql', 'utf8'));

// Words used below:
//   house    = metering point (metering_points): the place that has a meter
//   customer = the person with the contract for a house (customers); a house can change customers


// The newest COMPLETE month in the data, as one number: year * 12 + month.
// station_balance only contains complete months, so take it from there.
function latestMonth() {
    return db.prepare('SELECT MAX(year * 12 + month) FROM station_balance').pluck().get();
}


// All stations
app.get('/api/stations', (req, res) => {
    res.json(db.prepare('SELECT * FROM stations').all());
});

// One station
app.get('/api/stations/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM stations WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Station not found' });
    res.json(row);
});

// Monthly balance of one station: delivered, consumed, export, loss this month, loss over 3 months
app.get('/api/monthly_losses/:id', (req, res) => {
    const rows = db.prepare(`
        SELECT year, month, delivered, consumed, export_kwh, loss_pct, loss_3m
        FROM station_balance
        WHERE station_id = ?
        ORDER BY year, month
    `).all(req.params.id);
    res.json(rows);
});

// Houses of a station, with the CURRENT customer's name (valid_to IS NULL)
app.get('/api/stations/:id/houses', (req, res) => {
    const rows = db.prepare(`
        SELECT mp.id, cu.full_name AS name, mp.address, mp.category, mp.heating_type
        FROM metering_points AS mp
        JOIN customers AS cu ON cu.metering_point_id = mp.id AND cu.valid_to IS NULL
        WHERE mp.station_id = ?
        ORDER BY mp.id
    `).all(req.params.id);
    res.json(rows);
});

// One house
app.get('/api/houses/:id', (req, res) => {
    const row = db.prepare(`
        SELECT mp.*, cu.full_name AS name, cu.valid_from AS customer_since
        FROM metering_points AS mp
        JOIN customers AS cu ON cu.metering_point_id = mp.id AND cu.valid_to IS NULL
        WHERE mp.id = ?
    `).get(req.params.id);
    if (!row) return res.status(404).json({ error: 'House not found' });
    res.json(row);
});

// Monthly consumption history of one house
app.get('/api/houses/:id/consumption', (req, res) => {
    const rows = db.prepare(`
        SELECT year, month, kwh, export_kwh, days_covered, longest_interval
        FROM monthly_consumption
        WHERE metering_point_id = ?
        ORDER BY year, month
    `).all(req.params.id);
    res.json(rows);
});

// Field inspections of one house, newest first
app.get('/api/houses/:id/inspections', (req, res) => {
    const rows = db.prepare(`
        SELECT inspected_on, result, note
        FROM inspections
        WHERE metering_point_id = ?
        ORDER BY inspected_on DESC
    `).all(req.params.id);
    res.json(rows);
});

// For every house of a station: last 3 complete months vs the same 3 months a year earlier
app.get('/api/stations/:id/drops', (req, res) => {
    const rows = db.prepare(`
        SELECT mp.id, cu.full_name AS name,
               SUM(CASE WHEN mc.year * 12 + mc.month BETWEEN @T - 2  AND @T      THEN mc.kwh ELSE 0 END) AS recent,
               SUM(CASE WHEN mc.year * 12 + mc.month BETWEEN @T - 14 AND @T - 12 THEN mc.kwh ELSE 0 END) AS last_year
        FROM metering_points AS mp
        JOIN customers AS cu ON cu.metering_point_id = mp.id AND cu.valid_to IS NULL
        JOIN monthly_consumption AS mc ON mc.metering_point_id = mp.id
        WHERE mp.station_id = @id
        GROUP BY mp.id
        ORDER BY mp.id
    `).all({ T: latestMonth(), id: req.params.id });
    res.json(rows);
});

// ---------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------

// The file formats (the Import page builds its descriptions and templates from these)
app.get('/api/import/formats', (req, res) => {
    res.json(FORMATS.map(f => ({ type: f.type, title: f.title, description: f.description, columns: f.columns })));
});

// Import one CSV file. The body is the file's text.
app.post('/api/import/:type', express.text({ type: '*/*', limit: '50mb' }), (req, res) => {
    const result = importCsv(db, req.params.type, req.body);
    res.status(result.ok ? 200 : 400).json(result);
});

// Recalculate monthly consumption and station balances (after importing)
app.post('/api/rebuild', (req, res) => {
    res.json(build(db));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
