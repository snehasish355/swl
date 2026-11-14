// Run from the project root:  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeModel, solar, geomagLat, ionosphere, mufFactor, normCdf} from '../static/js/model.js';
import {estimateStation, minutesLeft} from '../static/js/stationmodel.js';
import {bearing, distanceKm} from '../static/js/geo.js';
import {toCsv} from '../static/js/logbook.js';

const base = {lat: 22.57, lon: 88.36, date: '2026-11-14', time: '21:00', tz: '5.5', sfi: 119, kp: 1,
  noise: 'suburban', stormWx: false, pathKm: 3000, antennaType: 'wire', wireFt: 10, feed: 'hiz',
  hasCounterpoise: false, profileLow: 500, profileHigh: 30000};
const run = o => computeModel({...base, ...o});
const key = M => M.scores.map(s => s.overall).join(',') + '|' + M.muf.toFixed(2);

test('time zone: 12:00 at UTC+5.5 is 06:30 UTC (Kolkata solar noon); 12:00 at UTC+0 is not', () => {
  const a = solar(22.57, 88.36, '2026-11-14', '12:00', '5.5'), b = solar(22.57, 88.36, '2026-11-14', '12:00', '0');
  assert.ok(Math.abs(a.utc - 6.5) < 1e-9);
  assert.ok(a.elev > 40 && b.elev < 15);
});

test('equation of time shifts solar time (about +14.9 min in mid-November)', () => {
  const s = solar(0, 0, '2026-11-14', '12:00', '0');
  assert.ok(s.eqMin > 14 && s.eqMin < 16);
  assert.ok(Math.abs(s.solarT - (12 + s.eqMin / 60)) < 1e-9);
});

test('geomagnetic latitude: Kolkata ~14 deg, London ~53 deg', () => {
  assert.ok(Math.abs(geomagLat(22.57, 88.36) - 14) < 2);
  assert.ok(Math.abs(geomagLat(51.5, -0.1) - 53) < 3);
});

test('MUF factor grows with hop length and is ~3.3 at 3000 km', () => {
  assert.ok(mufFactor(500) < mufFactor(1500) && mufFactor(1500) < mufFactor(3000));
  assert.ok(Math.abs(mufFactor(3000) - 3.3) < 0.3);
});

test('SFI raises the MUF continuously (no dead zone between 85 and 170)', () => {
  const m = [90, 110, 130, 150, 170].map(sfi => run({sfi, time: '12:00'}).muf);
  for (let i = 1; i < m.length; i++) assert.ok(m[i] > m[i - 1]);
});

test('Kp lowers foF2 more at high geomagnetic latitude than near the equator', () => {
  const drop = (lat, lon) => {
    const s = solar(lat, lon, '2026-11-14', '12:00', '0');
    return ionosphere(s, lat, lon, 119, 1).foF2 - ionosphere(s, lat, lon, 119, 8).foF2;
  };
  const rel = (lat, lon) => {
    const s = solar(lat, lon, '2026-11-14', '12:00', '0');
    return 1 - ionosphere(s, lat, lon, 119, 8).kpFactor;
  };
  assert.ok(rel(51.5, -0.1) > 2 * rel(22.57, 88.36));
  assert.ok(drop(22.57, 88.36) > 0);
});

test('night low bands beat high bands; day is the opposite', () => {
  const rank = M => [...M.scores].sort((a, b) => b.overall - a.overall)[0].band.mid;
  assert.ok(rank(run({time: '23:00', pathKm: 500})) < 5000);
  assert.ok(rank(run({time: '12:00'})) > 15000);
});

test('every left-panel input changes the result', () => {
  const baseKey = key(run({}));
  const changes = {
    latitude: {lat: 51.5, lon: -0.1}, longitude: {lon: 60}, date: {date: '2026-06-21'}, time: {time: '12:00'},
    timezone: {tz: '0'}, sfi: {sfi: 70}, kp: {kp: 8, lat: 51.5, lon: -0.1},
    noise: {noise: 'urban'}, storm: {noise: 'storm'}, path: {pathKm: 10000}, loop: {antennaType: 'mla30plus'},
    wireLength: {wireFt: 100, time: '12:00', noise: 'quiet', pathKm: 6000}, feed: {feed: '50'},
    loopRange: {antennaType: 'customLoop', profileLow: 3500, profileHigh: 12000},
  };
  for (const [name, o] of Object.entries(changes)) assert.notEqual(key(run(o)), baseKey, name);
});

test('antenna loss helps only as far as receiver noise matters (never more than the loss saved)', () => {
  const at = o => run({time: '12:00', noise: 'quiet', pathKm: 6000, ...o}).scores.find(s => s.band.key === '31m');
  const poor = at({wireFt: 10}), good = at({wireFt: 33, feed: 'unun', hasCounterpoise: true});
  const lossSaved = poor.ant.lossDb - good.ant.lossDb, snrGain = good.act.snr - poor.act.snr;
  assert.ok(lossSaved > 5);
  assert.ok(snrGain > 0.3 && snrGain < lossSaved);  // external-noise-limited, as on real HF
});

test('thunderstorm noise lowers scores, hurting low bands most', () => {
  const q = run({time: '23:00'}), s = run({time: '23:00', noise: 'storm'});
  const drop = k => q.scores.find(x => x.band.key === k).overall - s.scores.find(x => x.band.key === k).overall;
  assert.ok(drop('75m') > 0 && drop('75m') >= drop('19m'));
});

test('out-of-range loop gets a large loss', () => {
  const M = run({antennaType: 'an48x', profileLow: 3500, profileHigh: 20000});
  assert.equal(M.scores.find(s => s.band.key === '120m').ant.lossDb, 25);
  assert.equal(M.scores.find(s => s.band.key === '49m').ant.lossDb, 3);
});

test('normCdf sanity', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-6 && Math.abs(normCdf(1.96) - 0.975) < 1e-3);
});

test('great-circle helpers', () => {
  assert.ok(Math.abs(distanceKm(0, 0, 0, 90) - 10007.5) < 20);
  assert.ok(Math.abs(bearing(0, 0, 10, 0) - 0) < 1e-6 && Math.abs(bearing(0, 0, 0, 10) - 90) < 1e-6);
});

const station = {lat: 51.0, lon: -2.0, frequency_khz: 9590, power_kw: 250, azimuth: '100'};
test('station estimate: aligned beam beats off-axis; more power beats less; assumed power flagged', () => {
  const p = {...base, time: '12:00'};
  const brg = bearing(station.lat, station.lon, p.lat, p.lon);
  const aligned = estimateStation({...station, azimuth: String(Math.round(brg))}, p);
  const off = estimateStation({...station, azimuth: String((Math.round(brg) + 120) % 360)}, p);
  assert.ok(aligned.snr > off.snr + 10);
  assert.equal(aligned.hasAz, true);
  assert.ok(estimateStation({...station, power_kw: 500, azimuth: String(Math.round(brg))}, p).snr
    > estimateStation({...station, power_kw: 50, azimuth: String(Math.round(brg))}, p).snr);
  const unknown = estimateStation({...station, power_kw: null, azimuth: 'ND'}, p);
  assert.equal(unknown.powerAssumed, true);
  assert.equal(unknown.hasAz, false);
});

test('minutesLeft handles midnight wrap and 24 h carriers', () => {
  const at = Date.UTC(2026, 10, 14, 23, 30);
  assert.equal(minutesLeft({start_utc: '22:00', end_utc: '01:00'}, at), 90);
  assert.equal(minutesLeft({start_utc: '00:00', end_utc: '00:00'}, at), null);
  assert.equal(minutesLeft({start_utc: '00:00', end_utc: '24:00'}, at), 30);
});

test('CSV export neutralises spreadsheet formulas and quotes', () => {
  const csv = toCsv([{when_utc: '2026-11-14T10:00', station: '=HYPERLINK("x")', freq_khz: 9590, sio: '343', notes: 'a "b", c', antenna: '', location: ''}]);
  const row = csv.split('\r\n')[1];
  assert.ok(row.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(row.includes('"a ""b"", c"'));
});
