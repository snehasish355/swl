// Favourites and reception log, stored only in this browser.
import {$, esc} from './util.js';
import {lsGet, lsSet} from './storage.js';

const FAVS = 'swl.favs', LOG = 'swl.log';
const COLUMNS = ['when_utc', 'station', 'freq_khz', 'sio', 'notes', 'antenna', 'location'];
let favListener = () => {};

export const favKey = st => `${st.station}|${Math.round(Number(st.frequency_khz))}`;
export const getFavs = () => lsGet(FAVS, []);
export const isFav = st => getFavs().some(f => f.key === favKey(st));
export const getLog = () => lsGet(LOG, []);
export function setFavsListener(fn) { favListener = fn; }

export function toggleFav(st) {
  const favs = getFavs(), key = favKey(st), i = favs.findIndex(f => f.key === key);
  if (i >= 0) favs.splice(i, 1);
  else favs.push({key, station: st.station, freq: Number(st.frequency_khz), language: st.language || '',
    start: st.start_utc, end: st.end_utc});
  lsSet(FAVS, favs);
  renderFavs();
  favListener();
  return i < 0;
}

/** CSV text for the log. Cells starting with = + - @ are prefixed so spreadsheets don't run them as formulas. */
export function toCsv(rows) {
  const q = v => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return [COLUMNS.join(','), ...rows.map(r => COLUMNS.map(c => q(r[c])).join(','))].join('\r\n');
}

export function renderFavs() {
  const favs = getFavs(), box = $('favList');
  if (!box) return;
  box.innerHTML = favs.length
    ? favs.map((f, i) => `<span class="favChip"><b>${esc(f.station)}</b> ${esc(Number(f.freq).toLocaleString())} kHz`
      + `${f.start ? ` · ${esc(f.start)}–${esc(f.end)} UTC` : ''}<button type="button" data-unfav="${i}" aria-label="Remove favourite">×</button></span>`).join('')
    : '<span class="help">No favourites yet. Use ☆ on a station in “Best stations on air”.</span>';
}

export function renderLog() {
  const rows = getLog().slice().reverse(), table = $('logTable');
  if (!table) return;
  table.innerHTML = rows.length
    ? '<thead><tr><th>UTC</th><th>Station</th><th>kHz</th><th>SIO</th><th>Notes</th><th>Antenna</th><th></th></tr></thead><tbody>'
      + rows.map(r => `<tr><td>${esc(String(r.when_utc || '').replace('T', ' '))}</td><td>${esc(r.station)}</td><td>${esc(r.freq_khz)}</td>`
        + `<td>${esc(r.sio)}</td><td>${esc(r.notes)}</td><td>${esc(r.antenna)}</td>`
        + `<td><button type="button" class="btn secondary small" data-del="${esc(r.id)}">Delete</button></td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="help">No reception reports logged yet.</td></tr></tbody>';
}

export function prefillLog({station, freq}) {
  $('logStation').value = station || '';
  $('logFreq').value = freq || '';
  $('logWhen').value = new Date().toISOString().slice(0, 16);
  $('logPanel').scrollIntoView?.({behavior: 'smooth', block: 'center'});
  $('logSio').focus();
}

export function initLogbook() {
  $('logWhen').value = new Date().toISOString().slice(0, 16);
  renderFavs();
  renderLog();
  $('favList').addEventListener('click', e => {
    const b = e.target.closest('[data-unfav]');
    if (!b) return;
    const favs = getFavs();
    favs.splice(Number(b.dataset.unfav), 1);
    lsSet(FAVS, favs);
    renderFavs();
    favListener();
  });
  $('logForm').addEventListener('submit', e => {
    e.preventDefault();
    const freq = Number($('logFreq').value);
    if (!$('logStation').value.trim() || !Number.isFinite(freq) || freq <= 0) return;
    const log = getLog();
    log.push({id: String(Date.now()), when_utc: $('logWhen').value, station: $('logStation').value.trim(),
      freq_khz: freq, sio: $('logSio').value.trim(), notes: $('logNotes').value.trim(),
      antenna: $('antennaType').selectedOptions[0]?.text || '', location: $('loc').value.trim()});
    lsSet(LOG, log);
    $('logSio').value = $('logNotes').value = '';
    renderLog();
  });
  $('logTable').addEventListener('click', e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    lsSet(LOG, getLog().filter(r => r.id !== b.dataset.del));
    renderLog();
  });
  $('logExport').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([toCsv(getLog())], {type: 'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url; a.download = 'swl-reception-log.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('logClear').addEventListener('click', () => {
    if (getLog().length && confirm('Delete every reception log entry in this browser?')) { lsSet(LOG, []); renderLog(); }
  });
}
