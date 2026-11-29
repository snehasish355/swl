// Run from the project root:  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeModel, solar, geomagLat, ionosphere, mufFactor, normCdf} from '../static/js/model.js';
import {estimateStation, minutesLeft} from '../static/js/stationmodel.js';
import {bearing, distanceKm} from '../static/js/geo.js';
import {toCsv} from '../static/js/logbook.js';
import {sortByFrequency, joinBackToBack, countryGroups, paginate, pageNumbers} from '../static/js/util.js';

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

test('search results sort by frequency, then broadcaster country, then start time', () => {
  const row = (frequency_khz, broadcaster_country, start_utc) => ({frequency_khz, broadcaster_country, start_utc});
  const rows = [row(6100, '', '01:00'), row(5900, 'US', '03:00'), row(6100, 'US', '00:00'), row(6100, 'CN', '09:00'), row(6100, 'CN', '02:00')];
  const view = order => sortByFrequency(rows, order).map(r => `${r.frequency_khz} ${r.broadcaster_country || '?'} ${r.start_utc}`);
  assert.deepEqual(view('asc'), ['5900 US 03:00', '6100 CN 02:00', '6100 CN 09:00', '6100 US 00:00', '6100 ? 01:00']);
  assert.deepEqual(view('desc'), ['6100 CN 02:00', '6100 CN 09:00', '6100 US 00:00', '6100 ? 01:00', '5900 US 03:00']);
  assert.equal(rows[0].frequency_khz, 6100);
});

test('back-to-back slots join and each country gets one card per frequency', () => {
  const s = (start_utc, end_utc, extra = {}) => ({frequency_khz: 15125, station: 'China Radio Int.', language: 'English', site: 'Beijing',
    days: 'Everyday', broadcaster_country: 'CN', start_utc, end_utc, on_air: false, source_count: 2, last_seen: '2026-11-29', ...extra});
  const rows = [s('00:00', '01:00'), s('01:00', '02:00', {on_air: true, source_count: 1}),
    s('16:00', '17:00', {language: 'Arabic', site: 'Mali'}), s('17:00', '18:00', {language: 'Swahili', site: 'Mali'}),
    s('11:00', '12:00', {station: 'Voice of America', broadcaster_country: 'US'})];
  const joined = joinBackToBack(sortByFrequency(rows));
  assert.deepEqual(joined.map(x => `${x.start_utc}-${x.end_utc}`), ['00:00-02:00', '16:00-17:00', '17:00-18:00', '11:00-12:00']);
  assert.equal(joined[0].on_air, true);
  assert.equal(joined[0].source_count, 1);
  const noted = joinBackToBack([s('00:00', '01:00', {other_windows: ['X']}), s('01:00', '02:00', {other_windows: ['X']})]);
  assert.deepEqual(noted[0].other_windows, ['X']);
  assert.deepEqual(joined[0].segments.map(x => x.start_utc), ['00:00', '01:00']);
  assert.deepEqual(joinBackToBack(joined).map(x => x.segments?.length || 1), [2, 1, 1, 1]);  // safe to run again
  assert.deepEqual(countryGroups(joined).map(g => [g.country, g.indices.length]), [['CN', 3], ['US', 1]]);
  assert.equal(countryGroups([s('00:00', '01:00', {broadcaster_country: ''})])[0].country, '??');
});

test('pagination slices, clamps and abbreviates page numbers', () => {
  assert.deepEqual(paginate(50, 3, 24), {page: 3, pages: 3, start: 48, end: 50});
  assert.equal(paginate(50, 9, 24).page, 3);
  assert.deepEqual(paginate(0, 4, 24), {page: 1, pages: 1, start: 0, end: 0});
  assert.deepEqual(paginate(50, 1, 0), {page: 1, pages: 1, start: 0, end: 50});
  assert.deepEqual(pageNumbers(1, 3), [1, 2, 3]);
  assert.deepEqual(pageNumbers(1, 47), [1, 2, null, 47]);
  assert.deepEqual(pageNumbers(4, 47), [1, 2, 3, 4, 5, null, 47]);
  assert.deepEqual(pageNumbers(20, 47), [1, null, 19, 20, 21, null, 47]);
});

test('co-channel verdict: dominant, mixed, under, not expected', async () => {
  const {coChannelVerdict, estimateStation, listingConfidence} = await import('../static/js/stationmodel.js');
  const p = {...base, lat: 22.57, lon: 88.36, date: '2026-11-29', time: '03:00', tz: '0', sfi: 101, kp: 3,
    antennaType: 'k480wla', profileLow: 500, profileHigh: 500000};
  const st = (station, lat, lon, power_kw, f = 15000) => ({station, lat, lon, power_kw, frequency_khz: f, start_utc: '00:00', azimuth: 'ND', signal_type: 'time'});
  const bpm = st('BPM', 35.0, 109.5, 10), wwv = st('WWV', 40.68, -105.04, 10), wwvh = st('WWVH', 21.99, -159.76, 2.5);
  const pool = [bpm, wwv, wwvh];
  assert.equal(coChannelVerdict(bpm, pool, p).kind, 'clear');           // the US stations are too weak to count
  assert.equal(coChannelVerdict(wwv, pool, p).kind, 'none');
  const twin = st('Rival', 36.5, 103.8, 10);                             // similar distance and power, another site
  assert.equal(coChannelVerdict(bpm, [...pool, twin], p).kind, 'mixed');
  // A second listing 28 km away on the same frequency is the same transmitter, never a rival of itself.
  assert.equal(coChannelVerdict(bpm, [...pool, st('BPM again', 35.2, 109.7, 10)], p).kind, 'clear');
  const big = st('Big', 30.6, 104.1, 1000);
  assert.equal(coChannelVerdict(bpm, [...pool, big], p).kind, 'under');
  assert.equal(coChannelVerdict(big, [...pool, big], p).kind, 'dominant');
  assert.equal(coChannelVerdict(bpm, [...pool, st('Next channel', 35, 109.5, 1000, 15005)], p).kind, 'clear');
  // Ground wave: a listener 5 km from WWV hears it whatever the ionosphere does; 70 km away is the skip zone at night.
  const night = {...p, time: '08:00', lat: 40.63, lon: -105.08};
  assert.ok(estimateStation(wwv, night).groundWave);
  assert.equal(coChannelVerdict(wwv, pool, night).kind, 'clear');
  assert.equal(coChannelVerdict(wwv, pool, {...night, lat: 40.01, lon: -105.27}).kind, 'none');
  // Unknown power: 100 kW for broadcasters, 10 kW for time and utility stations.
  assert.equal(estimateStation({...bpm, power_kw: null}, p).powerKw, 10);
  assert.equal(estimateStation({...bpm, power_kw: null, signal_type: 'am'}, p).powerKw, 100);
  const now = Date.parse('2026-11-29T00:00:00Z');
  assert.equal(listingConfidence({source_count: 2, last_seen: '2026-11-28T00:00:00Z'}, now).kind, 'confirmed');
  assert.equal(listingConfidence({source_count: 1, last_seen: '2026-11-28T00:00:00Z'}, now).kind, 'single');
  assert.equal(listingConfidence({source_count: 3, last_seen: '2026-10-01T00:00:00Z'}, now).kind, 'stale');
});
