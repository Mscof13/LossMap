function verdict(color, anyDrop) {
    if ((color === 'red' || color === 'orange') && anyDrop === true) {
        return 'Station is losing energy due to theft from one or more of the registered consumers (Names colored red).';
    } else if ((color === 'red' || color === 'orange') && anyDrop === false) {
        return 'Station is losing energy but no registered house shows a drop. Possible illegal connection. Inspect the area.';
    } else if (color === 'green' && anyDrop === true) {
        return 'False alarm from the drop in consumption of the electricity. Possibly an empty house or similar.';
    } else if (color === 'green' && anyDrop === false) {
        return 'Everything is normal.';
    }
}
async function loadStations() {
    const response = await fetch('/api/stations');
    const stations = await response.json();

    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];

    const element = document.getElementById('stations');

    const map = L.map('map').setView([stations[0].lat, stations[0].lng], 15);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    for (const s of stations) {
        const response = await fetch(`/api/monthly_losses/${s.id}`);
        const losses = await response.json();


        const details = document.getElementById(`details`);
        const response1 = await fetch(`/api/stations/${s.id}/drops`);
        const drops = await response1.json();

        const lastMonthLoss = losses[losses.length - 1].loss_percentage;


        let anyDrop = false;
        let detColor;
        let color;
        let sentence;
        if (lastMonthLoss < 8) {
            color = 'green';
        } else if (lastMonthLoss < 12) {
            color = 'orange';
        } else {
            color = 'red';
        }

        for (const d of drops) {
            const change = (d.recent - d.last_year) / d.last_year * 100;
            if (change <= -50) {
                detColor = 'red';
                anyDrop = true;
            } else if (change > -50 && change < -30) {
                detColor = 'orange';
                anyDrop = true;
            } else {
                detColor = 'green';
            }
        }

        const values = losses.map(l => l.loss_percentage);
        const labels = losses.map(l => `${l.month}/${l.year}`);
        sentence = verdict(color, anyDrop);
        details.innerHTML = `<p class="starting_message">Click a station on the map to see details</p>`;
        L.circleMarker([s.lat, s.lng], { color: `${color}`, radius: 12 })
            .addTo(map)
            .bindPopup(`${s.name}: ${lastMonthLoss}% loss for ${monthNames[losses[losses.length - 1].month - 1]} ${losses[losses.length - 1].year}.` + `<br>${sentence}`)
            .on('click', async () => {
                details.innerHTML = `<h2>${s.name}</h2><canvas id="chart"></canvas>`;
                for (const d of drops) {
                    const change = (d.recent - d.last_year) / d.last_year * 100;
                    if (change <= -50) {
                        detColor = 'red';
                    } else if (change > -50 && change < -30) {
                        detColor = 'orange';
                    } else {
                        detColor = 'green';
                    }
                    details.innerHTML += `<li class="${detColor}">${d.name}: ${change.toFixed(1)}%</li>`;
                }
                new Chart(document.getElementById('chart'), {
                    type: 'line',
                    data: {
                        labels: labels,
                        datasets: [{ label: 'Loss %', data: values }]
                    },
                    options: {
                        scales: {
                            y: { min: 0, suggestedMax: 25 }
                        }
                    }
                });
            });
    }
}
loadStations();