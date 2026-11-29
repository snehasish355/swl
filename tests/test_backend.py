"""Backend tests: schedule maths, parsers, and the local HTTP server's safety checks.

Run from the project root:  python -m unittest discover -s tests -v
"""
import datetime as dt
import http.client
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import schedule_db  # noqa: E402
import server  # noqa: E402


def utc(y, mo, d, h, mi):
    return dt.datetime(y, mo, d, h, mi, tzinfo=dt.timezone.utc)


class ScheduleMaths(unittest.TestCase):
    def test_coordinate_formats(self):
        self.assertAlmostEqual(schedule_db.coordinate("22.57"), 22.57)
        self.assertAlmostEqual(schedule_db.coordinate("88E30"), 88.5)
        self.assertAlmostEqual(schedule_db.coordinate("223000S"), -22.5)
        self.assertIsNone(schedule_db.coordinate("nonsense"))

    def test_hhmm(self):
        self.assertEqual(schedule_db.hhmm("930"), "09:30")
        self.assertEqual(schedule_db.hhmm("2400"), "24:00")

    def test_window_and_midnight_wrap(self):
        on = schedule_db.schedule_on_air
        self.assertTrue(on("07:30", "09:00", "", utc(2026, 11, 14, 8, 0)))
        self.assertFalse(on("07:30", "09:00", "", utc(2026, 11, 14, 9, 0)))
        self.assertTrue(on("22:00", "01:00", "", utc(2026, 11, 14, 23, 30)))
        self.assertTrue(on("22:00", "01:00", "", utc(2026, 11, 15, 0, 30)))
        self.assertFalse(on("22:00", "01:00", "", utc(2026, 11, 14, 12, 0)))

    def test_24h_carrier_is_always_on_air(self):
        self.assertTrue(schedule_db.schedule_on_air("00:00", "00:00", "1234567", utc(2026, 11, 14, 3, 0)))

    def test_digit_days_one_is_monday(self):
        on = schedule_db.schedule_on_air
        saturday = utc(2026, 11, 14, 10, 0)  # 2026-11-14 is a Saturday
        self.assertFalse(on("00:00", "24:00", "135", saturday))
        self.assertTrue(on("00:00", "24:00", "6", saturday))

    def test_named_days(self):
        on = schedule_db.schedule_on_air
        self.assertTrue(on("00:00", "24:00", "Saturday, Sunday", utc(2026, 11, 14, 10, 0)))
        self.assertFalse(on("00:00", "24:00", "Monday to Friday (Monday, Tuesday, Wednesday, Thursday, Friday)", utc(2026, 11, 14, 10, 0)))

    def test_after_midnight_belongs_to_previous_day(self):
        # A Friday 22:00-01:00 slot is still on air at 00:30 Saturday.
        self.assertTrue(schedule_db.schedule_on_air("22:00", "01:00", "Friday", utc(2026, 11, 14, 0, 30)))


    def test_dotted_digit_days(self):
        on = schedule_db.schedule_on_air
        sunday, monday, wednesday = utc(2026, 11, 29, 12, 0), utc(2026, 11, 30, 12, 0), utc(2026, 12, 2, 12, 0)
        self.assertTrue(on("00:00", "24:00", "1.....7", sunday))
        self.assertTrue(on("00:00", "24:00", "1.....7", monday))
        self.assertFalse(on("00:00", "24:00", "1.....7", wednesday))
        self.assertFalse(on("00:00", "24:00", "..34567", monday))

    def test_day_ranges_dates_and_irregular(self):
        on, rule = schedule_db.schedule_on_air, schedule_db.day_rule
        self.assertEqual(rule("Thursday to Sunday"), ("weekdays", {3, 4, 5, 6}))
        self.assertEqual(rule("Wednesday to Monday (Wednesday, Thursday, Friday, Saturday, Sunday, Monday)")[1], {2, 3, 4, 5, 6, 0})
        self.assertTrue(on("10:00", "11:00", "Broadcast only on 29 Nov", utc(2026, 11, 29, 10, 30)))
        self.assertFalse(on("10:00", "11:00", "Broadcast only on 22 Nov", utc(2026, 11, 29, 10, 30)))
        self.assertTrue(on("10:00", "11:00", "First Saturday of the month", utc(2026, 11, 7, 10, 30)))
        self.assertFalse(on("10:00", "11:00", "First Saturday of the month", utc(2026, 11, 14, 10, 30)))
        self.assertTrue(on("10:00", "11:00", "Last Sunday of the month", utc(2026, 11, 29, 10, 30)))
        self.assertFalse(on("00:00", "24:00", "Irregular", utc(2026, 11, 29, 10, 30)))
        self.assertEqual(rule("Upper Side Band"), ("every", None))

    def test_24_00_end(self):
        on = schedule_db.schedule_on_air
        self.assertTrue(on("22:00", "24:00", "", utc(2026, 11, 29, 23, 30)))
        self.assertFalse(on("22:00", "24:00", "", utc(2026, 11, 29, 0, 30)))


class Database(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.original = schedule_db.DB_PATH
        schedule_db.DB_PATH = Path(cls.tmp.name) / "test.sqlite3"
        schedule_db.init_db()
        rows = [
            {"frequency_khz": 9590, "station": "Alpha", "start_utc": "10:00", "end_utc": "12:00", "days": "Everyday",
             "language": "English", "power_kw": 100, "azimuth": "45", "lat": 51.0, "lon": -2.0, "site": "Somewhere", "country_code": "G"},
            {"frequency_khz": 9590, "station": "Alpha", "start_utc": "10:00", "end_utc": "12:00", "days": "Everyday",
             "language": "English", "site": "Somewhere"},
            {"frequency_khz": 15000, "station": "TimeSignal", "start_utc": "00:00", "end_utc": "00:00", "days": "1234567",
             "azimuth": "ND", "lat": 40.0, "lon": -105.0, "power_kw": 10},
            {"frequency_khz": 6000, "station": "NoCoords", "start_utc": "00:00", "end_utc": "24:00"},
        ]
        schedule_db.save_feed("shortwave.am", rows[:1] + rows[2:], replace=True)
        schedule_db.save_feed("shortwave.live", [rows[1]], replace=True)

    @classmethod
    def tearDownClass(cls):
        schedule_db.DB_PATH = cls.original
        cls.tmp.cleanup()

    def test_cross_source_rows_merge(self):
        rows = schedule_db.query_schedule({"freq": "9590"})
        self.assertEqual(len(rows), 1)
        self.assertIn("Shortwave.am", rows[0]["source"])
        self.assertIn("Shortwave.live", rows[0]["source"])

    def test_on_air_query_filters_time_and_coordinates(self):
        names = {r["station"] for r in schedule_db.query_on_air(utc(2026, 11, 14, 11, 0))}
        self.assertEqual(names, {"Alpha", "TimeSignal"})
        names = {r["station"] for r in schedule_db.query_on_air(utc(2026, 11, 14, 13, 0))}
        self.assertEqual(names, {"TimeSignal"})  # Alpha is off, NoCoords never listed

    def test_on_air_rows_drop_raw_json(self):
        self.assertTrue(all("raw_json" not in r for r in schedule_db.query_on_air(utc(2026, 11, 14, 11, 0))))

    def test_single_search_required(self):
        with self.assertRaises(ValueError):
            schedule_db.query_schedule({"freq": "9590", "station": "x"})

    @staticmethod
    def _row(source, station, site, **extra):
        row = {"source": source, "frequency_khz": 15000.0, "station": station, "site": site, "language": "Time Signal Station",
               "target": "", "start_utc": "00:00", "end_utc": "24:00", "days": "", "lat": None, "lon": None,
               "updated_at": "2026-11-29T04:50:00+00:00"}
        row.update(extra)
        return row

    def test_same_transmitter_merges_across_name_time_and_site_spellings(self):
        r = self._row
        rows = [
            r("short-wave.info", "WWV", "Colorado Denver", language="Time Signal", end_utc="00:00", days="1234567",
              lat=40.679, lon=-105.04, power_kw=10.0, updated_at="2026-11-06T06:07:41+00:00"),
            r("shortwave.am", "WWV Colorado (m.ann.)", "Fort Collins, CO", lat=40.667, lon=-105.033),
            r("shortwave.live", "WWV Colorado (m.ann.)", "\U0001F1FA\U0001F1F8 Fort Collins, CO", days="Everyday"),
            r("short-wave.info", "WWVH", "Hawaii Kokole Point", language="Time Signal", end_utc="00:00", lat=21.988, lon=-159.764),
            r("shortwave.am", "WWVH Hawaii (f.ann.)", "WWVH", lat=21.983, lon=-159.75),
            r("shortwave.am", "BPM Xian", "Pucheng", target="China", start_utc="01:00", end_utc="09:00", lat=35.0, lon=109.5),
            r("shortwave.live", "BPM Xian", "Pucheng (Shaanxi)", target="China (People's Republic)",
              start_utc="01:00", end_utc="09:00", days="Everyday"),
        ]
        out = {g["station"]: g for g in schedule_db.combine_records(rows)}
        self.assertEqual(sorted(out), ["BPM Xian", "WWV Colorado (m.ann.)", "WWVH Hawaii (f.ann.)"])
        self.assertEqual(out["WWV Colorado (m.ann.)"]["source_count"], 3)
        self.assertEqual(out["WWV Colorado (m.ann.)"]["last_seen"], "2026-11-29T04:50:00+00:00")
        self.assertEqual(out["WWV Colorado (m.ann.)"]["power_kw"], 10.0)
        self.assertEqual(out["BPM Xian"]["source_count"], 2)
        self.assertTrue(all(g["signal_type"] == "time" for g in out.values()))

    def test_different_windows_or_sites_stay_separate(self):
        r = self._row
        rows = [r("shortwave.am", "BPM Xian", "Pucheng", start_utc="01:00", end_utc="09:00", lat=35.0, lon=109.5),
                r("shortwave.live", "BPM Xian", "Pucheng", start_utc="09:00", end_utc="10:00"),
                r("shortwave.am", "Radio X", "Site A", lat=10.0, lon=10.0, language="English"),
                r("shortwave.am", "Radio X", "Site B", lat=20.0, lon=20.0, language="English"),  # one source, two sites
                r("shortwave.am", "Radio Y", "Site", language="English", days="Saturday"),
                r("shortwave.live", "Radio Y", "Site", language="English", days="Sunday")]
        self.assertEqual(len(schedule_db.combine_records(rows)), 6)

    def test_abbreviations_language_spellings_and_conflicting_windows_merge(self):
        r = self._row
        rows = [
            r("short-wave.info", "China Radio International", "Kashi-saibagh", language="Chinese", start_utc="04:00",
              end_utc="06:00", days="1234567", lat=39.36, lon=75.76, updated_at="2026-11-06T06:00:00+00:00"),
            r("shortwave.am", "China Radio Int.", "Kashi (Kashgar)", language="Chinese", start_utc="05:00", end_utc="06:00"),
            r("shortwave.live", "China Radio Int.", "Kashi (Kashgar) (Xinjiang)", language="Mandarin Chinese",
              start_utc="05:00", end_utc="06:00", days="Everyday"),
            r("shortwave.am", "IRIB Voice of I.R.Iran", "Sirjan", language="Haussa", start_utc="05:50", end_utc="06:50",
              lat=29.45, lon=55.68),
            r("shortwave.live", "IRIB Voice of I.R.Iran", "Sirjan", language="Hausa", start_utc="05:50", end_utc="06:50",
              days="Everyday"),
        ]
        out = schedule_db.combine_records(rows, utc(2026, 11, 29, 5, 30))
        self.assertEqual(len(out), 2)
        cri = next(g for g in out if g["station"].startswith("China"))
        self.assertEqual((cri["start_utc"], cri["end_utc"], cri["source_count"]), ("05:00", "06:00", 3))
        self.assertEqual(cri["other_windows"], ["Short-Wave.Info: 04:00–06:00"])
        self.assertTrue(cri["on_air"])

    def test_sources_naming_different_sites_merge_and_the_majority_site_wins(self):
        r = self._row
        rows = [r("short-wave.info", "BBC", "Al-Dhabbiya", language="Burmese", start_utc="13:30", end_utc="14:00",
                  days="1234567", lat=24.17, lon=54.25),
                r("shortwave.am", "BBC", "A'Seela", language="Burmese", start_utc="13:30", end_utc="14:00", lat=21.92, lon=59.62),
                r("shortwave.live", "BBC", "A'Seela", language="Burmese", start_utc="13:30", end_utc="14:00", days="Everyday")]
        out = schedule_db.combine_records(rows)
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]["site"], out[0]["lat"]), ("A'Seela", 21.92))
        self.assertEqual(out[0]["other_sites"], ["short-wave.info: Al-Dhabbiya"])

    def test_multi_site_networks_listed_by_each_source_stay_apart(self):
        r = self._row
        rows = [r(src, "CNR1 Jammer", site, language="Chinese", start_utc="02:00", end_utc="10:00", **coords)
                for src in ("shortwave.am", "shortwave.live")
                for site, coords in (("Beijing", {"lat": 39.9, "lon": 116.4} if src == "shortwave.am" else {}),
                                     ("Urumqi", {"lat": 43.8, "lon": 87.6} if src == "shortwave.am" else {}))]
        out = schedule_db.combine_records(rows)
        self.assertEqual(sorted((g["site"], g["source_count"]) for g in out), [("Beijing", 2), ("Urumqi", 2)])

    def test_older_cached_slot_is_superseded_by_a_newer_search(self):
        r = self._row
        rows = [r("short-wave.info", "China Radio International", "Kashi-saibagh", language="Chinese", start_utc="04:00",
                  end_utc="06:00", lat=39.364, lon=75.716, updated_at="2026-11-06T06:07:41+00:00"),
                r("short-wave.info", "China Radio International", "Kashi-saibagh", language="Chinese", start_utc="04:58",
                  end_utc="06:00", lat=39.364, lon=75.716, updated_at="2026-11-29T05:28:22+00:00")]
        out = schedule_db.combine_records(rows)
        self.assertEqual([(g["start_utc"], g["end_utc"]) for g in out], [("04:58", "06:00")])

    def test_same_source_entries_in_different_slots_stay_separate(self):
        r = self._row
        rows = [r("shortwave.live", "Trans World Radio", "Manzini", language="Afar", start_utc="14:40", end_utc="14:57"),
                r("shortwave.live", "Trans World Radio", "Manzini", language="Afar", start_utc="14:45", end_utc="15:30")]
        self.assertEqual(len(schedule_db.combine_records(rows)), 2)

    def test_on_air_is_worked_out_for_the_requested_time(self):
        r = self._row
        rows = [r("shortwave.am", "Alpha", "Somewhere", start_utc="04:00", end_utc="05:00", on_air=1)]
        self.assertFalse(schedule_db.combine_records([dict(x) for x in rows], utc(2026, 11, 29, 5, 13))[0]["on_air"])
        self.assertTrue(schedule_db.combine_records([dict(x) for x in rows], utc(2026, 11, 29, 4, 13))[0]["on_air"])

    def test_missing_coordinates_come_from_the_same_named_site(self):
        rows = [{"site": "🇮🇷 Sirjan (Kerman)", "lat": None, "lon": None},
                {"site": "Nowhere Special", "lat": None, "lon": None}]
        schedule_db._gazetteer_cache["stamp"] = None
        with schedule_db.connect() as db:
            db.execute("INSERT OR REPLACE INTO schedules(source,source_key,frequency_khz,station,site,lat,lon,updated_at) "
                       "VALUES('shortwave.am','gz',9999,'X','Sirjan',29.45,55.68,'2026-11-29')")
        filled = schedule_db._fill_coordinates(rows)
        self.assertEqual((filled[0]["lat"], filled[0]["lon"], filled[0]["coords_estimated"]), (29.45, 55.68, True))
        self.assertIsNone(filled[1]["lat"])
        with schedule_db.connect() as db:
            db.execute("DELETE FROM schedules WHERE source_key='gz'")
        schedule_db._gazetteer_cache["stamp"] = None

    def test_a_long_listing_over_hourly_slots_corroborates_them(self):
        r = self._row
        hour = lambda src, a, b: r(src, "China Radio Int.", "Beijing", language="English", start_utc=a, end_utc=b)
        rows = [hour("shortwave.am", "00:00", "01:00"), hour("shortwave.am", "01:00", "02:00"),
                hour("shortwave.live", "00:00", "01:00"), hour("shortwave.live", "01:00", "02:00"),
                r("short-wave.info", "China Radio International", "Beijing", language="English", start_utc="00:00", end_utc="01:57")]
        out = sorted(schedule_db.combine_records(rows), key=lambda g: g["start_utc"])
        self.assertEqual([(g["start_utc"], g["end_utc"], g["source_count"]) for g in out], [("00:00", "01:00", 3), ("01:00", "02:00", 3)])
        self.assertEqual(out[0]["other_windows"], ["Short-Wave.Info: 00:00–01:57"])

    def test_broadcaster_and_transmitter_countries(self):
        r = self._row
        rows = [r("shortwave.live", "Relay Voice", "🇲🇱 Mali", language="Arabic", country_code="CHN"),
                r("short-wave.info", "Info Only", "Somewhere", language="English", country_code="OMA"),
                r("shortwave.am", "Nobody Says", "Elsewhere", language="English", frequency_khz=9999.0)]
        schedule_db._gazetteer_cache["stamp"] = None
        out = {g["station"]: g for g in schedule_db.combine_records(rows)}
        self.assertEqual((out["Relay Voice"]["broadcaster_country"], out["Relay Voice"]["transmitter_country"]), ("CN", "ML"))
        self.assertEqual((out["Info Only"]["broadcaster_country"], out["Info Only"]["transmitter_country"]), ("", "OM"))
        self.assertEqual((out["Nobody Says"]["broadcaster_country"], out["Nobody Says"]["transmitter_country"]), ("", ""))
        self.assertEqual([schedule_db.iso_country(c) for c in ("G", "TKS", "CLA", "XUU", "ml")], ["GB", "CN", "CLA", "", "ML"])

    def test_signal_type_guesses(self):
        st = schedule_db.signal_type
        self.assertEqual(st({"station": "US Air Force Messages", "language": "English"}), "ssb")
        self.assertEqual(st({"station": "Reykjavik HFDL (ID3)", "language": "HFDL Squitter (Aircraft comms station)"}), "data")
        self.assertEqual(st({"station": "4XZ Israeli Navy Haifa", "language": "Morse Station"}), "cw")
        self.assertEqual(st({"station": "CNR1 DIGITAL", "language": "Chinese"}), "drm")
        self.assertEqual(st({"station": "CNR1 Jammer/Firedrake", "language": "Chinese"}), "jammer")
        self.assertEqual(st({"station": "BBC World Service", "language": "English"}), "am")
        self.assertEqual(st({"station": "Utility", "language": "English", "days": "Upper Side Band"}), "ssb")


class Parser(unittest.TestCase):
    HTML = ('<table id="output"><tr id="row1" class="onair" onmouseover="cross(22.5, 88.3, \'x\')">'
            '<td>9590</td><td><a href="?station=BBC">BBC</a></td><td>1500</td><td>1600</td><td>1234567</td>'
            '<td><a href="?language=English">English</a></td><td>250</td><td>45</td>'
            '<td><div class="flag G"></div><a href="?txsite=Woofferton">Woofferton</a></td></tr></table>')

    def test_short_wave_info_row(self):
        parser = server.ResultsParser()
        parser.feed(self.HTML)
        self.assertEqual(len(parser.records), 1)
        r = parser.records[0]
        self.assertEqual((r["frequency_khz"], r["station"], r["language"], r["power_kw"]), (9590.0, "BBC", "English", 250.0))
        self.assertEqual((r["azimuth"], r["site"], r["country_code"], r["on_air"]), ("45", "Woofferton", "G", True))
        self.assertEqual((r["lat"], r["lon"]), (22.5, 88.3))


class HttpServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def call(self, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        body = resp.read()
        conn.close()
        return resp.status, body

    def test_post_rejects_foreign_origin_and_host(self):
        self.assertEqual(self.call("POST", "/api/shutdown", {"Origin": "http://evil.example"})[0], 403)
        self.assertEqual(self.call("POST", "/api/shutdown", {"Host": "evil.example"})[0], 403)

    def test_host_check_applies_when_bound_to_all_interfaces(self):
        # Container mode (SWL_HOST=0.0.0.0) must still reject a rebinding page whose Origin equals its Host.
        original = server.HOST
        server.HOST = "0.0.0.0"
        try:
            evil = {"Host": "evil.example:9080", "Origin": "http://evil.example:9080"}
            self.assertEqual(self.call("POST", "/api/shutdown", evil)[0], 403)
            # A same-origin POST passes the check and reaches routing (unknown path -> 404, no side effects).
            self.assertEqual(self.call("POST", "/api/no-such-endpoint", {"Origin": f"http://127.0.0.1:{self.port}"})[0], 404)
        finally:
            server.HOST = original

    def test_static_allow_list(self):
        self.assertEqual(self.call("GET", "/static/app.css")[0], 200)
        self.assertEqual(self.call("GET", "/static/js/main.js")[0], 200)
        for bad in ("/static/../server.py", "/static/js/../../server.py", "/static/js/package.json",
                    "/static/%2e%2e/server.py", "/static/js/nope.js", "/static/server.py"):
            self.assertEqual(self.call("GET", bad)[0], 404, bad)

    def test_onair_validates_time(self):
        self.assertEqual(self.call("GET", "/api/onair?at=garbage")[0], 400)
        self.assertEqual(self.call("GET", "/api/onair?at=2001-01-01T00:00:00Z")[0], 400)



if __name__ == "__main__":
    unittest.main()
