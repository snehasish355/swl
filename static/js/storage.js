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
  'counterpoise', 'loopMinKhz', 'loopMaxKhz', 'beamWidth', 'sectorRange'];

export function saveSettings() {
  const out = {};
  SETTING_IDS.forEach(id => { const e = $(id); if (e) out[id] = e.value; });
  lsSet('swl.settings', out);
}

export function restoreSettings() {
  const saved = lsGet('swl.settings', {});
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
