// importer.js: reads a CSV in the LossMap import format, checks every row, and saves it.
//
// The files use NATURAL KEYS (station code, ED number, meter serial number), not our
// internal ids, because the utility exporting the data doesn't know our ids.
// This module turns them into ids while importing.
//
// FORMATS describes every file type. It's used for three things:
//   1. checking the files (here)
//   2. the format descriptions on the Import page (the browser asks for them)
//   3. the downloadable templates
// So the documentation can never get out of date with the checks.

const FORMATS = [
    {
        type: 'stations',
        title: 'Transformer stations',
        description: 'One row per TS 10/0.4 kV.',
        table: 'stations',
        key: ['code'],
        columns: [
            { name: 'code',      type: 'text', required: true,  about: 'Unique station code', example: 'TS-1043' },
            { name: 'name',      type: 'text', required: true,  about: 'Name shown on the map', example: 'centar' },
            { name: 'ts_type',   type: 'text', required: true,  about: 'Station type, e.g. STS (pole-mounted) or MBTS', example: 'MBTS' },
            { name: 'rated_kva', type: 'int',  required: true,  about: 'Transformer rating in kVA', example: '250' },
            { name: 'p0_kw',     type: 'num',  required: true,  about: 'No-load losses in kW', example: '0.65' },
            { name: 'pk_kw',     type: 'num',  required: true,  about: 'Load losses at rated load in kW', example: '3.25' },
            { name: 'has_meter', type: 'bool', required: true,  about: '1 = control meter at the TS, 0 = no meter', example: '1' },
            { name: 'lat',       type: 'num',  required: false, about: 'Latitude (for the map)', example: '43.9560' },
            { name: 'lng',       type: 'num',  required: false, about: 'Longitude (for the map)', example: '21.4010' },
        ],
    },
    {
        type: 'metering_points',
        title: 'Metering points (houses)',
        description: 'One row per place where energy is measured. It never moves and belongs to one station.',
        table: 'metering_points',
        key: ['ed_number'],
        columns: [
            { name: 'ed_number',    type: 'text', required: true,  about: 'Number printed on the bill', example: '2001234567' },
            { name: 'station_code', type: 'text', required: true,  about: 'Station it is connected to', example: 'TS-1043',
              ref: { table: 'stations', key: 'code', into: 'station_id' } },
            { name: 'address',      type: 'text', required: true,  about: 'Street and number', example: 'Vidovdanska 12' },
            { name: 'category',     type: ['household', 'commercial'], required: true, about: 'Type of customer', example: 'household' },
            { name: 'tariff',       type: ['two_rate', 'single'], required: true, about: 'two_rate = VT/NT meter', example: 'two_rate' },
            { name: 'heating_type', type: ['electric', 'wood', 'gas', 'heat_pump'], required: false, about: 'Leave empty if unknown', example: 'electric' },
        ],
    },
    {
        type: 'customers',
        title: 'Customers',
        description: 'Who had the contract at a metering point, and from when. When a house is sold, add a row for the new customer and fill valid_to for the old one.',
        table: 'customers',
        key: ['metering_point_id', 'valid_from'],
        columns: [
            { name: 'ed_number',  type: 'text', required: true,  about: 'Metering point', example: '2001234567',
              ref: { table: 'metering_points', key: 'ed_number', into: 'metering_point_id' } },
            { name: 'full_name',  type: 'text', required: true,  about: 'Customer name', example: 'Milan Jovanović' },
            { name: 'valid_from', type: 'date', required: true,  about: 'Contract start', example: '2015-03-01' },
            { name: 'valid_to',   type: 'date', required: false, about: 'Contract end, empty = still the customer', example: '' },
        ],
    },
    {
        type: 'meters',
        title: 'Meters',
        description: 'The physical devices. When a meter is replaced, fill removed_on for the old one and add a row for the new one.',
        table: 'meters',
        key: ['serial_number'],
        columns: [
            { name: 'serial_number', type: 'text', required: true,  about: 'Serial number of the device', example: 'SM-48213377' },
            { name: 'ed_number',     type: 'text', required: true,  about: 'Metering point it is installed at', example: '2001234567',
              ref: { table: 'metering_points', key: 'ed_number', into: 'metering_point_id' } },
            { name: 'meter_type',    type: ['electromechanical', 'electronic', 'smart'], required: true, about: 'Kind of meter', example: 'smart' },
            { name: 'bidirectional', type: 'bool', required: true,  about: '1 = also measures energy sent into the grid (solar)', example: '0' },
            { name: 'installed_on',  type: 'date', required: true,  about: 'Installation date', example: '2024-09-10' },
            { name: 'removed_on',    type: 'date', required: false, about: 'Removal date, empty = still installed', example: '' },
        ],
    },
    {
        type: 'readings',
        title: 'Meter readings',
        description: 'Register values as shown on the meter display (they only grow), not consumption.',
        table: 'readings',
        key: ['meter_id', 'read_on'],
        columns: [
            { name: 'serial_number',   type: 'text', required: true,  about: 'Meter that was read', example: 'SM-48213377',
              ref: { table: 'meters', key: 'serial_number', into: 'meter_id' } },
            { name: 'read_on',         type: 'date', required: true,  about: 'Reading date (value at the start of that day)', example: '2025-12-01' },
            { name: 'register_vt',     type: 'int',  required: true,  about: 'VT register in kWh (the only register on single-rate meters)', example: '45210' },
            { name: 'register_nt',     type: 'int',  required: false, about: 'NT register in kWh, empty for single-rate meters', example: '12877' },
            { name: 'register_export', type: 'int',  required: false, about: 'kWh sent into the grid, only for bidirectional meters', example: '' },
            { name: 'read_type',       type: ['remote', 'field', 'self', 'estimated'], required: true, about: 'Who read it', example: 'remote' },
        ],
    },
    {
        type: 'station_energy',
        title: 'Station control meter (daily energy)',
        description: 'Energy that left each station, one row per station per day.',
        table: 'station_energy',
        key: ['station_id', 'day'],
        columns: [
            { name: 'station_code', type: 'text', required: true, about: 'Station', example: 'TS-1043',
              ref: { table: 'stations', key: 'code', into: 'station_id' } },
            { name: 'day',          type: 'date', required: true, about: 'Day', example: '2025-12-01' },
            { name: 'energy_kwh',   type: 'num',  required: true, about: 'Energy delivered that day in kWh', example: '512.4' },
        ],
    },
    {
        type: 'inspections',
        title: 'Inspections',
        description: 'Results of field inspections of metering points.',
        table: 'inspections',
        key: ['metering_point_id', 'inspected_on'],
        columns: [
            { name: 'ed_number',    type: 'text', required: true,  about: 'Metering point that was inspected', example: '2001234567',
              ref: { table: 'metering_points', key: 'ed_number', into: 'metering_point_id' } },
            { name: 'inspected_on', type: 'date', required: true,  about: 'Inspection date', example: '2025-12-10' },
            { name: 'result',       type: 'text', required: true,  about: 'e.g. ok, meter_fault, tampering', example: 'ok' },
            { name: 'note',         type: 'text', required: false, about: 'Free text', example: '' },
        ],
    },
];


// ---------------------------------------------------------------------
// CSV reader: handles quotes ("Kralja Petra 34, ulaz 2"), Windows line endings,
// Excel's invisible BOM, and ; as separator (Excel with Serbian settings uses ;)
// ---------------------------------------------------------------------
function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    const firstLine = text.split('\n', 1)[0];
    const sep = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';

    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }   // "" inside quotes = one "
            else if (ch === '"') inQuotes = false;
            else field += ch;
        } else if (ch === '"') inQuotes = true;
        else if (ch === sep) { row.push(field); field = ''; }
        else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch !== '\r') field += ch;
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(f => f.trim() !== ''));    // skip empty lines
}


// ---------------------------------------------------------------------
// One cell: check it and turn it into the right value. Returns [value, error].
// ---------------------------------------------------------------------
function convert(col, raw) {
    const s = (raw ?? '').trim();
    if (s === '') return col.required ? [null, `${col.name} is empty`] : [null, null];

    if (Array.isArray(col.type)) {
        return col.type.includes(s) ? [s, null] : [null, `${col.name} '${s}' must be one of: ${col.type.join(', ')}`];
    }
    switch (col.type) {
        case 'text':
            return [s, null];
        case 'int':
            return /^-?\d+$/.test(s) ? [Number(s), null] : [null, `${col.name} '${s}' is not a whole number`];
        case 'num': {
            const t = s.replace(',', '.');                    // 12,5 → 12.5
            return /^-?\d+(\.\d+)?$/.test(t) ? [Number(t), null] : [null, `${col.name} '${s}' is not a number`];
        }
        case 'bool':
            return s === '0' || s === '1' ? [Number(s), null] : [null, `${col.name} '${s}' must be 0 or 1`];
        case 'date': {
            const d = new Date(s + 'T00:00:00Z');                     // 2025-02-30 isn't a real day
            const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s;
            return ok ? [s, null] : [null, `${col.name} '${s}' is not a date like 2025-12-31`];
        }
    }
}


// ---------------------------------------------------------------------
// Import one file. All rows are checked first; if anything is wrong, nothing is saved.
// ---------------------------------------------------------------------
function importCsv(db, type, text) {
    const f = FORMATS.find(x => x.type === type);
    if (!f) return { ok: false, errors: [`Unknown file type '${type}'.`] };

    const rows = parseCsv(text ?? '');
    if (rows.length < 2) return { ok: false, errors: ['The file has no data rows.'] };

    // Header: column names in any order
    const header = rows[0].map(h => h.trim().toLowerCase());
    const missing = f.columns.filter(c => !header.includes(c.name)).map(c => c.name);
    if (missing.length > 0) return { ok: false, errors: [`Missing columns: ${missing.join(', ')}`] };
    const ignored = header.filter(h => !f.columns.some(c => c.name === h));
    const position = {};
    f.columns.forEach(c => { position[c.name] = header.indexOf(c.name); });

    // Lookups for natural keys → ids, e.g. 'TS-1043' → 1
    const lookups = {};
    for (const c of f.columns.filter(c => c.ref)) {
        const pairs = db.prepare(`SELECT ${c.ref.key} AS k, id FROM ${c.ref.table}`).all();
        lookups[c.name] = new Map(pairs.map(p => [String(p.k), p.id]));
    }

    // Check every row
    const errors = [];
    const records = [];
    for (let i = 1; i < rows.length; i++) {
        const record = {};
        for (const c of f.columns) {
            const [value, error] = convert(c, rows[i][position[c.name]]);
            if (error) { errors.push(`Row ${i + 1}: ${error}`); continue; }
            if (c.ref && value !== null) {
                const id = lookups[c.name].get(value);
                if (id === undefined) {
                    errors.push(`Row ${i + 1}: ${c.name} '${value}' doesn't exist. Import ${c.ref.table} first.`);
                    continue;
                }
                record[c.ref.into] = id;
            } else {
                record[c.name] = value;
            }
        }
        records.push(record);
        if (errors.length >= 20) { errors.push('Stopped after 20 errors.'); break; }
    }
    if (errors.length > 0) return { ok: false, rows: rows.length - 1, errors };

    // Save: insert new rows, update existing ones (same key).
    // COALESCE: an empty cell never erases a value that's already in the database.
    const cols = f.columns.map(c => c.ref ? c.ref.into : c.name);
    const others = cols.filter(c => !f.key.includes(c));
    const upsert = db.prepare(`
        INSERT INTO ${f.table} (${cols.join(', ')})
        VALUES (${cols.map(c => '@' + c).join(', ')})
        ON CONFLICT (${f.key.join(', ')}) DO UPDATE SET
            ${others.map(c => `${c} = COALESCE(excluded.${c}, ${c})`).join(', ')}
    `);
    const count = () => db.prepare(`SELECT COUNT(*) AS n FROM ${f.table}`).get().n;

    const before = count();
    db.transaction(() => { for (const r of records) upsert.run(r); })();
    const added = count() - before;

    return {
        ok: true,
        rows: records.length,
        added,
        updated: records.length - added,
        warnings: ignored.length ? [`Ignored unknown columns: ${ignored.join(', ')}`] : [],
    };
}

module.exports = { FORMATS, importCsv };
