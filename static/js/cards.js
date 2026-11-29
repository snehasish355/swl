// HTML for the search results: one card per broadcaster country on each frequency, one slot per broadcast inside.
import {esc, safeUrl} from './util.js';
import {countryName, flagImage} from './countries.js';
import {bearing, distanceKm} from './geo.js';
import {SIGNAL_TYPES, listingConfidence} from './stationmodel.js';

export const UNLISTED = '??';
export const countryLabel = code => !code || code === UNLISTED ? 'Country not listed' : countryName(code);
const flag = code => code && code !== UNLISTED ? flagImage(code) : '<span class="noFlag" aria-hidden="true">📡</span>';
export const shortDays = days => String(days || '').replace(/\s*\(.*\)\s*$/, '') || 'days not listed';

const detail = (label, value) => `<div><span>${label}</span><br><b>${value}</b></div>`;

/** One broadcast. i is its index in the station list (map selection uses it).
 *  ctx: {rxLat, rxLon, receiverName, beamWidth, checked, color, atUtc} */
export function slotHTML(s, i, ctx) {
  const located = s.lat != null && s.lon != null;
  const pathBearing = located ? bearing(s.lat, s.lon, ctx.rxLat, ctx.rxLon) : null;
  const dist = located ? distanceKm(s.lat, s.lon, ctx.rxLat, ctx.rxLon) : null;
  const hasAz = s.azimuth !== 'ND' && Number.isFinite(Number(s.azimuth));
  const delta = hasAz && located ? Math.abs(((pathBearing - Number(s.azimuth) + 540) % 360) - 180) : null;
  const width = ctx.beamWidth;
  const beamClass = delta == null ? 'na' : delta <= width ? 'good' : 'warn';
  const beamText = !located ? 'Transmitter coordinates are not listed for this schedule row.'
    : !hasAz ? `Non-directional / no bearing listed · path ${pathBearing.toFixed(0)}° · ${Math.round(dist).toLocaleString()} km`
      : `${ctx.receiverName} path bearing ${pathBearing.toFixed(0)}° · beam azimuth ${Number(s.azimuth).toFixed(0)}° · ${delta.toFixed(0)}° off-axis (${delta <= width ? 'within' : 'outside'} assumed ±${width}°)`;
  const type = SIGNAL_TYPES[s.signal_type] ? s.signal_type : 'am';
  const conf = listingConfidence(s);
  const broadcaster = s.broadcaster_country || UNLISTED, tx = s.transmitter_country || UNLISTED;
  const relay = broadcaster !== UNLISTED && tx !== UNLISTED && broadcaster !== tx;
  const from = tx === UNLISTED ? 'transmitter country not listed'
    : `from ${flag(tx)} <b>${esc(countryLabel(tx))}</b>${relay ? ' (relay)' : ''}`;
  const otherSites = (s.other_sites || []).map(x => 'Also listed at ' + x).join('; ');
  const joined = s.segments?.length > 1 ? `${s.segments.length} back-to-back listings joined` : '';
  const times = s.other_windows?.length ? `Sources disagree; also listed as ${s.other_windows.join('; ')}` : '';
  const tags = '<span class="sTag verdictTag" hidden></span>'
    + `<span class="sTag type-${type}" title="${esc(SIGNAL_TYPES[type].tip)}">${esc(SIGNAL_TYPES[type].label)}</span>`
    + `<span class="sTag conf-${conf.kind}" title="${esc(conf.title)}">${esc(conf.text)}</span>`
    + (s.irregular ? '<span class="sTag conf-stale" title="No fixed schedule (irregular or alternative frequency), so it is never assumed to be on air.">Irregular</span>' : '');
  const more = '<div class="stationDetails">'
    + detail('Target area', esc(s.target || 'Not listed'))
    + detail('Beam azimuth', esc(s.azimuth === 'ND' ? 'Non-directional' : hasAz ? `${s.azimuth}° true` : 'Not listed'))
    + detail('Transmitter position', located ? `${Number(s.lat).toFixed(2)}°, ${Number(s.lon).toFixed(2)}°${s.coords_estimated ? ' (from site name)' : ''}` : 'Not listed')
    + detail('Data source', esc(s.source || 'Local schedule cache'))
    + '</div>'
    + (s.station_source_label ? `<small class="stationNameNote">Schedule label: ${esc(s.station_source_label)} · <a href="${esc(safeUrl(s.station_name_source_url))}" target="_blank" rel="noopener">verified name reference</a></small>` : '')
    + `<div class="beamCheck ${beamClass}">${esc(beamText)}${delta != null && delta > width ? '<br>Off-axis does not mean impossible to hear; side lobes and HF propagation can still deliver a signal.' : ''}</div>`;
  return `<div class="stationCard${s.on_air ? ' onNow' : ''}" data-country="${esc(broadcaster)}" data-tx="${esc(tx)}" data-onair="${!!s.on_air}" data-type="${type}" data-confidence="${conf.kind}" data-verdict="pending" data-freq="${Number(s.frequency_khz)}" data-aligned="${delta != null && delta <= width}" style="--slot:${ctx.color}" onclick="if(!event.target.closest('input,button,a,label,details'))toggleStationSector(${i})">`
    + `<div class="slotTime"><b title="${esc([joined, times].filter(Boolean).join('. '))}">${esc(s.start_utc)}–${esc(s.end_utc)}${times ? ' *' : ''}</b><small title="${esc(s.days || '')}">${esc(shortDays(s.days))}</small>`
    + `<span class="${s.on_air ? 'onairPill' : 'offairPill'}" title="At the selected date and time (${esc(ctx.atUtc)} UTC)">${s.on_air ? 'ON AIR' : 'OFF AIR'}</span></div>`
    + `<div class="slotMain"><h4 class="slotName">${esc(s.station)}</h4>`
    + `<div class="stationMeta">${esc(s.language || 'Language not listed')} · ${from}</div>`
    + `<div class="stationMeta siteLine" title="${esc(otherSites)}">${esc(s.site || 'Transmitter site unavailable')}${otherSites ? ' *' : ''}${s.transmitter_inferred ? ' · country from site name' : ''}</div>`
    + `<div class="stationTags">${tags}</div>${times ? `<small class="timeNote">${esc(times)}</small>` : ''}</div>`
    + `<div class="slotFacts"><b>${dist == null ? '—' : `${Math.round(dist).toLocaleString()} km`}</b><small>${s.power_kw == null ? 'power not listed' : `${esc(s.power_kw)} kW`}</small></div>`
    + `<label class="coverageToggle" title="Show this station’s path on the map${hasAz ? ', with the estimated beam sector' : ''}"><input id="showSector-${i}" type="checkbox" ${ctx.checked ? 'checked' : ''} ${!located ? 'disabled' : ''} onchange="markManualSelection()"><span>Map</span></label>`
    + `<details class="slotMore"${s.on_air ? ' open' : ''}><summary>Details</summary>${more}</details></div>`;
}

/** group: {freq, country, indices}. slots: the rendered slot HTML for those indices. */
export function countryCardHTML(group, stations, slots) {
  const items = group.indices.map(i => stations[i]);
  const onAir = items.filter(s => s.on_air).length;
  const inferred = items.some(s => s.broadcaster_inferred);
  const note = group.country === UNLISTED ? 'No source states the broadcaster’s country'
    : `Broadcaster country${inferred ? ' *' : ''}`;
  return `<article class="countryCard${onAir ? ' hasOnAir' : ''}" data-freq="${Number(group.freq)}" data-country="${esc(group.country)}">`
    + `<header class="countryHead">${flag(group.country)}<div><h3>${esc(countryLabel(group.country))}</h3>`
    + `<div class="stationMeta" title="${inferred ? '* Taken from other listings of the same station name.' : ''}">${note} · ${items.length} broadcast${items.length === 1 ? '' : 's'}</div></div>`
    + `<span class="cardFreq">${Number(group.freq).toLocaleString()} kHz</span>`
    + `<span class="${onAir ? 'onairPill' : 'offairPill'}">${onAir ? `${onAir} ON AIR` : 'OFF AIR'}</span></header>`
    + `<div class="slots">${slots.join('')}</div></article>`;
}
