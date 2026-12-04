-- =====================================================================
-- LossMap: a schema that looks like real distribution-company data
-- =====================================================================
-- Key idea: the CUSTOMER, the METERING POINT and the METER are three
-- different things.
--   * metering point (merno mesto) = the place where energy is measured.
--     It never moves. It belongs to one transformer station.
--   * meter (brojilo)              = the device. It gets replaced
--                                    (old -> smart, broken -> new).
--   * customer (kupac)             = the person/company with the contract.
--                                    People move out, houses get sold.
-- Readings belong to a METER, not to a customer.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- Transformer stations (TS 10/0.4 kV)
CREATE TABLE IF NOT EXISTS stations (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,      -- internal code, e.g. 'TS-1043'
    name        TEXT NOT NULL,             -- 'centar', 'zapad', ...
    ts_type     TEXT NOT NULL,             -- 'STS' (pole-mounted) or 'MBTS' (small building)
    rated_kva   INTEGER NOT NULL,          -- transformer rating
    p0_kw       REAL NOT NULL,             -- no-load losses (always there, even with no load)
    pk_kw       REAL NOT NULL,             -- load losses at full rated load
    has_meter   INTEGER NOT NULL,          -- 1 = a control meter at the TS measures outgoing energy, 0 = no meter
    lat         REAL,                      -- fill in yourself
    lng         REAL
);

-- Metering points (merna mesta): one per house / shop
CREATE TABLE IF NOT EXISTS metering_points (
    id            INTEGER PRIMARY KEY,
    ed_number     TEXT NOT NULL UNIQUE,    -- the number printed on the bill
    station_id    INTEGER NOT NULL REFERENCES stations(id),  -- which TS it is REGISTERED to
    address       TEXT NOT NULL,
    category      TEXT NOT NULL,           -- 'household' or 'commercial'
    tariff        TEXT NOT NULL,           -- 'two_rate' (VT/NT) or 'single'
    heating_type  TEXT                     -- 'electric', 'wood', 'gas', 'heat_pump' or NULL = unknown
);

-- Customers (kupci): who had the contract at a metering point, and when
CREATE TABLE IF NOT EXISTS customers (
    id                 INTEGER PRIMARY KEY,
    metering_point_id  INTEGER NOT NULL REFERENCES metering_points(id),
    full_name          TEXT NOT NULL,
    valid_from         TEXT NOT NULL,      -- 'YYYY-MM-DD'
    valid_to           TEXT                -- NULL = still the customer
);

-- Meters (brojila): the physical devices
CREATE TABLE IF NOT EXISTS meters (
    id                 INTEGER PRIMARY KEY,
    serial_number      TEXT NOT NULL UNIQUE,
    metering_point_id  INTEGER NOT NULL REFERENCES metering_points(id),
    meter_type         TEXT NOT NULL,      -- 'electromechanical', 'electronic', 'smart'
    bidirectional      INTEGER NOT NULL,   -- 1 = also measures energy sent INTO the grid (solar)
    installed_on       TEXT NOT NULL,      -- 'YYYY-MM-DD'
    removed_on         TEXT                -- NULL = still installed
);

-- Readings (ocitavanja): REGISTER values, like the numbers on the meter display.
-- They only ever grow (until the meter is replaced). Consumption between two
-- readings = later reading - earlier reading, for the SAME meter.
CREATE TABLE IF NOT EXISTS readings (
    id               INTEGER PRIMARY KEY,
    meter_id         INTEGER NOT NULL REFERENCES meters(id),
    read_on          TEXT NOT NULL,        -- 'YYYY-MM-DD' (register value at the START of that day)
    register_vt      INTEGER NOT NULL,     -- kWh, high tariff (VT). Single-rate meters: the only register.
    register_nt      INTEGER,              -- kWh, low tariff (NT). NULL for single-rate meters.
    register_export  INTEGER,              -- kWh sent into the grid. NULL unless bidirectional.
    read_type        TEXT NOT NULL         -- 'remote' (smart meter), 'field' (reader visited),
                                           -- 'self' (customer reported in the app), 'estimated' (nobody read it)
);

-- Control meter at the TS: energy that left the station, per day
CREATE TABLE IF NOT EXISTS station_energy (
    id          INTEGER PRIMARY KEY,
    station_id  INTEGER NOT NULL REFERENCES stations(id),
    day         TEXT NOT NULL,             -- 'YYYY-MM-DD'
    energy_kwh  REAL NOT NULL,             -- energy delivered into the low-voltage network that day
    UNIQUE (station_id, day)
);

-- Field inspections of metering points (kontrole mernih mesta)
CREATE TABLE IF NOT EXISTS inspections (
    id                 INTEGER PRIMARY KEY,
    metering_point_id  INTEGER NOT NULL REFERENCES metering_points(id),
    inspected_on       TEXT NOT NULL,
    result             TEXT NOT NULL,      -- 'ok', 'meter_fault', 'tampering', ...
    note               TEXT
);

-- Natural keys: importing the same file twice updates rows instead of duplicating them
CREATE UNIQUE INDEX IF NOT EXISTS ux_customers   ON customers (metering_point_id, valid_from);
CREATE UNIQUE INDEX IF NOT EXISTS ux_readings    ON readings (meter_id, read_on);
CREATE UNIQUE INDEX IF NOT EXISTS ux_inspections ON inspections (metering_point_id, inspected_on);
