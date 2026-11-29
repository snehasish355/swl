// "Best stations on air" dashboard: ranks stations transmitting at the selected UTC time.
import {$, esc} from './util.js';
import {solar} from './model.js';
import {estimateStation, minutesLeft} from './stationmodel.js';
import {isFav, toggleFav, prefillLog, setFavsListener} from './logbook.js';

let getParams = () => null, rows = [], view = [], atMs = 0, started = false, debounce = null;

function status(text) { $('onAirStatus').textContent = text; }

export async function refreshOnAir() {
  const p = getParams();
  if (!p) return;
  started = true;
  atMs = solar(p.lat, p.lon, p.date, p.time, p.tz).utcMs;
  status('Searching the local schedule…');
  try {
    const iso = new Date(atMs).toISOString().slice(0, 19) + 'Z';
    const r = await fetch(`/api/onair?at=${encodeURIComponent(iso)}`), data = await r.json();
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    rows = data.stations || [];
    renderOnAir();
  } catch (e) {
    rows = [];
    $('onAirCards').innerHTML = '';
    status(`Unavailable: ${e.message}`);
  }
}

export function renderOnAir() {
  const p = getParams();
  if (!p) return;
  const width = Math.max(5, Number($('beamWidth').value) || 15), max = Number($('onAirCount').value) || 25;
  const directionalOnly = $('onAirDirectional').checked;
  const scored = rows.map(st => ({st, est: estimateStation(st, p, width)}))
    .filter(x => !directionalOnly || x.est.hasAz)
    .sort((a, b) => b.est.score - a.est.score || b.est.snr - a.est.snr);
  view = scored.slice(0, max);
  const utc = new Date(atMs).toISOString().slice(11, 16);
  status(rows.length
    ? `${rows.length.toLocaleString()} transmissions with known coordinates on air at ${utc} UTC; showing the ${view.length} most promising. Estimates only.`
    : `No located transmissions on air at ${utc} UTC. Update schedule data and try again.`);
  $('onAirCards').innerHTML = view.map(({st, est}, i) => {
    const left = minutesLeft(st, atMs);
    const when = left == null ? 'continuous' : `ends in ${left >= 60 ? Math.floor(left / 60) + ' h ' : ''}${left % 60} min`;
    const beam = est.hasAz
      ? `beam ${Number(st.azimuth).toFixed(0)}° · ${est.delta.toFixed(0)}° off-axis`
      : 'non-directional';
    return `<article class="radioCard"><h3>${isFav(st) ? '★ ' : ''}${esc(st.station)}</h3>`
      + `<div class="radioFreq">${Number(st.frequency_khz).toLocaleString()} kHz <span class="scorePill">${est.score}/100</span></div>`
      + `<div class="radioMeta">${esc(st.language || '—')}${st.target ? ' → ' + esc(st.target) : ''} · ${esc(st.site || 'site not listed')}</div>`
      + `<div class="radioMeta">${Math.round(est.dist).toLocaleString()} km · path ${est.brg.toFixed(0)}° · ${esc(beam)}</div>`
      + `<div class="radioNote">Est. SNR ${est.snr.toFixed(0)} dB · ${Math.round(est.pOpen * 100)}% chance below MUF · D-layer loss ${est.absDb.toFixed(0)} dB<br>`
      + `${esc(st.start_utc)}–${esc(st.end_utc)} UTC · ${esc(when)} · ${est.powerAssumed ? `power unknown (${est.powerKw} kW assumed)` : esc(st.power_kw) + ' kW'}</div>`
      + `<div class="row" style="margin-top:8px"><button class="btn secondary small" type="button" data-act="fav" data-i="${i}">${isFav(st) ? '★ Favourite' : '☆ Favourite'}</button>`
      + `<button class="btn secondary small" type="button" data-act="log" data-i="${i}">Log reception</button></div></article>`;
  }).join('');
}

export function initOnAir(paramsGetter) {
  getParams = paramsGetter;
  $('onAirGo').addEventListener('click', refreshOnAir);
  ['onAirCount', 'onAirDirectional'].forEach(id => $(id).addEventListener('change', () => { if (rows.length) renderOnAir(); }));
  $('onAirCards').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    const item = b && view[Number(b.dataset.i)];
    if (!item) return;
    if (b.dataset.act === 'fav') toggleFav(item.st);
    else prefillLog({station: item.st.station, freq: item.st.frequency_khz});
  });
  setFavsListener(() => { if (rows.length) renderOnAir(); });
  // Re-rank when listening conditions change; ignore typing in the logbook form.
  document.addEventListener('input', e => {
    if (!started || !e.target.closest('.controls')) return;
    clearTimeout(debounce);
    debounce = setTimeout(refreshOnAir, 500);
  });
  setTimeout(refreshOnAir, 800);
}
