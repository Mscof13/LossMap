# LossMap

**Locates electricity theft by comparing what each transformer station sends out with what its customers' meters record.**

🔗 **Live demo:** _add link after deploying_ · 🇷🇸 [Srpska verzija](README.sr.md)

![LossMap](docs/screenshot.png)
<!-- TODO: add a screenshot of the map with a station clicked -->

---

## What it does

LossMap looks for **non-technical losses** (theft, illegal connections, faulty meters) in a low-voltage distribution network, on two levels:

1. **Station level: where?** For every transformer station (TS 10/0.4 kV) it calculates the energy balance:

   ```
   loss = (energy delivered by the TS + energy exported by solar prosumers − energy billed to customers)
          / (energy delivered + exported)
   ```

   Some loss is always normal (technical losses: cables and the transformer heat up), around **5–7 %** here. A station losing much more than that is suspicious.

2. **House level: who?** For every metering point it compares the last 3 months with **the same 3 months a year earlier** (same season, so heating doesn't distort the comparison). A sudden large drop is a typical sign of a bypassed meter.

3. **Combining both** gives a verdict that tells a field crew what to look for:

| | **a house dropped** | **no house dropped** |
|---|---|---|
| **station losing energy** 🔴🟠 | 🔍 **meter bypass**: inspect that house | ⚡ **illegal connection**: inspect the area |
| **station normal** 🟢 | ✅ **not theft**: empty house or similar | ✅ all normal |

A station without a control meter is shown in **gray**: no balance is possible, and the app says so instead of guessing.

**Thresholds:** station: 3-month loss < 8 % green, 8–12 % orange, ≥ 12 % red. House: change ≤ −50 % red, ≤ −30 % orange.

---

## Why real data is hard, and how LossMap handles it

Utility data doesn't come as clean monthly numbers. LossMap works with data shaped like a real distribution company's:

| Problem | What LossMap does |
|---|---|
| Meters report a **register** (a growing number), not consumption | Consumption = difference between two readings **of the same meter**. When a meter is replaced, its register restarts from 0. |
| **Estimated** readings (nobody read the meter) | Skipped. A wrong guess creates negative consumption in the next month, which would look like theft. The next real reading contains the exact total anyway. |
| Since June 2025, non-smart meters are read **every 3 months** | Each interval is split into months using **the house's own seasonal profile**, calculated from years with monthly readings. Houses without such a year borrow the average profile of houses with the same heating type. |
| Readings on **different days** | Energy is spread over the days of each interval, then summed by calendar month. |
| **Missing days** in the TS control meter data | The month's total is scaled up to the full month. |
| **Solar prosumers** send energy into the network | Export is added to the input energy. Without it, a station with solar shows negative losses in summer. |
| Months at the edges of the data are **incomplete** | Only months where every house is covered on every day are used. |
| Splitting intervals into months has some error | Stations are judged by the **3-month loss**, where errors between neighbouring months cancel out. |

**An honest limit:** with quarterly readings, the app can tell *that* a house's consumption dropped, but not *on which day*. The drop appears spread over the whole reading interval. Smart meters with monthly readings solve this.

---

## How it works

```
CSV export from the utility's systems
        │
        ▼
Import page (import.html)
  recognises the file type, checks every row, translates natural keys
  (station code, ED number, meter serial) into internal ids, inserts or updates
        │
        ▼
SQLite database (lossmap.db)
        │
        ▼
build.js
  readings ──► intervals ──► seasonal profiles ──► monthly_consumption
  station_energy + monthly_consumption ──────────► station_balance
        │
        ▼
server.js (REST API)  ──►  map, station and house views (Leaflet, Chart.js)
```

### Data model

The key idea: **a customer, a metering point and a meter are three different things.** A metering point never moves and belongs to one station. Its meter can be replaced, and its customer can change.

| Table | Contents |
|---|---|
| `stations` | Transformer stations: rating, no-load and load losses, whether a control meter exists, coordinates |
| `metering_points` | Places where energy is measured: ED number, station, address, category, tariff, heating type |
| `customers` | Who had the contract at a metering point, and from when to when |
| `meters` | Devices: type (electromechanical, electronic, smart), bidirectional, installed / removed |
| `readings` | Register values: VT, NT, export, and the reading type (remote, field, self, estimated) |
| `station_energy` | Daily energy from each station's control meter |
| `inspections` | Results of field inspections |
| `monthly_consumption` | *calculated by build.js*: consumption and export per metering point per month, with data-quality columns |
| `station_balance` | *calculated by build.js*: delivered, consumed, export, monthly and 3-month loss per station |

---

## Test data

The repository contains **simulated** data (no real customers; all names are invented):

- 5 transformer stations, 114 metering points, readings from December 2023 to January 2026
- realistic noise: a smart-meter rollout, a faulty meter replaced after an inspection, quarterly reading from June 2025, estimated readings, missing days in station data, a house sold to a new customer
- **planted cases** the app should find:

| Station | Planted case | What LossMap shows |
|---|---|---|
| zapad | meter bypass from October 2025 | 🟠 11.2 % loss, one house −64 % → *inspect that meter* |
| istok1 | unmetered (illegal) connection from February 2025 | 🔴 14.9 % loss, no house dropped → *possible illegal connection* |
| centar | a house became empty in June 2025 | 🟢 6.5 % loss, one house −91 % → *not theft* |
| istok2 | a solar prosumer | 🟢 6.3 % loss, export counted correctly |
| sever | no control meter at the TS | ⚪ *balance not possible* |

---

## Tech stack

- **Backend:** Node.js, Express
- **Database:** SQLite (better-sqlite3)
- **Frontend:** plain HTML, CSS and JavaScript, Leaflet with OpenStreetMap, Chart.js

No frontend framework on purpose: the app is small, and plain JavaScript keeps it easy to read.

## Run it locally

```bash
npm install
node build.js     # calculates monthly consumption and station balances
node server.js    # http://localhost:3000
```

The Import page is at `/import.html`. It describes every file format and offers a template for each.

## API

| Route | Returns |
|---|---|
| `GET /api/stations` | all stations |
| `GET /api/stations/:id` | one station |
| `GET /api/monthly_losses/:id` | monthly balance of a station (delivered, consumed, export, loss, 3-month loss) |
| `GET /api/stations/:id/houses` | metering points of a station with their current customer |
| `GET /api/stations/:id/drops` | last 3 months vs a year earlier, for every house of a station |
| `GET /api/houses/:id` | one metering point |
| `GET /api/houses/:id/consumption` | monthly consumption history |
| `GET /api/houses/:id/inspections` | inspection history |
| `GET /api/import/formats` | descriptions of the import file formats |
| `POST /api/import/:type` | import one CSV file |
| `POST /api/rebuild` | recalculate after importing |

## Project structure

```
├── server.js        API and import endpoints
├── build.js         readings → monthly consumption → station balance
├── importer.js      file formats, row checks, insert-or-update
├── schema.sql       database structure
├── lossmap.db       SQLite database with the test data
└── public/
    ├── index.html, app.js       map, station and house views
    ├── import.html, import.js   import page
    └── style.css
```

---

## Limitations

- The data is simulated. The method follows practice described by distribution companies (see below), but it hasn't been tested on real data.
- On the free hosting plan, imported data is lost when the server restarts. The demo always starts from the test data.
- Fixed thresholds (8 % / 12 %) for every station, instead of each station's expected technical losses.
- Assumes every metering point is registered to the correct station. A wrong assignment makes one station look like it's losing energy and another like it's gaining it.
- No user accounts or permissions. Fine for a demo, not for production.

## What I'd add next

- **Expected technical losses per station**, from transformer data (no-load and load losses) and the station's history, so the app reports *excess* loss instead of using one threshold for all
- **Inspection priority list**: stations and houses ranked by missing energy
- **Work orders**: send a red station straight to a field crew's maintenance system
- **Weather-aware profiles**: use the station's daily energy to adjust this year's seasonal shape
- **Standard data exchange** (IEC 61968-9 / CIM) for importing from metering and MDM systems
- Automated tests

## Background reading

- J. Skorupski, A. Gojević: [Reduction of losses in low-voltage network through control of electrical metering points and determination of unauthorized power consumption](https://mail.ho-cired.hr/images/OPATIJA2018/Referati_po_studijskim_odborima/SO6/SO6-18.pdf), HO CIRED 2018 (HEP-ODS Elektra Slavonski Brod): the station-balance method in practice
- M. Kostić, D. Stefanović-Kostić: [Izazovi korišćenja veštačke inteligencije u otkrivanju netehničkih gubitaka](https://www.cired.rs/wp-content/uploads/Radovi/2024/STK4/R-4.16_235.pdf) (Challenges of using artificial intelligence to detect non-technical losses), CIRED Srbija 2024 (Elektrodistribucija Srbije, AERS)
- Glauner et al.: [The Challenge of Non-Technical Loss Detection using Artificial Intelligence: A Survey](https://arxiv.org/abs/1606.00626), 2017

## Author

Nebojša _[surname]_ · _[email]_ · _[LinkedIn]_
