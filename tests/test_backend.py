"""Backend tests: schedule maths, parsers, and the local HTTP server's safety checks.

Run from the project root:  python -m unittest discover -s tests -v
"""
import datetime as dt
import http.client
import json
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import schedule_db  # noqa: E402
import india_radio  # noqa: E402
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


class RadioDisplay(unittest.TestCase):
    """FM/MW frequency strings and channel-grid sanity flags."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.original = schedule_db.DB_PATH
        schedule_db.DB_PATH = Path(cls.tmp.name) / "radio.sqlite3"
        schedule_db.init_db()
        rows = [("FM", 100000.0), ("FM", 100100.0), ("FM", 93500.0), ("FM", 104050.0), ("FM", 120000.0),
                ("MW", 1134.0), ("MW", 1142.0), ("MW", 531.0), ("MW", 1700.0)]
        with schedule_db.connect() as db:
            db.execute("""CREATE TABLE india_radio (mode TEXT NOT NULL, record_key TEXT NOT NULL, station TEXT NOT NULL,
                city TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'India', frequency_khz REAL NOT NULL,
                station_url TEXT NOT NULL DEFAULT '', page_url TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '',
                data_quality TEXT NOT NULL DEFAULT '', lat REAL, lon REAL, updated_at TEXT NOT NULL DEFAULT '',
                PRIMARY KEY(mode, record_key))""")
            db.executemany("INSERT INTO india_radio(mode,record_key,station,frequency_khz) VALUES(?,?,?,?)",
                           [(m, f"{m}{f}", f"S{f:g}", f) for m, f in rows])

    @classmethod
    def tearDownClass(cls):
        schedule_db.DB_PATH = cls.original
        cls.tmp.cleanup()

    def by_freq(self, mode):
        return {r["frequency_khz"]: r for r in india_radio.search(mode, "")}

    def test_fm_shows_a_dial_style_decimal(self):
        fm = self.by_freq("FM")
        self.assertEqual(fm[100000.0]["frequency_display"], "100.0 MHz")
        self.assertEqual(fm[100100.0]["frequency_display"], "100.1 MHz")
        self.assertEqual(fm[104050.0]["frequency_display"], "104.05 MHz")

    def test_fm_flags_out_of_band(self):
        fm = self.by_freq("FM")
        self.assertEqual(fm[93500.0]["frequency_check"], "")
        self.assertNotEqual(fm[120000.0]["frequency_check"], "")

    def test_mw_grid_flags_off_channel_frequencies(self):
        mw = self.by_freq("MW")
        self.assertEqual(mw[1134.0]["frequency_check"], "")  # 531 + 67 * 9
        self.assertEqual(mw[531.0]["frequency_check"], "")
        self.assertIn("9 kHz", mw[1142.0]["frequency_check"])
        self.assertNotEqual(mw[1700.0]["frequency_check"], "")  # above the MW band


class OfficialOverrides(unittest.TestCase):
    """Prasar Bharati-listed rows replace stale Wikipedia-derived ones."""

    @staticmethod
    def wiki_row(mode, station, city, freq, state="West Bengal"):
        return {"mode": mode, "station": station, "city": city, "state": state, "frequency_khz": freq,
                "data_quality": "Wikipedia seed · verify on air", "page_url": "x", "station_url": "x", "details": ""}

    def test_west_bengal_mw_is_exactly_the_four_official_transmitters(self):
        stale = [self.wiki_row("MW", "Akashvani Chinsurah", "Chinsurah", 1134.0),
                 self.wiki_row("MW", "Akashvani External Services", "Kolkata", 1142.0),
                 self.wiki_row("MW", "Akashvani Kolkata C", "Kolkata", 1323.0),
                 self.wiki_row("MW", "Akashvani Kurseong", "Kurseong", 1440.0),
                 self.wiki_row("MW", "Akashvani Gitanjali", "Kolkata", 657.0)]
        out = india_radio.apply_official_overrides(stale)
        got = sorted((r["city"], r["frequency_khz"]) for r in out if r["mode"] == "MW" and r["state"] == "West Bengal")
        self.assertEqual(got, [("Chinsurah", 594.0), ("Kolkata", 657.0), ("Kolkata", 1008.0), ("Siliguri", 711.0)])
        self.assertTrue(all(r["data_quality"].startswith("Prasar Bharati") for r in out if r["mode"] == "MW"))

    def test_other_states_and_modes_are_untouched(self):
        rows = [self.wiki_row("MW", "Akashvani Patna", "Patna", 900.0, state="Bihar"),
                self.wiki_row("FM", "Some FM", "Kolkata", 93500.0)]
        out = india_radio.apply_official_overrides(rows)
        self.assertIn(("Patna", 900.0), [(r["city"], r["frequency_khz"]) for r in out])
        self.assertIn(("Kolkata", 93500.0), [(r["city"], r["frequency_khz"]) for r in out if r["mode"] == "FM"])

    def test_kolkata_fm_official_rows_present_and_cite_2024_list(self):
        fm = [r for r in india_radio.apply_official_overrides([]) if r["mode"] == "FM"]
        self.assertEqual(sorted(r["frequency_khz"] for r in fm), [100100.0, 101800.0, 107000.0])
        self.assertTrue(any("310524" in r["page_url"] for r in fm))

    def test_chinsurah_has_fallback_coordinates_near_kolkata(self):
        lat, lon = india_radio.FALLBACK_CITY_COORDS["chinsurah"]
        km = ((lat - 22.57) ** 2 + ((lon - 88.36) * 0.92) ** 2) ** 0.5 * 111
        self.assertTrue(20 < km < 50)  # inside the 50 km "my city" scope, not at Kolkata's centre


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

    def test_config_is_json(self):
        status, body = self.call("GET", "/api/config")
        self.assertEqual(status, 200)
        self.assertIn("modes", json.loads(body))


if __name__ == "__main__":
    unittest.main()
