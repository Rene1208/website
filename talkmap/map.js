'use strict';

if (window.L && L.markerClusterGroup) {
  const talks = JSON.parse(document.getElementById('talk-map-data').textContent);
  const cities = new Map();
  for (const talk of talks) {
    if (!cities.has(talk.location)) {
      cities.set(talk.location, { coordinates: talk.coordinates, talks: [] });
    }
    cities.get(talk.location).talks.push(talk);
  }

  document.getElementById('map').hidden = false;
  document.getElementById('map-fallback').hidden = true;
  const map = L.map('map', { scrollWheelZoom: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  const markers = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 46 });

  for (const [location, city] of cities) {
    const popup = document.createElement('div');
    const heading = document.createElement('h2');
    heading.textContent = location;
    const list = document.createElement('ul');
    for (const talk of city.talks) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = talk.url;
      link.target = '_parent';
      link.textContent = talk.title + ' (' + talk.year + ')';
      item.append(link);
      list.append(item);
    }
    popup.append(heading, list);
    markers.addLayer(L.marker(city.coordinates, { title: location, alt: location }).bindPopup(popup));
  }

  markers.addTo(map);
  map.fitBounds(markers.getBounds(), { padding: [30, 30], maxZoom: 5 });
}
