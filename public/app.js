const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

const details = document.getElementById('details');

// Text from the database goes into HTML only through esc(): it turns < > & " ' into
// harmless characters, so a "name" like <img onerror=...> is shown as text, never run as code.
function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// 12.34 → '12.3', null → '–'
function fmt(x) {
    return x === null ? '–' : x.toFixed(1);
}

// Number of days in a month (month = 1..12)
function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Station color from its loss. null = no meter at the station → gray.
function lossColor(loss) {
    if (loss === null) return 'gray';
    if (loss < 8) return 'green';
    if (loss < 12) return 'orange';
    return 'red';
}

// House color from its change vs last year (in %). null = no data from last year.
function dropColor(change) {
    if (change === null) return 'gray';
    if (change <= -50) return 'red';
    if (change <= -30) return 'orange';
    return 'green';
}

function verdict(color, anyDrop) {
    if (color === 'gray') {
        return 'No meter at this transformer station, so the balance cannot be calculated.';
    }
    if (color === 'red' || color === 'orange') {
        return anyDrop
            ? 'Station is losing energy, and one or more registered houses show a big drop (colored red). Inspect those meters.'
            : 'Station is losing energy but no registered house shows a drop. Possible illegal connection. Inspect the area.';
    }
    return anyDrop
        ? 'A house shows a big drop, but the station balance is normal. Probably an empty house or similar, not theft.'
        : 'Everything is normal.';
}

// Only one chart exists at a time: remove the old one before drawing a new one.
let currentChart = null;
function drawChart(config) {
    if (currentChart) currentChart.destroy();
    currentChart = new Chart(document.getElementById('chart'), config);
}


// ---------------------------------------------------------------------
// Station view: verdict, loss chart, list of houses (clickable)
// st = { s, balance, drops, color, sentence }
// ---------------------------------------------------------------------
function showStation(st) {
    const { s, balance, drops, color, sentence } = st;

    // 1) all HTML first
    let html = `<h2>${esc(s.name)}</h2><p>${sentence}</p>`;
    if (color !== 'gray') html += '<canvas id="chart"></canvas>';
    // Houses sorted from the biggest drop, so suspects are at the top
    const sorted = [...drops].sort((a, b) => (a.change ?? 0) - (b.change ?? 0));
    html += '<h3>Houses <span class="hint">click a name for details</span></h3><ul class="houses">';
    for (const d of sorted) {
        const change = d.change === null ? 'no data' : `${fmt(d.change)}%`;
        html += `<li class="house ${d.color}" data-id="${d.id}">
                    <span class="name">${esc(d.name)}</span>
                    <span class="change">${change}</span>
                 </li>`;
    }
    html += '</ul>';
    details.innerHTML = html;

    // 2) make every house clickable
    for (const li of details.querySelectorAll('li.house')) {
        li.addEventListener('click', () => {
            const d = drops.find(x => x.id === Number(li.dataset.id));
            showHouse(d, st);
        });
    }

    // 3) chart last
    if (color === 'gray') {
        if (currentChart) { currentChart.destroy(); currentChart = null; }
        return;
    }
    drawChart({
        type: 'line',
        data: {
            labels: balance.map(b => `${b.month}/${b.year}`),
            datasets: [
                { label: 'Loss % (month)', data: balance.map(b => b.loss_pct), borderWidth: 1 },
                { label: 'Loss % (3 months)', data: balance.map(b => b.loss_3m), borderWidth: 3 }
            ]
        },
        options: { scales: { y: { min: 0, suggestedMax: 25 } } }
    });
}


// ---------------------------------------------------------------------
// House view: who/where, the drop, consumption year over year, inspections
// d  = this house's row from /drops (has change, recent, last_year, color)
// st = the station view to go back to
// ---------------------------------------------------------------------
async function showHouse(d, st) {
    const house = await (await fetch(`/api/houses/${d.id}`)).json();
    const months = await (await fetch(`/api/houses/${d.id}/consumption`)).json();
    const inspections = await (await fetch(`/api/houses/${d.id}/inspections`)).json();

    // Only complete months; one line per year, January…December
    const full = months.filter(r => r.days_covered === daysInMonth(r.year, r.month));
    const years = [...new Set(full.map(r => r.year))];
    const byYear = (y, field) => monthNames.map((_, i) => {
        const r = full.find(x => x.year === y && x.month === i + 1);
        return r ? r[field] : null;
    });

    const datasets = years.map(y => ({ label: `${y} consumption`, data: byYear(y, 'kwh'), borderWidth: 2 }));
    if (full.some(r => r.export_kwh > 0)) {
        for (const y of years) {
            datasets.push({ label: `${y} sent to grid (solar)`, data: byYear(y, 'export_kwh'), borderDash: [6, 4], borderWidth: 1 });
        }
    }
    const estimated = full.some(r => r.longest_interval > 70);

    const change = d.change === null ? 'no data' : `${fmt(d.change)}%`;
    const tariff = house.tariff === 'two_rate' ? 'two-rate (VT/NT)' : 'single-rate';

    let html = `
        <p><a href="#" id="back" class="back">← back to ${esc(st.s.name)}</a></p>
        <h2>${esc(house.name)}</h2>
        <p>${esc(house.address)} · ED ${esc(house.ed_number)}<br>
           ${esc(house.category)}, ${tariff} meter, heating: ${esc(house.heating_type ?? 'unknown')}<br>
           Customer since ${esc(house.customer_since)}</p>
        <p class="${d.color}">Last 3 months vs a year earlier: <b>${change}</b>
           (${Math.round(d.recent)} vs ${Math.round(d.last_year)} kWh)</p>
        <canvas id="chart"></canvas>`;
    if (estimated) {
        html += `<p class="note">Some months come from readings taken every 3–4 months, so their split between months is estimated.</p>`;
    }
    html += '<h3>Inspections</h3>';
    html += inspections.length
        ? '<ul class="inspections">' + inspections.map(i => `<li>${esc(i.inspected_on)}: ${esc(i.result)}${i.note ? ' – ' + esc(i.note) : ''}</li>`).join('') + '</ul>'
        : '<p>No inspections on record.</p>';
    details.innerHTML = html;

    document.getElementById('back').addEventListener('click', e => {
        e.preventDefault();          // a link would normally jump to the top of the page
        showStation(st);
    });

    drawChart({
        type: 'line',
        data: { labels: monthNames.map(m => m.slice(0, 3)), datasets },
        options: { scales: { y: { min: 0, title: { display: true, text: 'kWh' } } } }
    });
}


// ---------------------------------------------------------------------
// Map: one circle per station
// ---------------------------------------------------------------------
async function loadStations() {
    const stations = await (await fetch('/api/stations')).json();
    details.innerHTML = stations.length > 0
        ? '<p class="starting_message">Click a station on the map to see details</p>'
        : '<p class="starting_message">No data yet. <a href="import.html">Import some data →</a></p>';

    const located = stations.filter(s => s.lat !== null && s.lng !== null);
    const map = L.map('map');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    // Zoom and move the map so that every station is visible
    function showAll() {
        if (located.length === 0) {
            map.setView([44.0, 20.9], 7);                        // no coordinates yet: all of Serbia
        } else if (located.length === 1) {
            map.setView([located[0].lat, located[0].lng], 15);   // one point has no "rectangle"
        } else {
            const bounds = L.latLngBounds(located.map(s => [s.lat, s.lng]));
            map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
        }
    }
    showAll();

    // A "show all stations" button under the + and − buttons
    const ShowAllControl = L.Control.extend({
        options: { position: 'topleft' },
        onAdd() {
            const box = L.DomUtil.create('div', 'leaflet-bar showall');
            const button = L.DomUtil.create('a', '', box);
            button.href = '#';
            button.title = 'Show all stations';
            button.setAttribute('role', 'button');
            button.innerHTML = '⤢';
            L.DomEvent.disableClickPropagation(box);             // a click on the button isn't a click on the map
            L.DomEvent.on(button, 'click', e => {
                L.DomEvent.preventDefault(e);                    // don't follow the '#' link
                showAll();
            });
            return box;
        }
    });
    map.addControl(new ShowAllControl());

    for (const s of located) {
        const balance = await (await fetch(`/api/monthly_losses/${s.id}`)).json();
        const drops = await (await fetch(`/api/stations/${s.id}/drops`)).json();

        // Latest complete month (none yet = gray). Color by the 3-month loss: steadier than a single month.
        const last = balance.length > 0 ? balance[balance.length - 1] : null;
        const color = last ? lossColor(last.loss_3m) : 'gray';

        // Change of every house vs the same 3 months a year earlier
        let anyDrop = false;
        for (const d of drops) {
            d.change = d.last_year > 0 ? (d.recent - d.last_year) / d.last_year * 100 : null;
            d.color = dropColor(d.change);
            if (d.color === 'red') anyDrop = true;
        }

        const sentence = last ? verdict(color, anyDrop) : 'Not enough data yet for a balance.';
        const when = last ? `${monthNames[last.month - 1]} ${last.year}` : '';
        const popup = color === 'gray'
            ? `<b>${esc(s.name)}</b><br>${sentence}`
            : `<b>${esc(s.name)}</b>: ${fmt(last.loss_3m)}% loss over the last 3 months ` +
              `(${fmt(last.loss_pct)}% in ${when}).<br>${sentence}`;

        const st = { s, balance, drops, color, sentence };
        L.circleMarker([s.lat, s.lng], { color: color, radius: 12 })
            .addTo(map)
            .bindPopup(popup)
            .on('click', () => showStation(st));
    }
}
loadStations();
