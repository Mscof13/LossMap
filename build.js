// build.js: turns register readings into monthly consumption per metering point,
// then calculates the energy balance of every station.
//
// Two ways to use it:
//   node build.js              → runs on lossmap.db and prints a summary
//   require('./build')(db)     → the server calls it after an import

function build(db) {
    const DAY = 24 * 60 * 60 * 1000;   // one day in milliseconds
    const MAX_CLEAN_GAP = 70;          // a year is "clean" if no interval in it is longer than this (days)


    // =====================================================================
    // 1. INTERVALS: every pair of neighbouring ACTUAL readings on the same meter
    // =====================================================================
    const intervals = db.prepare(`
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
        ORDER BY meter_id, from_date
    `).all();

    // All days of an interval: from_date included, to_date NOT included
    // (to_date is the first day of the next interval).
    function dayList(from, to) {
        const start = new Date(from).getTime();
        const n = (new Date(to).getTime() - start) / DAY;
        const days = [];
        for (let k = 0; k < n; k++) {
            days.push(new Date(start + k * DAY).toISOString().slice(0, 10));   // 'YYYY-MM-DD'
        }
        return days;
    }

    // Number of days in a month (month = 1..12). "Day 0" of the next month = last day of this one.
    function daysInMonth(year, month) {
        return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }


    // =====================================================================
    // 2. HISTORY: split every interval EVENLY by day → monthly['mp|YYYY-MM']
    //    (only used to build coefficients from clean years, where intervals are short)
    // =====================================================================
    const monthly = {};
    for (const s of intervals) {
        const days = dayList(s.from_date, s.to_date);
        for (const d of days) {
            const key = `${s.metering_point_id}|${d.slice(0, 7)}`;
            monthly[key] = (monthly[key] ?? 0) + s.kwh / days.length;
        }
    }


    // =====================================================================
    // 3. CLEAN YEARS: one query for every house and every year → cleanYears[mp] = ['2024', ...]
    // =====================================================================
    function findCleanYears() {
        const rows = db.prepare(`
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
                   MIN(i.from_date) <= y.year || '-01-01'
                     AND MAX(i.to_date) > y.year || '-12-31'
                     AND MAX(julianday(i.to_date) - julianday(i.from_date)) <= ${MAX_CLEAN_GAP} AS clean
            FROM intervals AS i
            JOIN years AS y
              ON i.from_date <= y.year || '-12-31' AND i.to_date > y.year || '-01-01'
            GROUP BY i.metering_point_id, y.year
        `).all();

        const cleanYears = {};
        for (const r of rows) {
            if (r.clean) {
                cleanYears[r.metering_point_id] ??= [];
                cleanYears[r.metering_point_id].push(r.year);
            }
        }
        return cleanYears;
    }
    const cleanYears = findCleanYears();


    // =====================================================================
    // 4. COEFFICIENTS for every clean year → coef[year][mp] = {1: k1, ..., 12: k12}
    // =====================================================================
    function getProfile(id, year) {
        const profile = {};
        let total = 0;
        for (let m = 1; m <= 12; m++) {
            total += monthly[`${id}|${year}-${String(m).padStart(2, '0')}`];
        }
        for (let m = 1; m <= 12; m++) {
            profile[m] = monthly[`${id}|${year}-${String(m).padStart(2, '0')}`] / total;
        }
        return profile;
    }

    const coef = {};
    for (const [id, years] of Object.entries(cleanYears)) {
        for (const year of years) {
            coef[year] ??= {};
            coef[year][id] = getProfile(id, year);
        }
    }


    // =====================================================================
    // 5. PREDICT PROFILE: which 12 coefficients to use for house `id` in `year`
    // =====================================================================
    const heating = {};
    for (const r of db.prepare('SELECT id, heating_type FROM metering_points').all()) {
        heating[r.id] = r.heating_type;                  // 'electric', 'wood', ... or null
    }

    function calAvg(arr) {
        let sum = 0;
        for (const x of arr) sum += x;
        return sum / arr.length;
    }

    // Average of several profiles, month by month (column means)
    function averageProfiles(profiles) {
        const avgProf = {};
        for (let m = 1; m <= 12; m++) {
            avgProf[m] = calAvg(profiles.map(p => p[m]));
        }
        return avgProf;
    }

    // Last resort: every month weighted by its number of days (= even split)
    const FLAT = {};
    for (let m = 1; m <= 12; m++) FLAT[m] = 1 / 12;

    // Rule 3: average profile of houses with the same heating type (or of all houses)
    function similarProfile(id) {
        const type = heating[id];
        const sameType = [];
        const all = [];
        for (const [other, years] of Object.entries(cleanYears)) {
            const p = averageProfiles(years.map(y => coef[y][other]));   // that house's own average
            all.push(p);
            if (type !== null && heating[other] === type) sameType.push(p);
        }
        if (sameType.length > 0) return averageProfiles(sameType);
        if (all.length > 0) return averageProfiles(all);
        return FLAT;
    }

    function predictProfile(id, year) {
        const years = cleanYears[id] ?? [];

        // Rule 1: the house's clean years BEFORE `year`
        const before = years.filter(y => Number(y) < year);
        if (before.length > 0) {
            return averageProfiles(before.map(y => coef[y][id]));
        }

        // Rule 2: all of the house's clean years
        if (years.length > 0) {
            return averageProfiles(years.map(y => coef[y][id]));
        }

        // Rule 3: similar houses
        return similarProfile(id);
    }

    // Each house × year is needed thousands of times (once per day), so calculate it once and remember it.
    const profileCache = {};
    function profileFor(id, year) {
        const key = `${id}|${year}`;
        profileCache[key] ??= predictProfile(id, year);
        return profileCache[key];
    }


    // =====================================================================
    // 6. WEIGHTED SPLIT of every interval → result['mp|YYYY-MM']
    // =====================================================================
    const result = {};
    for (const s of intervals) {
        const days = dayList(s.from_date, s.to_date);

        // weight of each day = (its month's coefficient) / (days in that month)
        const weights = days.map(d => {
            const y = Number(d.slice(0, 4));
            const m = Number(d.slice(5, 7));
            return profileFor(s.metering_point_id, y)[m] / daysInMonth(y, m);
        });
        let W = 0;
        for (const w of weights) W += w;

        days.forEach((d, i) => {
            const key = `${s.metering_point_id}|${d.slice(0, 7)}`;
            result[key] ??= { kwh: 0, export_kwh: 0, days_covered: 0, longest_interval: 0 };
            const share = W > 0 ? weights[i] / W : 1 / days.length;
            result[key].kwh += s.kwh * share;
            result[key].export_kwh += s.export_kwh / days.length;   // export: evenly (solar meters are smart, read monthly)
            result[key].days_covered += 1;
            result[key].longest_interval = Math.max(result[key].longest_interval, days.length);
        });
    }


    // =====================================================================
    // 7. WRITE everything into the table monthly_consumption
    // =====================================================================
    db.exec(`
        DROP TABLE IF EXISTS monthly_consumption;
        CREATE TABLE monthly_consumption (
            metering_point_id  INTEGER NOT NULL REFERENCES metering_points(id),
            year               INTEGER NOT NULL,
            month              INTEGER NOT NULL,
            kwh                REAL NOT NULL,      -- energy taken from the grid
            export_kwh         REAL NOT NULL,      -- energy sent into the grid (solar)
            days_covered       INTEGER NOT NULL,   -- how many days of the month have data
            longest_interval   INTEGER NOT NULL,   -- longest reading interval used (data quality)
            PRIMARY KEY (metering_point_id, year, month)
        );
    `);

    const insert = db.prepare('INSERT INTO monthly_consumption VALUES (?, ?, ?, ?, ?, ?, ?)');
    const writeAll = db.transaction(() => {
        for (const [key, r] of Object.entries(result)) {
            const [id, ym] = key.split('|');
            insert.run(Number(id), Number(ym.slice(0, 4)), Number(ym.slice(5, 7)),
                       r.kwh, r.export_kwh, r.days_covered, r.longest_interval);
        }
    });
    writeAll();



    // =====================================================================
    // 8. STATION BALANCE per station and month → table station_balance
    //    loss = (delivered + export − consumed) / (delivered + export)
    //    Only complete months (every house covered on every day of the month).
    // =====================================================================
    db.exec(`
        DROP TABLE IF EXISTS station_balance;
        CREATE TABLE station_balance (
            station_id  INTEGER NOT NULL REFERENCES stations(id),
            year        INTEGER NOT NULL,
            month       INTEGER NOT NULL,
            delivered   REAL,               -- NULL = no meter at the TS
            consumed    REAL NOT NULL,
            export_kwh  REAL NOT NULL,
            loss_pct    REAL,               -- loss in this month
            loss_3m     REAL,               -- loss over this month and the 2 before it
            PRIMARY KEY (station_id, year, month)
        );

        INSERT INTO station_balance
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
                 / (d.delivered + c.export_kwh),
               SUM(d.delivered + c.export_kwh - c.consumed) OVER w * 100.0
                 / SUM(d.delivered + c.export_kwh) OVER w
        FROM consumed AS c
        LEFT JOIN delivered AS d
          ON d.station_id = c.station_id AND d.year = c.year AND d.month = c.month
        WHERE c.min_days = c.days_in_month
        WINDOW w AS (PARTITION BY c.station_id ORDER BY c.year, c.month ROWS 2 PRECEDING);
    `);

    const balanceRows = db.prepare('SELECT COUNT(*) FROM station_balance').pluck().get();
    return { monthlyRows: Object.keys(result).length, balanceRows };
}

module.exports = build;

// Only when started directly with `node build.js` (not when required by the server)
if (require.main === module) {
    const Database = require('better-sqlite3');
    const r = build(new Database('lossmap.db'));
    console.log(`Done: ${r.monthlyRows} rows in monthly_consumption, ${r.balanceRows} rows in station_balance.`);
}
