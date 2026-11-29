// Per-station signal estimate. Pure: no DOM access, so it can be unit-tested in Node.
import {pathLink} from './model.js';
import {bearing, distanceKm} from './geo.js';

// Used when a source lists no power: big broadcasters run 100 kW or more; time, utility and data
// stations usually run 1-10 kW, so assuming 100 kW for them would invent a strong signal.
const DEFAULT_POWER_KW = 100, DEFAULT_UTILITY_POWER_KW = 10;
export const assumedPowerKw = st => (!st.signal_type || st.signal_type === 'am' || st.signal_type === 'drm' || st.signal_type === 'jammer')
  ? DEFAULT_POWER_KW : DEFAULT_UTILITY_POWER_KW;

/**
 * Estimate how well a scheduled transmission could be received.
 * Uses the station's real distance, frequency, power and beam bearing instead of the
 * generic 55 dBW reference used for the band cards.
 * st: {lat, lon, frequency_khz, power_kw, azimuth}; p: model params from the listening-conditions panel.
 *
 * The ionosphere is evaluated along the real path (see pathLink). Short paths need no special case for
 * the skip zone: a 300 km hop has a MUF only slightly above foF2, so a high frequency comes out closed
 * there. Ground wave is added separately, because the sky-wave model knows nothing about it.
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
  const powerKw = powerAssumed ? assumedPowerKw(st) : st.power_kw;
  const eirp = 10 * Math.log10(powerKw * 1000) + gainDbi;
  const f = Number(st.frequency_khz);
  const link = pathLink(p, st, f / 1000, eirp);
  let {snr, pOpen, score} = link;
  // Rough HF ground-wave reach over average land: about 40 km for 10 kW at 15 MHz, 190 km for 100 kW at 10 MHz.
  const groundWaveKm = 190 * Math.sqrt(powerKw) / (f / 1000);
  const groundWave = dist < groundWaveKm;
  if (groundWave) {
    snr = Math.max(snr, 30 + 20 * Math.log10(groundWaveKm / Math.max(dist, 1)));
    pOpen = 1;
    score = Math.max(score, 100 / (1 + Math.exp(-(snr - 25) / 8)));
  }
  return {dist, brg, hasAz, delta, gainDbi, eirp, powerAssumed, powerKw, groundWave, groundWaveKm,
    score: Math.round(score), snr, pOpen, absDb: link.absDb, muf: link.muf, hops: link.hops};
}

/** Minutes until a daily window ends, or null for a 24-hour carrier. */
export function minutesLeft(st, atMs) {
  if (st.start_utc === st.end_utc) return null;
  const at = new Date(atMs), now = at.getUTCHours() * 60 + at.getUTCMinutes();
  const [eh, em] = String(st.end_utc).split(':').map(Number);
  if (!Number.isFinite(eh) || !Number.isFinite(em)) return null;
  return (((eh * 60 + em - now) % 1440) + 1440) % 1440;
}

// AM has no capture effect: transmitters within about 1 kHz share one channel and mix in the receiver.
export const SAME_CHANNEL_KHZ = 1;
// A station this many dB ahead of every other on its channel is the one you hear; closer than this they mix.
export const DOMINANCE_DB = 10;
// Listings this close on the same frequency are one transmitter, so never rivals of each other: a site
// cannot put two programmes on one frequency at once (sources disagreeing on times or names, for example).
export const SAME_SITE_KM = 50;
// A station this much stronger 5 kHz away can splatter into the channel on an ordinary receiver.
export const ADJACENT_KHZ = 5, ADJACENT_DB = 20;
// Effective strength below this (dB SNR, discounted by the chance the path is open) is treated as inaudible.
export const AUDIBLE_DB = 10;
// Above the MUF a sky wave passes through the ionosphere instead of returning, however strong it is.
export const MIN_PATH_OPEN = 0.2;

/** Identity of one merged transmission, shared by search results and the on-air list. */
export const transmissionKey = st => [Number(st.frequency_khz).toFixed(1), Number(st.lat).toFixed(2),
  Number(st.lon).toFixed(2), st.start_utc].join('|');

const strength = e => e.snr + 10 * Math.log10(Math.max(e.pOpen, 1e-3));
const audible = e => e.pOpen >= MIN_PATH_OPEN && strength(e) >= AUDIBLE_DB;

/**
 * Which of the stations sharing a channel a listener is likely to hear.
 * st must be on air at the time in p; pool is every located transmission on air at that time.
 * Returns {kind, text, title, rival, margin}. kind: clear | dominant | mixed | under | none.
 */
export function coChannelVerdict(st, pool, p, beamWidthDeg = 15, estimate = s => estimateStation(s, p, beamWidthDeg)) {
  const key = transmissionKey(st), f = Number(st.frequency_khz);
  const own = estimate(st), ownS = strength(own);
  const fmt = n => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(0)} dB`;
  const detail = `est. SNR ${own.snr.toFixed(0)} dB, ${Math.round(own.pOpen * 100)}% chance the path is open`
    + `${own.groundWave ? ', within ground-wave range' : ''}${own.powerAssumed ? `, power not listed so ${own.powerKw} kW assumed` : ''}`;
  if (!audible(own)) {
    const why = own.pOpen < MIN_PATH_OPEN ? 'The frequency is probably above what the ionosphere returns on this path, or you are in the skip zone' : 'Too weak at your location';
    return {kind: 'none', text: 'Not expected here', margin: null, rival: null,
      title: `${why} (${detail}). Estimate only: an unusually good opening can still bring it in.`};
  }
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  // Same programme from another site on the same frequency is a synchronous network: same audio, not interference.
  const sameProgramme = o => norm(o.station) === norm(st.station) && norm(o.language) === norm(st.language);
  const sameSite = o => Math.abs(Number(o.frequency_khz) - f) < 0.15 && (distanceKm(o.lat, o.lon, st.lat, st.lon) <= SAME_SITE_KM || sameProgramme(o));
  const near = pool.filter(o => Math.abs(Number(o.frequency_khz) - f) <= ADJACENT_KHZ + 0.5 && transmissionKey(o) !== key && !sameSite(o))
    .map(o => ({st: o, est: estimate(o)}))
    .filter(x => audible(x.est))
    .map(x => ({st: x.st, s: strength(x.est), df: Math.abs(Number(x.st.frequency_khz) - f)}));
  const rivals = near.filter(x => x.df <= SAME_CHANNEL_KHZ).sort((a, b) => b.s - a.s);
  const splatter = near.filter(x => x.df > SAME_CHANNEL_KHZ && x.df >= ADJACENT_KHZ - 0.5 && x.s - ownS >= ADJACENT_DB)
    .sort((a, b) => b.s - a.s)[0];
  const adjacent = splatter ? ` A much stronger station ${splatter.df.toFixed(0)} kHz away (${splatter.st.station}) may splatter into this channel; a narrow filter helps.` : '';
  if (!rivals.length) {
    return {kind: 'clear', text: 'Likely heard · channel clear', margin: null, rival: null,
      title: `No other audible station on this channel at that time (${detail}).${adjacent}`};
  }
  const top = rivals[0], margin = ownS - top.s, name = top.st.station;
  const others = rivals.length > 1 ? ` and ${rivals.length - 1} more` : '';
  if (margin >= DOMINANCE_DB) {
    return {kind: 'dominant', text: `Likely heard · over ${name}`, margin, rival: top.st,
      title: `Strongest on this channel, ${fmt(margin)} over ${name}${others}, which may be faintly audible underneath (${detail}).${adjacent}`};
  }
  if (margin > -DOMINANCE_DB) {
    return {kind: 'mixed', text: `Mixed with ${name} (${fmt(margin)})`, margin, rival: top.st,
      title: `Within ${DOMINANCE_DB} dB of ${name}${others} on the same channel: expect both, fading in and out (${detail}).${adjacent}`};
  }
  return {kind: 'under', text: `Under ${name} (${fmt(margin)})`, margin, rival: top.st,
    title: `${name} is expected to be much stronger on this channel and will usually mask this station (${detail}).`};
}

export const SIGNAL_TYPES = {
  am: {label: 'AM broadcast', tip: 'Ordinary AM broadcast: any shortwave radio can receive it.'},
  time: {label: 'Time signal', tip: 'Standard time and frequency station, transmitted in AM.'},
  ssb: {label: 'Voice SSB', tip: 'Utility voice traffic, usually single sideband: needs a radio with SSB. On plain AM it sounds garbled.'},
  cw: {label: 'Morse', tip: 'Morse code (CW): needs SSB/BFO to hear the tones.'},
  data: {label: 'Data', tip: 'Data transmission (HFDL, RTTY, fax…): sounds like bursts or tones, needs a decoder.'},
  drm: {label: 'DRM digital', tip: 'Digital Radio Mondiale: needs a DRM receiver; on AM it is only a hiss.'},
  jammer: {label: 'Jammer', tip: 'Deliberate interference aimed at another broadcast.'},
};

const STALE_DAYS = 21;

/** How far the listing can be trusted: {kind: confirmed | single | stale, text, title}. */
export function listingConfidence(st, nowMs = Date.now()) {
  const seen = Date.parse(st.last_seen || '');
  const n = Number(st.source_count) || 1;
  if (Number.isFinite(seen) && nowMs - seen > STALE_DAYS * 864e5) {
    return {kind: 'stale', text: 'Stale', title: `Not seen in any source since ${new Date(seen).toISOString().slice(0, 10)}; it may have left the air.`};
  }
  return n >= 2
    ? {kind: 'confirmed', text: `${n} sources`, title: `Listed by ${n} independent schedule sources. Sources can still share an outdated entry.`}
    : {kind: 'single', text: 'Single source', title: 'Listed by one schedule source only; treat it as unconfirmed.'};
}
