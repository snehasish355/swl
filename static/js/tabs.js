// Shortwave / FM-MW tabs, plus syncing the location fields that both tabs need.
import {$} from './util.js';
import {lsGet, lsSet} from './storage.js';

const TABS = ['sw', 'fm'];
const LOCATION_PAIRS = [['loc', 'fmLoc'], ['lat', 'fmLat'], ['lon', 'fmLon']];
let onShowFm = () => {};

export function showTab(id, {focus = false, remember = true} = {}) {
  if (!TABS.includes(id)) id = 'sw';
  TABS.forEach(t => {
    const selected = t === id, button = $('tabBtn' + t[0].toUpperCase() + t.slice(1));
    $('tab-' + t).hidden = !selected;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    if (selected && focus) button.focus();
  });
  if (remember) {
    lsSet('swl.tab', id);
    try { history.replaceState(null, '', '#' + id); } catch (e) { /* file:// or sandboxed */ }
  }
  if (id === 'fm') onShowFm();
  window.dispatchEvent(new CustomEvent('swl:tab', {detail: id}));
}

function syncLocation(onLocationChange) {
  // main -> FM tab: plain copy (the main fields drive the shortwave model and fire their own events)
  LOCATION_PAIRS.forEach(([main, fm]) => {
    $(fm).value = $(main).value;
    $(main).addEventListener('input', () => {
      if ($(fm).value !== $(main).value) $(fm).value = $(main).value;
      if (!$('tab-fm').hidden) onLocationChange();
    });
    // FM tab -> main: update the real field and let the normal handlers (render, save, weather) run
    $(fm).addEventListener('input', () => {
      $(main).value = $(fm).value;
      $(main).dispatchEvent(new Event('input', {bubbles: true})); // main handler re-renders the radio list
    });
  });
  $('fmGeoBtn').addEventListener('click', () => $('geoBtn').click());
  new MutationObserver(() => { $('fmGeoStatus').textContent = $('geoStatus').textContent || ''; })
    .observe($('geoStatus'), {childList: true, characterData: true, subtree: true});
}

export function initTabs({onLocationChange = () => {}} = {}) {
  onShowFm = onLocationChange;
  syncLocation(onLocationChange);
  const buttons = TABS.map(t => $('tabBtn' + t[0].toUpperCase() + t.slice(1)));
  buttons.forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  document.querySelector('.tabs').addEventListener('keydown', e => {
    const i = TABS.indexOf(document.activeElement?.dataset?.tab);
    if (i < 0) return;
    const next = {ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1}[e.key];
    if (next == null) return;
    e.preventDefault();
    showTab(TABS[next], {focus: true});
  });
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.includes(h)) showTab(h, {remember: false}); });
  const hash = location.hash.slice(1);
  showTab(TABS.includes(hash) ? hash : lsGet('swl.tab', 'sw'), {remember: false});
}
