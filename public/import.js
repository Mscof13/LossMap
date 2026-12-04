// The Import page: recognise CSV files, upload them in the right order, rebuild the results.

let FORMATS = [];
let enabled = false;       // is import switched on on this server?          // file formats, loaded from the server
let queue = [];            // files waiting to be imported: { file, text, format, rows, status, result }

const queueList = document.getElementById('queue');
const importBtn = document.getElementById('importBtn');
const clearBtn = document.getElementById('clearBtn');
const summary = document.getElementById('summary');
const adminKey = document.getElementById('adminKey');   // kept only in the page, never saved


// Text from files (names, error messages that quote cells) goes into HTML only through esc()
function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// ---------------------------------------------------------------------
// Format descriptions and templates
// ---------------------------------------------------------------------
function typeLabel(c) {
    if (Array.isArray(c.type)) return 'one of: ' + c.type.join(', ');
    return { text: 'text', int: 'whole number', num: 'number', date: 'date', bool: '0 or 1' }[c.type];
}

function renderFormats() {
    const box = document.getElementById('formats');
    box.innerHTML = FORMATS.map((f, i) => `
        <section class="format">
            <h3>${i + 1}. ${f.title} <code>${f.type}.csv</code></h3>
            <p>${f.description}</p>
            <table class="cols">
                <tr><th>Column</th><th>Type</th><th>Required</th><th>Meaning</th><th>Example</th></tr>
                ${f.columns.map(c => `
                <tr>
                    <td><code>${c.name}</code></td>
                    <td>${typeLabel(c)}</td>
                    <td>${c.required ? 'yes' : ''}</td>
                    <td>${c.about}${c.ref ? ` <span class="ref">(must exist in ${c.ref.table})</span>` : ''}</td>
                    <td><code>${c.example}</code></td>
                </tr>`).join('')}
            </table>
            <button class="btn small secondary" data-type="${f.type}">Download template</button>
        </section>`).join('');

    for (const b of box.querySelectorAll('button[data-type]')) {
        b.addEventListener('click', () => downloadTemplate(b.dataset.type));
    }
}

// A CSV with the header and one example row, created in the browser
function downloadTemplate(type) {
    const f = FORMATS.find(x => x.type === type);
    const csv = f.columns.map(c => c.name).join(',') + '\n' + f.columns.map(c => c.example).join(',') + '\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${type}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}


// ---------------------------------------------------------------------
// Recognising files
// ---------------------------------------------------------------------

// The file type is the format whose columns match the file's first row
function detectFormat(text) {
    const first = text.replace(/^﻿/, '').split(/\r?\n/)[0];
    const sep = first.includes(';') && !first.includes(',') ? ';' : ',';
    const header = first.split(sep).map(h => h.trim().replace(/^"|"$/g, '').toLowerCase());
    return FORMATS.find(f =>
        f.columns.every(c => header.includes(c.name)) &&           // all its columns are there
        header.every(h => f.columns.some(c => c.name === h))       // and nothing unknown
    ) ?? null;
}

async function addFiles(fileList) {
    for (const file of fileList) {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter(l => l.trim() !== '').length;
        queue.push({ file, text, format: detectFormat(text), rows: Math.max(lines - 1, 0), status: 'waiting' });
    }
    renderQueue();
}

function renderQueue() {
    queueList.innerHTML = queue.map(q => {
        let status;
        if (!q.format) status = '<span class="red">✗ unknown format: check the column names</span>';
        else if (q.status === 'waiting') status = `<span class="muted">${q.format.title}, ${q.rows} rows</span>`;
        else if (q.status === 'working') status = '<span class="muted">importing…</span>';
        else if (q.status === 'done') status = `<span class="green">✓ ${q.result.rows} rows (${q.result.added} new, ${q.result.updated} updated)</span>`;
        else status = '<span class="red">✗ not imported</span>';

        const errors = q.result && !q.result.ok
            ? `<ul class="errors">${q.result.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : '';
        const warnings = q.result && q.result.warnings && q.result.warnings.length
            ? `<ul class="errors muted">${q.result.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
        return `<li><b>${esc(q.file.name)}</b> ${status}${errors}${warnings}</li>`;
    }).join('');

    importBtn.disabled = !enabled || !queue.some(q => q.format && q.status === 'waiting');
    clearBtn.hidden = queue.length === 0;
}


// ---------------------------------------------------------------------
// Importing
// ---------------------------------------------------------------------
async function importAll() {
    importBtn.disabled = true;
    summary.innerHTML = '';

    // Right order: stations before houses, houses before meters, meters before readings…
    const order = type => FORMATS.findIndex(f => f.type === type);
    const todo = queue.filter(q => q.format && q.status === 'waiting')
                      .sort((a, b) => order(a.format.type) - order(b.format.type));

    let imported = 0;
    for (const q of todo) {
        q.status = 'working';
        renderQueue();
        const response = await fetch(`/api/import/${q.format.type}`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/csv', 'X-Admin-Key': adminKey.value },
            body: q.text,
        });
        q.result = await response.json();
        q.status = q.result.ok ? 'done' : 'failed';
        if (q.result.ok) imported++;
        renderQueue();
    }

    // Recalculate monthly consumption and station balances once, at the end
    if (imported > 0) {
        summary.innerHTML = '<p class="muted">Recalculating monthly consumption and station balances…</p>';
        const r = await (await fetch('/api/rebuild', { method: 'POST', headers: { 'X-Admin-Key': adminKey.value } })).json();
        summary.innerHTML = `<p class="green">✓ Done. ${r.monthlyRows} house-months and ${r.balanceRows} station-months recalculated.
                             <a href="index.html">Open the map →</a></p>`;
    }
}


// ---------------------------------------------------------------------
// Wiring: file chooser, drag and drop, buttons
// ---------------------------------------------------------------------
const drop = document.getElementById('drop');
document.getElementById('files').addEventListener('change', e => {
    const files = [...e.target.files];   // copy first: clearing the chooser empties its live list
    e.target.value = '';                 // so the same file can be chosen again later
    addFiles(files);
});
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
importBtn.addEventListener('click', importAll);
clearBtn.addEventListener('click', () => { queue = []; summary.innerHTML = ''; renderQueue(); });

async function init() {
    FORMATS = await (await fetch('/api/import/formats')).json();
    renderFormats();
    enabled = (await (await fetch('/api/import/status')).json()).enabled;
    if (!enabled) {
        document.getElementById('importStatus').textContent =
            'Import is switched off on this server. This is a read-only demo.';
        adminKey.disabled = true;
    }
}
init();
