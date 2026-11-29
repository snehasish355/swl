// Browser-only persistence. Everything stays in this browser's localStorage.
import {$} from './util.js';

export function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch (e) {
    return fallback;
  }
}

export function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* private mode / quota: settings simply won't persist */ }
}

// Listening conditions worth remembering. Date, time, SFI and K-index are deliberately excluded.
const SETTING_IDS = ['loc', 'lat', 'lon', 'tz', 'noise', 'pathKm', 'antennaType', 'wireLength', 'feed',
  'counterpoise', 'loopMinKhz', 'loopMaxKhz', 'beamWidth', 'sectorRange', 'sortOrder', 'pageSize', 'filterType', 'filterConfidence', 'filterReceiver'];

export function saveSettings() {
  const out = {};
  SETTING_IDS.forEach(id => { const e = $(id); if (e) out[id] = e.value; });
  lsSet('swl.settings', out);
}

// The default antenna changed from the long wire to the K-480WLA. Browsers that saved the old
// default move to the new one once; choosing the long wire again afterwards is remembered.
function migrateAntennaDefault(saved) {
  if (lsGet('swl.antennaDefault', '') === 'k480wla') return;
  if (saved.antennaType === 'wire') {
    delete saved.antennaType;
    lsSet('swl.settings', saved);
  }
  lsSet('swl.antennaDefault', 'k480wla');
}

export function restoreSettings() {
  const saved = lsGet('swl.settings', {});
  migrateAntennaDefault(saved);
  if (saved.filterType === 'listenable') { saved.filterType = 'all'; saved.filterReceiver = saved.filterReceiver || 'am'; }
  SETTING_IDS.forEach(id => {
    const e = $(id);
    if (!e || saved[id] == null) return;
    if (e.tagName === 'SELECT' && ![...e.options].some(o => o.value === saved[id])) return;
    e.value = saved[id];
  });
}

export function initSettings() {
  document.addEventListener('input', saveSettings);
  document.addEventListener('change', saveSettings);
  window.addEventListener('pagehide', saveSettings);
}
