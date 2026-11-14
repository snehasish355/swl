// Per-station signal estimate. Pure: no DOM access, so it can be unit-tested in Node.
import {computeModel} from './model.js';
import {bearing, distanceKm} from './geo.js';

const DEFAULT_POWER_KW = 100;

/**
 * Estimate how well a scheduled transmission could be received.
 * Uses the station's real distance, frequency, power and beam bearing instead of the
 * generic 55 dBW reference used for the band cards.
 * st: {lat, lon, frequency_khz, power_kw, azimuth}; p: model params from the listening-conditions panel.
 */
export function estimateStation(st, p, beamWidthDeg = 15) {
  const dist = distanceKm(st.lat, st.lon, p.lat, p.lon);
  const brg = bearing(st.lat, st.lon, p.lat, p.lon);
  const az = Number(st.azimuth);
  const hasAz = st.azimuth !== 'ND' && st.azimuth !== '' && st.azimuth !== '?' && Number.isFinite(az);
  const delta = hasAz ? Math.abs(((brg - az + 540) % 360) - 180) : null;
  // Assumed antenna gain: omni-ish for non-directional, curtain-array gain on-axis, rolling off outside the beam.
  const gainDbi = !hasAz ? 3 : delta <= beamWidthDeg ? 16 : Math.max(-5, 16 - 0.5 * (delta - beamWidthDeg));
  const powerAssumed = !(st.power_kw > 0);
  const eirp = 10 * Math.log10((powerAssumed ? DEFAULT_POWER_KW : st.power_kw) * 1000) + gainDbi;
  const M = computeModel({...p, pathKm: Math.max(300, dist)});
  const f = Number(st.frequency_khz);
  const link = M.link(f / 1000, M.antennaFor({mid: f}), eirp);
  return {dist, brg, hasAz, delta, gainDbi, eirp, powerAssumed,
    score: Math.round(link.score), snr: link.snr, pOpen: link.pOpen, absDb: link.absDb};
}

/** Minutes until a daily window ends, or null for a 24-hour carrier. */
export function minutesLeft(st, atMs) {
  if (st.start_utc === st.end_utc) return null;
  const at = new Date(atMs), now = at.getUTCHours() * 60 + at.getUTCMinutes();
  const [eh, em] = String(st.end_utc).split(':').map(Number);
  if (!Number.isFinite(eh) || !Number.isFinite(em)) return null;
  return (((eh * 60 + em - now) % 1440) + 1440) % 1440;
}
