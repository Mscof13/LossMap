async function loadStations() {
        const response = await fetch('/api/stations');
        const stations = await response.json();
        
        const element = document.getElementById('stations')
        for (const s of stations) {
            const response = await fetch(`/api/monthly_losses/${s.id}`);
            const losses = await response.json();

            const x = losses[losses.length - 1].loss_percentage;

            let color;
            if (x < 8) {
            color = 'green';
            } else if (x < 12) {
            color = 'orange';
            } else {
            color = 'red';
            }
            element.innerHTML += `<li style="color: ${color}">${s.name}</li>`;
        }
    }
    loadStations();