"""Local SQLite schedule cache and polite public-source refreshers."""

from __future__ import annotations

import datetime as dt
import hashlib
import html
import json
import os
import re
import sqlite3
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("SWL_DB_PATH") or ROOT / "schedule.sqlite3")
UA = "SWL-Band-Finder/1.0 (personal local schedule cache)"
SHORTWAVE_AM_API = "https://shortwave.am/api/results"
SHORTWAVE_LIVE = "https://shortwave.live/freq"
INFO_HOST = "https://www.short-wave.info/index.php"
FULL_FEEDS = ("shortwave.am", "shortwave.live")
QUERY_KEYS = {"band", "freq", "station", "language", "txsite"}
VERIFIED_STATION_ALIASES = (
    ("AIR Akashvani Ext.Sce", "All India Radio (Akashvani) External Services",
     "https://prasarbharati.gov.in/en/akashvani/"),
    ("Akashvani Ext.Sce", "All India Radio (Akashvani) External Services",
     "https://prasarbharati.gov.in/en/akashvani/"),
    ("AIR Akashvani External Service", "All India Radio (Akashvani) External Services",
     "https://prasarbharati.gov.in/en/akashvani/"),
)


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def utc_stamp() -> str:
    return utc_now().replace(microsecond=0).isoformat()


class _Connection(sqlite3.Connection):
    """`with connect() as db:` commits/rolls back like sqlite3, then also closes the handle."""

    def __exit__(self, *exc):
        try:
            return super().__exit__(*exc)
        finally:
            self.close()


def connect() -> sqlite3.Connection:
    db = sqlite3.connect(DB_PATH, timeout=30, factory=_Connection)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    return db


def init_db() -> None:
    with connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS schedules (
                source TEXT NOT NULL,
                source_key TEXT NOT NULL,
                frequency_khz REAL NOT NULL,
                station TEXT NOT NULL,
                site TEXT DEFAULT '',
                language TEXT DEFAULT '',
                target TEXT DEFAULT '',
                start_utc TEXT DEFAULT '',
                end_utc TEXT DEFAULT '',
                days TEXT DEFAULT '',
                power_kw REAL,
                azimuth TEXT DEFAULT '',
                lat REAL,
                lon REAL,
                country_code TEXT DEFAULT '',
                on_air INTEGER DEFAULT 0,
                source_url TEXT DEFAULT '',
                raw_json TEXT DEFAULT '{}',
                updated_at TEXT NOT NULL,
                PRIMARY KEY (source, source_key)
            );
            CREATE INDEX IF NOT EXISTS idx_schedules_frequency ON schedules(frequency_khz);
            CREATE INDEX IF NOT EXISTS idx_schedules_station ON schedules(station COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS idx_schedules_source ON schedules(source);
            CREATE TABLE IF NOT EXISTS source_state (
                source TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                updated_at TEXT DEFAULT '',
                row_count INTEGER DEFAULT 0,
                message TEXT DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS info_query_cache (
                query_key TEXT PRIMARY KEY,
                attempted_at TEXT NOT NULL,
                succeeded_at TEXT DEFAULT '',
                message TEXT DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS station_name_aliases (
                raw_name_key TEXT PRIMARY KEY,
                raw_name TEXT NOT NULL,
                display_name TEXT NOT NULL,
                evidence_url TEXT NOT NULL,
                verified INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );
        """)
        # The app no longer has an FM/MW catalogue; drop what earlier versions stored.
        db.execute("DROP TABLE IF EXISTS india_radio")
        db.execute("DELETE FROM source_state WHERE source LIKE 'wikipedia.%'")
        for raw_name, display_name, evidence_url in VERIFIED_STATION_ALIASES:
            raw_key = re.sub(r"[^a-z0-9]+", "", raw_name.lower())
            db.execute("""INSERT OR IGNORE INTO station_name_aliases
                       (raw_name_key,raw_name,display_name,evidence_url,verified,updated_at)
                       VALUES(?,?,?,?,1,?)""",
                       (raw_key, raw_name, display_name, evidence_url, utc_stamp()))


def number(value):
    try:
        if value in (None, "", "ND", "?"):
            return None
        return float(str(value).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def coordinate(value):
    """Decode decimal, DD[NSEW]MM, or DDMMSS[NSEW] coordinates."""
    if value is None:
        return None
    text = str(value).strip().upper()
    match = re.fullmatch(r"(\d{1,3})([NSEW])(\d{1,2})", text)
    if match:
        deg, direction, minutes = match.groups()
        value = int(deg) + int(minutes) / 60
        return -value if direction in "SW" else value
    match = re.fullmatch(r"(\d{2,3})(\d{2})(\d{2})([NSEW])", text)
    if match:
        deg, minutes, seconds, direction = match.groups()
        value = int(deg) + int(minutes) / 60 + int(seconds) / 3600
        return -value if direction in "SW" else value
    try:
        return float(text)
    except ValueError:
        return None


def hhmm(value):
    text = re.sub(r"\D", "", str(value or ""))
    if len(text) == 3:
        text = "0" + text
    if len(text) == 4:
        return text[:2] + ":" + text[2:]
    return str(value or "")[:5]


_WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_ORDINALS = {"first": 1, "1st": 1, "second": 2, "2nd": 2, "third": 3, "3rd": 3, "fourth": 4, "4th": 4, "last": -1}


def day_rule(days: str) -> tuple[str, object]:
    """Parse a schedule's day field. Returns one of
    ("every", None)        unstated or daily
    ("weekdays", {0..6})   Monday = 0; digits use 1 = Monday ... 7 = Sunday, dots are gaps ("1.....7")
    ("date", (month, day)) "Broadcast only on 3 Nov"
    ("monthly", (n, wd))   "First Saturday of the month"; n = -1 for "last"
    ("irregular", None)    "Irregular", "Alternative frequency, not usually in use": no fixed schedule."""
    d = str(days or "").strip().lower()
    if not d or any(x in d for x in ("everyday", "daily", "all days")):
        return "every", None
    if re.fullmatch(r"[1-7.]+", d):
        found = {int(c) - 1 for c in d if c != "."}
        return ("weekdays", found) if found else ("every", None)
    if "irregular" in d or "alternative" in d or "not usually" in d:
        return "irregular", None
    m = re.search(r"only on (\d{1,2}) ([a-z]{3})", d)
    if m and m.group(2) in _MONTHS:
        return "date", (_MONTHS.index(m.group(2)) + 1, int(m.group(1)))
    m = re.search(r"(first|1st|second|2nd|third|3rd|fourth|4th|last) ([a-z]+) of the month", d)
    if m and m.group(2)[:3] in _WEEKDAYS:
        return "monthly", (_ORDINALS[m.group(1)], _WEEKDAYS.index(m.group(2)[:3]))
    found = {i for i, name in enumerate(_WEEKDAYS) if re.search(rf"\b{name}", d)}
    # "Monday to Friday" without the day list in brackets: fill the range.
    m = re.fullmatch(r"([a-z]+) to ([a-z]+)", d)
    if m and m.group(1)[:3] in _WEEKDAYS and m.group(2)[:3] in _WEEKDAYS:
        a, b = _WEEKDAYS.index(m.group(1)[:3]), _WEEKDAYS.index(m.group(2)[:3])
        found = {(a + i) % 7 for i in range((b - a) % 7 + 1)}
    return ("weekdays", found) if found else ("every", None)


def _day_matches(rule: tuple[str, object], date: dt.date) -> bool:
    kind, value = rule
    if kind == "every":
        return True
    if kind == "weekdays":
        return date.weekday() in value
    if kind == "date":
        return (date.month, date.day) == value
    if kind == "monthly":
        n, weekday = value
        if date.weekday() != weekday:
            return False
        if n == -1:
            return (date + dt.timedelta(days=7)).month != date.month
        return (date.day - 1) // 7 + 1 == n
    return False  # irregular: never assume it is on air


def schedule_on_air(start: str, end: str, days: str = "", now: dt.datetime | None = None) -> bool:
    """Whether the published time/day window includes the given UTC minute (default: now)."""
    now = now or utc_now()
    try:
        a = int(re.sub(r"\D", "", start)[-4:])
        b = int(re.sub(r"\D", "", end)[-4:])
    except (TypeError, ValueError):
        return False
    a, b = a % 2400, b % 2400  # 24:00 is midnight
    minute = now.hour * 100 + now.minute
    if a == b:  # identical start/end (e.g. 00:00-00:00 or 00:00-24:00) is a 24-hour carrier
        active = True
    else:
        active = (a <= minute < b) if a <= b else (minute >= a or minute < b)
    if not active:
        return False
    date = now.date()
    if a > b and minute < b:
        date -= dt.timedelta(days=1)  # after midnight the window belongs to the previous day
    return _day_matches(day_rule(days), date)


def normalize_record(row: dict, source: str, key: str | None = None) -> dict | None:
    freq = number(row.get("frequency_khz", row.get("frequency")))
    station = str(row.get("station", row.get("name", "")) or "").strip()
    if not freq or not station:
        return None
    start = hhmm(row.get("start_utc", row.get("timestart", row.get("start", ""))))
    end = hhmm(row.get("end_utc", row.get("timeend", row.get("end", ""))))
    days = str(row.get("days", "") or "").strip()
    az = row.get("azimuth", row.get("azi", ""))
    aznum = number(az)
    if aznum is not None and 0 <= aznum < 360:
        az = f"{aznum:g}"
    elif str(az).strip().lower() in ("nd", "non-directional", "nondirectional") or aznum == 999:
        az = "ND"
    else:
        az = str(az or "?").strip()
    normalized = {
        "source": source,
        "source_key": str(key if key is not None else row.get("id") or hashlib.sha1(json.dumps(row, sort_keys=True, ensure_ascii=False).encode()).hexdigest()),
        "frequency_khz": freq,
        "station": station,
        "site": str(row.get("site", row.get("transmitter", "")) or "").strip(),
        "language": str(row.get("language", "") or "").strip(),
        "target": str(row.get("target", "") or "").strip(),
        "start_utc": start,
        "end_utc": end,
        "days": days,
        "power_kw": number(row.get("power_kw", row.get("power"))),
        "azimuth": az,
        "lat": coordinate(row.get("lat", row.get("latitude"))),
        "lon": coordinate(row.get("lon", row.get("longitude"))),
        "country_code": str(row.get("country_code", "") or "").strip().upper(),
        "on_air": bool(row.get("on_air", row.get("onnow", schedule_on_air(start, end, days)))),
        "source_url": str(row.get("source_url", "") or ""),
        "raw_json": json.dumps(row, ensure_ascii=False, separators=(",", ":")),
        "updated_at": utc_stamp(),
    }
    return normalized


def save_feed(source: str, records: list[dict], replace: bool) -> int:
    normalized = [x for x in (normalize_record(r, source) for r in records) if x]
    if not normalized:
        raise RuntimeError(f"{source} returned no usable schedule records; keeping the previous database rows.")
    fields = list(normalized[0])
    marks = ",".join("?" for _ in fields)
    with connect() as db:
        if replace:
            db.execute("DELETE FROM schedules WHERE source=?", (source,))
        db.executemany(
            f"INSERT OR REPLACE INTO schedules ({','.join(fields)}) VALUES ({marks})",
            [[record[field] for field in fields] for record in normalized],
        )
        db.execute("""INSERT INTO source_state(source,status,updated_at,row_count,message)
                      VALUES(?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET
                      status=excluded.status,updated_at=excluded.updated_at,
                      row_count=excluded.row_count,message=excluded.message""",
                   (source, "ok", utc_stamp(), len(normalized), ""))
    return len(normalized)


def record_failure(source: str, error: str) -> None:
    with connect() as db:
        prior = db.execute("SELECT row_count,updated_at FROM source_state WHERE source=?", (source,)).fetchone()
        db.execute("""INSERT INTO source_state(source,status,updated_at,row_count,message)
                      VALUES(?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET
                      status=excluded.status,message=excluded.message""",
                   (source, "error", prior["updated_at"] if prior else "", prior["row_count"] if prior else 0, str(error)[:500]))


def request(url: str, data: bytes | None = None, content_type: str | None = None, timeout: int = 45) -> bytes:
    headers = {"User-Agent": UA, "Accept": "application/json,text/html,application/xhtml+xml,*/*"}
    if content_type:
        headers["Content-Type"] = content_type
    if "shortwave.live" in url:
        headers["Referer"] = "https://shortwave.live/"
    if "shortwave.am" in url:
        headers["Referer"] = "https://shortwave.am/"
        headers["X-Requested-With"] = "XMLHttpRequest"
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        payload = response.read(20_000_001)
    if len(payload) > 20_000_000:
        raise RuntimeError("Schedule source response exceeded the 20 MB safety limit.")
    return payload


def fetch_shortwave_am() -> list[dict]:
    now = utc_now()
    form = urllib.parse.urlencode({
        "station": "ANY", "language": "ANY", "freq": "",
        "hour": f"{now.hour:02d}", "minute": f"{now.minute:02d}",
    }).encode()
    raw = request(SHORTWAVE_AM_API, form, "application/x-www-form-urlencoded; charset=UTF-8")
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, list):
        raise RuntimeError("Shortwave.am returned an unexpected JSON format.")
    out = []
    for row in data:
        if not isinstance(row, dict):
            continue
        row["source_url"] = "https://shortwave.am/"
        out.append(row)
    return out


class LiveScheduleParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows: list[dict] = []
        self.row = None
        self.cells: list[str] = []
        self.cell: list[str] | None = None
        self.country_code = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "tr" and attrs.get("start_time") is not None:
            self.row = {"id": attrs.get("id", ""), "start_utc": attrs.get("start_time", ""),
                        "end_utc": attrs.get("end_time", ""), "days": attrs.get("days", "")}
            self.cells = []
        elif tag == "td" and self.row is not None:
            self.cell = []
        elif tag == "a" and self.cell is not None:
            href = attrs.get("href", "")
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(href).query)
            if "country" in query:
                self.country_code = query["country"][0]

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag == "td" and self.cell is not None:
            self.cells.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if len(self.cells) >= 8:
                self.row.update({
                    "frequency": self.cells[0], "name": self.cells[1],
                    "transmitter": self.cells[2], "country_code": self.country_code,
                    "language": self.cells[3], "target": self.cells[4],
                    "start": self.cells[5], "end": self.cells[6], "days": self.cells[7],
                    "source_url": "https://shortwave.live/",
                })
                self.rows.append(self.row)
            self.row = None
            self.cell = None
            self.country_code = ""


def fetch_shortwave_live() -> list[dict]:
    now = utc_now()
    query = urllib.parse.urlencode({
        "station": "", "language": "", "target": "", "band": "2300-29999",
        "hour": f"{now.hour:02d}", "minute": f"{now.minute:02d}",
    })
    raw = request(SHORTWAVE_LIVE + "?" + query, timeout=90)
    parser = LiveScheduleParser()
    parser.feed(raw.decode("utf-8", "replace"))
    if not parser.rows:
        raise RuntimeError("Shortwave.live returned no parseable schedule rows.")
    return parser.rows


def update_full_sources() -> dict:
    """Refresh complete schedule dumps; one failed source never erases its old cache."""
    results = {}
    for name, fetcher in (("shortwave.am", fetch_shortwave_am), ("shortwave.live", fetch_shortwave_live)):
        try:
            rows = fetcher()
            count = save_feed(name, rows, replace=True)
            results[name] = {"status": "ok", "rows": count}
        except Exception as exc:
            record_failure(name, str(exc))
            results[name] = {"status": "error", "error": str(exc)}
    return results


INFO_MAX_AGE_DAYS = 30


def save_shortwave_info(rows: list[dict], query_key: str) -> int:
    """Store one Short-Wave.Info search. A search returns only the hours around the time it is made,
    so earlier rows for the same band are kept; rows no search has returned for 30 days are removed,
    so entries the site has dropped do not linger."""
    def stable_key(row: dict) -> str:
        identity = "|".join(str(row.get(k, "")) for k in ("frequency_khz", "station", "start_utc", "end_utc", "language", "site"))
        return hashlib.sha1(identity.lower().encode("utf-8")).hexdigest()
    normalized = [x for x in (normalize_record(r, "short-wave.info", stable_key(r)) for r in rows) if x]
    if not normalized:
        raise RuntimeError("Short-Wave.Info returned no parseable rows for this search.")
    fields = list(normalized[0])
    marks = ",".join("?" for _ in fields)
    cutoff = (utc_now() - dt.timedelta(days=INFO_MAX_AGE_DAYS)).replace(microsecond=0).isoformat()
    with connect() as db:
        db.execute("DELETE FROM schedules WHERE source='short-wave.info' AND updated_at < ?", (cutoff,))
        db.executemany(f"INSERT OR REPLACE INTO schedules ({','.join(fields)}) VALUES ({marks})",
                       [[x[f] for f in fields] for x in normalized])
        count = db.execute("SELECT COUNT(*) FROM schedules WHERE source='short-wave.info'").fetchone()[0]
        db.execute("""INSERT INTO source_state(source,status,updated_at,row_count,message)
                      VALUES('short-wave.info','ok',?,?,?) ON CONFLICT(source) DO UPDATE SET
                      status='ok',updated_at=excluded.updated_at,row_count=excluded.row_count,message=''""",
                   (utc_stamp(), count, f"On-demand cache; last search: {query_key}"))
    return len(normalized)


def should_refresh_info(query_key: str, min_gap_minutes: int = 10, query_ttl_hours: int = 6) -> bool:
    now = utc_now()
    with connect() as db:
        row = db.execute("SELECT attempted_at,succeeded_at,message FROM info_query_cache WHERE query_key=?", (query_key,)).fetchone()
        if row and row["succeeded_at"]:
            try:
                if now - dt.datetime.fromisoformat(row["succeeded_at"]) < dt.timedelta(hours=query_ttl_hours):
                    return False
            except ValueError:
                pass
        state = db.execute("SELECT updated_at,status FROM source_state WHERE source='short-wave.info'").fetchone()
        if state and state["status"] == "error":
            try:
                if now - dt.datetime.fromisoformat(state["updated_at"]) < dt.timedelta(minutes=30):
                    return False
            except ValueError:
                pass
        latest = db.execute("SELECT attempted_at,message FROM info_query_cache ORDER BY attempted_at DESC LIMIT 1").fetchone()
        if latest:
            try:
                cooldown = 30 if latest["message"] else min_gap_minutes
                if now - dt.datetime.fromisoformat(latest["attempted_at"]) < dt.timedelta(minutes=cooldown):
                    return False
            except ValueError:
                pass
        db.execute("""INSERT INTO info_query_cache(query_key,attempted_at,succeeded_at,message)
                      VALUES(?,?, '', '') ON CONFLICT(query_key) DO UPDATE SET attempted_at=excluded.attempted_at,message=''""",
                   (query_key, utc_stamp()))
    return True


def finish_info_query(query_key: str, error: str = "") -> None:
    with connect() as db:
        if error:
            db.execute("UPDATE info_query_cache SET message=? WHERE query_key=?", (str(error)[:500], query_key))
            prior = db.execute("SELECT row_count,updated_at FROM source_state WHERE source='short-wave.info'").fetchone()
            db.execute("""INSERT INTO source_state(source,status,updated_at,row_count,message)
                          VALUES('short-wave.info','error',?,?,?) ON CONFLICT(source) DO UPDATE SET
                          status='error',message=excluded.message""",
                       (prior["updated_at"] if prior else "", prior["row_count"] if prior else 0, str(error)[:500]))
        else:
            db.execute("UPDATE info_query_cache SET succeeded_at=?,message='' WHERE query_key=?", (utc_stamp(), query_key))


def query_schedule(params: dict[str, str], at: dt.datetime | None = None) -> list[dict]:
    """Read matching rows only from the local database; on_air is worked out for `at` (UTC, default now)."""
    init_db()
    clauses, values = scope_clause(params)
    wanted = _transmitter_code(params.get("txsite", ""))
    if wanted:
        clauses, values = ["1=1"], []
    with connect() as db:
        rows = [dict(row) for row in db.execute(
            "SELECT * FROM schedules WHERE " + " AND ".join(clauses) + " ORDER BY frequency_khz, station COLLATE NOCASE", values)]
    # The stored on-air flag is not used: Shortwave.am and Short-Wave.Info report it for the moment
    # they were fetched. combine_records works it out for `at`.
    groups = combine_records(_fill_coordinates(rows), at)
    return [g for g in groups if g["transmitter_country"] == wanted] if wanted else groups


def _transmitter_code(text: str) -> str:
    """ISO code when the site search is a country code (ITU such as CHN or G, or ISO such as CN)."""
    code = str(text or "").strip()
    if not code.isupper() or len(code) > 3:
        return ""
    iso = iso_country(code)
    return "" if iso == CLANDESTINE else iso


def scope_clause(params: dict[str, str]) -> tuple[list[str], list]:
    """SQL condition for one search; also used to replace Short-Wave.Info rows for that search."""
    query = {k: v.strip() for k, v in params.items() if k in {"band", "freq", "station", "language", "txsite"} and v.strip()}
    if len(query) != 1:
        raise ValueError("Choose exactly one search: band, frequency, station, language, or transmitter site.")
    clauses, values = [], []
    if "band" in query:
        bounds = {"120m":(2300,2500),"90m":(3200,3400),"75m":(3900,4050),"60m":(4700,5100),"49m":(5800,6300),"41m":(7200,7600),"31m":(9300,9995),"25m":(11500,12200),"22m":(13500,13900),"19m":(15000,15900),"16m":(17400,17995),"15m":(18800,19100),"13m":(21450,21995),"11m":(25500,26200)}
        if query["band"] not in bounds:
            raise ValueError("Unknown broadcast band.")
        lo, hi = bounds[query["band"]]
        clauses.append("frequency_khz BETWEEN ? AND ?"); values.extend([lo, hi])
    elif "freq" in query:
        freq = number(query["freq"])
        if freq is None or not 100 <= freq <= 30000:
            raise ValueError("Frequency must be between 100 and 30000 kHz.")
        tol = 5 if params.get("porm") == "5" else 0.05
        clauses.append("frequency_khz BETWEEN ? AND ?"); values.extend([freq-tol, freq+tol])
    elif "station" in query:
        clauses.append("(station LIKE ? COLLATE NOCASE OR raw_json LIKE ? COLLATE NOCASE OR station IN "
                       "(SELECT raw_name FROM station_name_aliases WHERE display_name LIKE ? COLLATE NOCASE AND verified=1))")
        values.extend(["%"+query["station"][:120]+"%", "%"+query["station"][:120]+"%",
                       "%"+query["station"][:120]+"%"])
    elif "language" in query:
        clauses.append("language LIKE ? COLLATE NOCASE"); values.append("%"+query["language"][:120]+"%")
    elif "txsite" in query:
        clauses.append("(site LIKE ? COLLATE NOCASE OR country_code LIKE ? COLLATE NOCASE)")
        values.extend(["%"+query["txsite"][:120]+"%", "%"+query["txsite"][:20]+"%"])
    return clauses, values


def _norm(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").lower())


# Sources use ITU country codes; the page uses ISO 3166-1 alpha-2.
_ITU_PAIRS = (
    "AFG AF AFS ZA ALB AL ALG DZ ALS US ARG AR ARM AM ARS SA ASC SH AUS AU AUT AT AZE AZ AZR PT B BR BDI BI BEL BE "
    "BER BM BGD BD BHR BH BIH BA BLR BY BOL BO BOT BW BRU BN BTN BT BUL BG CAN CA CBG KH CHL CL CHN CN CLM CO CLN LK "
    "CNR ES COG CG CTI CI CUB CU CVA VA CYM KY CYP CY CZE CZ D DE DJI DJ DNK DK E ES EGY EG EQA EC ERI ER EST EE "
    "ETH ET F FR FIN FI FJI FJ G GB GAB GA GHA GH GRC GR GRL GL GUI GN GUM GU HKG HK HNG HU HOL NL HRV HR HWA US "
    "I IT IND IN INS ID IRL IE IRN IR IRQ IQ ISL IS ISR IL J JP JOR JO KAZ KZ KEN KE KGZ KG KOR KR KRE KP KWT KW "
    "LAO LA LBN LB LBR LR LTU LT LUX LU LVA LV MAU MU MDA MD MDG MG MEX MX MKD MK MLA MY MLI ML MMR MM MNG MN "
    "MRT MQ MWI MW MYA MM NCG NI NGR NE NIG NG NOR NO NPL NP NZL NZ OCE PF OMA OM PAK PK PHL PH PNG PG PNR PA "
    "POL PL POR PT PRU PE PTR PR QAT QA REU RE ROU RO RRW RW RUS RU S SE SDN SD SEN SN SEY SC SLM SB SNG SG SOM SO "
    "SRB RS SRL SL SUI CH SVK SK SVN SI SWZ SZ SYR SY TCD TD THA TH TIB CN TJK TJ TKS CN TRD TT TUR TR TWN TW "
    "TZA TZ UAE AE UGA UG UKR UA USA US UZB UZ VEN VE VTN VN VUT VU YEM YE ZMB ZM ZWE ZW")
ITU_TO_ISO = dict(zip(_ITU_PAIRS.split()[::2], _ITU_PAIRS.split()[1::2]))
CLANDESTINE = "CLA"  # opposition and clandestine broadcasters have no country


def iso_country(code: str) -> str:
    """ISO alpha-2 for a source's country code, CLANDESTINE, or "" when unknown."""
    code = str(code or "").strip().upper()
    if code == CLANDESTINE:
        return code
    return ITU_TO_ISO.get(code, code if len(code) == 2 and code.isalpha() else "")


def flag_country(site: str) -> str:
    """ISO code from the flag emoji Shortwave.live puts before a transmitter site."""
    match = re.search("[\U0001F1E6-\U0001F1FF]{2}", str(site or ""))
    code = "".join(chr(ord(c) - 0x1F1E6 + ord("A")) for c in match.group()) if match else ""
    return {"IC": "ES"}.get(code, code)  # the Canary Islands have no flag image of their own


def _site_keys(site: str) -> list[str]:
    """Lookup keys for a transmitter site: the whole name, and the name without its "(region)" note."""
    text = re.sub(r"[^\w\s(),'-]", "", str(site or ""), flags=re.UNICODE)
    keys = [_norm(text), _norm(text.split("(", 1)[0])]
    return [k for k in dict.fromkeys(keys) if len(k) >= 4 and k not in {"unknown", "notlisted"}]


_gazetteer_cache: dict = {"stamp": None, "places": {}}


def _unique(pairs) -> dict[str, str]:
    """key -> value, only for keys that always have the same value."""
    seen: dict[str, set] = {}
    for key, value in pairs:
        if key and value:
            seen.setdefault(key, set()).add(value)
    return {key: next(iter(values)) for key, values in seen.items() if len(values) == 1}


def _country_lookups() -> dict:
    """Station name -> broadcaster country and site name -> transmitter country, learned from every
    Shortwave.live row (the one source that states both)."""
    _gazetteer()
    return _gazetteer_cache


def _gazetteer() -> dict[str, tuple[float, float]]:
    """Site name -> coordinates, from rows that list them. Names used for places far apart are left out."""
    with connect() as db:
        stamp = db.execute("SELECT COUNT(*), MAX(updated_at) FROM schedules").fetchone()
        stamp = tuple(stamp)
        if _gazetteer_cache["stamp"] == stamp:
            return _gazetteer_cache["places"]
        located = db.execute("SELECT site, lat, lon FROM schedules WHERE lat IS NOT NULL AND lon IS NOT NULL").fetchall()
        live = db.execute("SELECT station, site, country_code FROM schedules WHERE source='shortwave.live'").fetchall()
    seen: dict[str, list[tuple[float, float]]] = {}
    for site, lat, lon in located:
        for key in _site_keys(site):
            seen.setdefault(key, []).append((lat, lon))
    places = {}
    for key, points in seen.items():
        lat0, lon0 = points[0]
        if all(_km(lat0, lon0, lat, lon) <= 50 for lat, lon in points):
            places[key] = (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))
    broadcasters: dict[str, set] = {}
    for station, _, code in live:
        if iso_country(code):
            broadcasters.setdefault(station, set()).add(iso_country(code))
    _gazetteer_cache.update(
        stamp=stamp, places=places, by_name={},
        station_countries=_unique((_norm(name), next(iter(c))) for name, c in broadcasters.items() if len(c) == 1),
        live_names={name: next(iter(c)) for name, c in broadcasters.items() if len(c) == 1},
        site_countries=_unique((key, flag_country(site)) for _, site, _ in live for key in _site_keys(site)))
    return places


def _fill_coordinates(rows: list[dict]) -> list[dict]:
    """Give rows without coordinates those of the same named site elsewhere in the database."""
    places = None
    for row in rows:
        if row.get("lat") is not None and row.get("lon") is not None:
            continue
        places = places if places is not None else _gazetteer()
        hit = next((places[k] for k in _site_keys(row.get("site", "")) if k in places), None)
        if hit:
            row["lat"], row["lon"] = hit
            row["coords_estimated"] = True
    return rows


def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    from math import asin, cos, radians, sin, sqrt
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    h = sin((lat2-lat1)/2)**2 + cos(lat1)*cos(lat2)*sin((lon2-lon1)/2)**2
    return 6371 * 2 * asin(sqrt(min(1, h)))


def _norm_language(value: str) -> str:
    text = _norm(value)
    aliases = {
        "standardarabic": "arabic", "modernstandardarabic": "arabic",
        "iranianpersian": "persian", "farsi": "persian", "yuechinese": "cantonese", "yue": "cantonese",
    }
    return aliases.get(text, text)


def _sites_match(a: dict, b: dict) -> bool:
    if all(a.get(k) is not None and b.get(k) is not None for k in ("lat", "lon")):
        return _km(a["lat"], a["lon"], b["lat"], b["lon"]) <= 100
    sa, sb = _norm(a.get("site", "")), _norm(b.get("site", ""))
    if sa in {"unknown", "na", "notlisted"}: sa = ""
    if sb in {"unknown", "na", "notlisted"}: sb = ""
    if not sa or not sb:
        return True
    from difflib import SequenceMatcher
    # "Pucheng" and "Pucheng (Shaanxi)" are the same site even though their similarity ratio is low.
    short, long_ = sorted((sa, sb), key=len)
    if sa == sb or (len(short) >= 4 and short in long_) or SequenceMatcher(None, sa, sb).ratio() >= 0.78:
        return True
    # "Kashi-saibagh" and "Kashi (Kashgar) (Xinjiang)": the same town name leads both.
    wa, wb = _name_tokens(a.get("site", "")), _name_tokens(b.get("site", ""))
    return bool(wa and wb) and wa[0] == wb[0] and len(wa[0]) >= 4


def _name_tokens(value: str) -> list[str]:
    """Words and numbers separately, so "CNR1" and "CNR 1" compare alike."""
    return re.findall(r"[a-z]+|[0-9]+", str(value or "").lower())


def _names_match(a: str, b: str) -> bool:
    """Same name, or every word of the shorter name is a word, or an abbreviation of a word, of the longer one.
    "WWV" matches "WWV Colorado (m.ann.)" and "China Radio Int." matches "China Radio International",
    but "WWV" does not match "WWVH"."""
    if _norm(a) == _norm(b):
        return True
    ta, tb = sorted((_name_tokens(a), _name_tokens(b)), key=len)
    if not ta:
        return False
    rest = list(tb)
    for word in ta:
        hit = next((w for w in rest if w == word or (len(word) >= 3 and w.startswith(word))
                    or (len(w) >= 3 and word.startswith(w))), None)
        if hit is None:
            return False
        rest.remove(hit)
    return True


def _clock(value: str) -> str:
    digits = re.sub(r"\D", "", str(value or ""))[-4:].zfill(4)
    return "0000" if digits == "2400" else digits


def _minutes(value: str) -> int:
    c = _clock(value)
    return int(c[:2]) * 60 + int(c[2:])


def _segments(start: str, end: str) -> list[tuple[int, int]]:
    a, b = _minutes(start), _minutes(end)
    if a == b:
        return [(0, 1440)]
    return [(a, b)] if a < b else [(a, 1440), (0, b)]


def _windows_overlap(a: dict, b: dict) -> bool:
    return any(x0 < y1 and y0 < x1 for x0, x1 in _segments(a["start_utc"], a["end_utc"])
               for y0, y1 in _segments(b["start_utc"], b["end_utc"]))


def _day_set(days: str) -> frozenset | None:
    """Weekdays (Monday = 0) for merging, or None when the source leaves days unstated or irregular."""
    if not str(days or "").strip():
        return None
    kind, value = day_rule(days)
    if kind == "every":
        return frozenset(range(7))
    return frozenset(value) if kind == "weekdays" else None


def _languages_match(a: str, b: str) -> bool:
    la, lb = _norm_language(a), _norm_language(b)
    if not la or not lb or la in lb or lb in la:
        return True
    from difflib import SequenceMatcher
    return SequenceMatcher(None, la, lb).ratio() >= 0.8  # "Hausa" / "Haussa"


def _targets_match(a: str, b: str) -> bool:
    """"China" / "China (People's Republic)" and "South Africa" / "Southern Africa" agree; "Europe" / "Asia" do not."""
    ta, tb = _norm(a), _norm(b)
    if not ta or not tb or ta in tb or tb in ta:
        return True
    from difflib import SequenceMatcher
    return SequenceMatcher(None, ta, tb).ratio() >= 0.85


def _same_window(a: dict, b: dict) -> bool:
    return (_clock(a["start_utc"]), _clock(a["end_utc"])) == (_clock(b["start_utc"]), _clock(b["end_utc"]))


def _same_transmission(group: dict, row: dict, loose_site: bool = False) -> bool:
    """Rows describing one transmitter, one frequency and one broadcast.
    Identical time windows always qualify. Overlapping but different windows qualify only between
    different sources: one transmitter cannot carry two programmes on one frequency at once, so the
    sources disagree about times (often one is out of date). Within a source they are separate entries."""
    if not _same_window(group, row):
        if row["source"] in group["sources"] or not _windows_overlap(group, row):
            return False
    da, db_ = _day_set(group.get("days", "")), _day_set(row.get("days", ""))
    if da is not None and db_ is not None and da != db_:
        # Disjoint days are different broadcasts; overlapping but different days only merge across sources.
        if not da & db_ or row["source"] in group["sources"]:
            return False
    if not _targets_match(group.get("target", ""), row.get("target", "")):
        return False
    if not (_names_match(group["station"], row["station"]) and _languages_match(group["language"], row["language"])):
        return False
    if row.get("lat") is not None and group.get("lat") is not None:
        if _sites_match(group, row):
            return True
    # One side has no coordinates: compare names with every site name already merged into the group.
    elif any(_sites_match({"site": site}, {"site": row.get("site", "")}) for site in group["site_names"]):
        return True
    # Sources naming different sites for an otherwise identical broadcast (same window, another source).
    # Only used when no group matches the site as well, so multi-site networks listed by each source stay apart.
    return loose_site and row["source"] not in group["sources"] and _same_window(group, row)


_SIGNAL_TYPES = (
    ("jammer", r"jammer|jamming|firedrake"),
    ("cw", r"morse|beacon|\bcw\b"),
    ("data", r"hfdl|teletype|rtty|sitor|\bfax\b|navtex|stanag|\bale\b|\bdata\b|\bfsk\b"),
    ("drm", r"\bdrm\b|digital"),
    ("time", r"time signal"),
    ("ssb", r"air force|hfgcs|volmet|\busb\b|\blsb\b|side ?band|coast ?guard|\bnavy\b|military|mwara|ldoc|shanwick|gander"
            r"|messages|aeradio|marine|\bmeteo\b|\bham\b|amateur"),
)


def signal_type(row: dict) -> str:
    """Best guess at how a transmission sounds, from its name and language; no source states the mode.
    am: AM broadcast · time: time signal (AM) · ssb: voice utility, needs SSB · cw: Morse ·
    data: data, not listenable · drm: digital radio, needs a DRM receiver · jammer: deliberate noise."""
    text = f"{row.get('station', '')} | {row.get('language', '')} | {row.get('days', '')}".lower()
    return next((kind for kind, pattern in _SIGNAL_TYPES if re.search(pattern, text)), "am")


def _drop_superseded_cache_rows(rows: list[dict]) -> list[dict]:
    """Short-Wave.Info rows are a cache of searches made at different times. When a later search returned
    the same station, frequency, site and an overlapping slot, the earlier row is out of date."""
    info = [r for r in rows if r["source"] == "short-wave.info"]
    stale = set()
    for i, a in enumerate(info):
        for b in info[i + 1:]:
            if (abs(float(a["frequency_khz"]) - float(b["frequency_khz"])) < 0.05 and a.get("updated_at") != b.get("updated_at")
                    and _names_match(a["station"], b["station"]) and _windows_overlap(a, b) and _sites_match(a, b)
                    and not _same_window(a, b)):
                stale.add(id(a) if a.get("updated_at", "") < b.get("updated_at", "") else id(b))
    return [r for r in rows if id(r) not in stale]


def _broadcaster_by_name(station: str, look: dict) -> str:
    """The country Shortwave.live gives this station name elsewhere, also matching abbreviations word for
    word ("China Radio International" / "China Radio Int."). Empty unless every match agrees."""
    if station not in look["by_name"]:
        found = look["station_countries"].get(_norm(station))
        if not found:
            n = len(_name_tokens(station))
            codes = {code for name, code in look["live_names"].items()
                     if len(_name_tokens(name)) == n and _names_match(name, station)}
            found = next(iter(codes)) if len(codes) == 1 else ""
        look["by_name"][station] = found
    return look["by_name"][station]


def _set_countries(group: dict, look: dict) -> None:
    """broadcaster_country: whose station it is. transmitter_country: where the signal leaves from
    (often a relay abroad). *_inferred marks values taken from other listings, not from this one."""
    claims = group.get("site_claims") or []
    live = [c for c in claims if c["source"] == "shortwave.live"]
    broadcaster = next((iso_country(c["code"]) for c in live if iso_country(c["code"])), "")
    group["broadcaster_inferred"] = False
    if not broadcaster:
        broadcaster = (_broadcaster_by_name(group["station"], look)
                       or _broadcaster_by_name(group.get("station_source_label") or "", look))
        group["broadcaster_inferred"] = bool(broadcaster)
    # Only claims about the site that is shown may name the transmitter country.
    shown = {"site": group.get("site", ""), "lat": group.get("lat"), "lon": group.get("lon")}
    here = [c for c in claims if _sites_match(shown, c)]
    transmitter = flag_country(group.get("site", "")) or next((flag_country(c["site"]) for c in here if flag_country(c["site"])), "")
    if not transmitter:
        # Short-Wave.Info's country code is the transmitter site's country.
        transmitter = next((iso_country(c["code"]) for c in here if c["source"] == "short-wave.info" and iso_country(c["code"])), "")
    group["transmitter_inferred"] = False
    if not transmitter:
        known = look["site_countries"]
        transmitter = next((known[k] for k in _site_keys(group.get("site", "")) if k in known), "")
        group["transmitter_inferred"] = bool(transmitter)
    group["broadcaster_country"] = broadcaster
    group["transmitter_country"] = "" if transmitter == CLANDESTINE else transmitter


def _settle_site(group: dict) -> None:
    """When sources name different sites for one broadcast, show the site most of them agree on."""
    claims = group.get("site_claims") or []
    clusters: list[list[dict]] = []
    for c in claims:
        home = next((cl for cl in clusters if _sites_match(cl[0], c)), None)
        (home.append(c) if home else clusters.append([c]))
    if len(clusters) < 2:
        return
    clusters.sort(key=lambda cl: (len({c["source"] for c in cl}), any(c["lat"] is not None for c in cl)), reverse=True)
    best = clusters[0]
    located = next((c for c in best if c["lat"] is not None and not c["coords_estimated"]), None) \
        or next((c for c in best if c["lat"] is not None), None)
    named = next((c["site"] for c in best if c["source"] == "shortwave.live" and c["site"]), best[0]["site"])
    group["site"] = named
    if located:
        group.update(lat=located["lat"], lon=located["lon"], coords_estimated=located["coords_estimated"])
    group["other_sites"] = [f"{c[0]['source']}: {c[0]['site']}" for c in clusters[1:]]


def _covers(outer: dict, inner: dict, slack: int = 5) -> bool:
    """The inner time window lies inside the outer one, give or take a few minutes."""
    def span(r):
        start = _minutes(r["start_utc"])
        return start, (_minutes(r["end_utc"]) - start) % 1440 or 1440
    (a, long_), (b, short) = span(outer), span(inner)
    offset = (b - a + slack) % 1440 - slack
    return short < long_ and offset + short <= long_ + slack


def _same_programme(a: dict, b: dict) -> bool:
    """Same station, language, area and site, whatever the hours."""
    da, db_ = _day_set(a.get("days", "")), _day_set(b.get("days", ""))
    return (_names_match(a["station"], b["station"]) and _languages_match(a["language"], b["language"])
            and _targets_match(a.get("target", ""), b.get("target", "")) and _sites_match(a, b)
            and (da is None or db_ is None or bool(da & db_)))


def _split_spanning(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    """Separate listings that cover two or more consecutive slots which another source lists one by one
    (00:00-01:57 against 00:00-01:00 and 01:00-02:00). They corroborate those slots instead of
    forming a listing of their own that overlaps them."""
    by_freq: dict[float, list[dict]] = {}
    for row in rows:
        by_freq.setdefault(round(float(row["frequency_khz"]), 1), []).append(row)
    spanning = []
    for same in by_freq.values():
        for row in same:
            windows: dict[str, set] = {}
            for other in same:
                if other["source"] != row["source"] and _covers(row, other) and _same_programme(row, other):
                    windows.setdefault(other["source"], set()).add((_clock(other["start_utc"]), _clock(other["end_utc"])))
            if any(len(found) >= 2 for found in windows.values()):
                spanning.append(row)
    skip = {id(r) for r in spanning}
    return [r for r in rows if id(r) not in skip], spanning


def combine_records(rows: list[dict], at: dt.datetime | None = None) -> list[dict]:
    """Merge matching cross-site schedule rows without conflating transmitter sites.
    on_air is recomputed for `at` from the merged time window."""
    priority = {"short-wave.info": 0, "shortwave.am": 1, "shortwave.live": 2}
    labels = {"short-wave.info": "Short-Wave.Info", "shortwave.am": "Shortwave.am", "shortwave.live": "Shortwave.live"}
    # Verified display names first, so "AIR Akashvani Ext.Sce" and "All India Radio" can merge.
    with connect() as db:
        aliases = {row["raw_name_key"]: dict(row) for row in db.execute(
            "SELECT raw_name_key,raw_name,display_name,evidence_url FROM station_name_aliases WHERE verified=1")}
    for row in rows:
        alias = aliases.get(_norm(row.get("station", "")))
        if alias:
            row.update(station_source_label=row["station"], station=alias["display_name"],
                       station_name_source_url=alias["evidence_url"], station_name_verified=True)
    rows, spanning = _split_spanning(_drop_superseded_cache_rows(rows))
    # Rows with coordinates first, so a group gets its location before rows that lack one are compared with it.
    rows.sort(key=lambda row: (row.get("lat") is None, priority.get(row["source"], 9)))
    groups: list[dict] = []
    by_freq: dict[float, list[dict]] = {}
    for row in rows:
        candidates = by_freq.setdefault(round(float(row["frequency_khz"]), 1), [])
        match = (next((group for group in candidates if _same_transmission(group, row)), None)
                 or next((group for group in candidates if _same_transmission(group, row, loose_site=True)), None))
        claim = {"site": row.get("site", ""), "lat": row.get("lat"), "lon": row.get("lon"),
                 "coords_estimated": bool(row.get("coords_estimated")), "source": row["source"],
                 "code": row.get("country_code", "")}
        if match is None:
            match = dict(row)
            match["sources"] = [row["source"]]
            match["source_names"] = [labels.get(row["source"], row["source"])]
            match["last_seen"] = row.get("updated_at", "")
            match["site_names"] = [row.get("site", "")]
            match["site_claims"] = [claim]
            candidates.append(match)
            groups.append(match)
            continue
        if not _same_window(match, row):
            # Sources disagree on times: show the most recently fetched one and keep the other as a note.
            label = labels.get(row["source"], row["source"])
            if row.get("updated_at", "") > match.get("window_seen", match["last_seen"]):
                older = f"{match['source_names'][0]}: {match['start_utc']}–{match['end_utc']}"
                match.update(start_utc=row["start_utc"], end_utc=row["end_utc"], window_seen=row.get("updated_at", ""))
                match.setdefault("other_windows", []).append(older)
            else:
                match.setdefault("other_windows", []).append(f"{label}: {row['start_utc']}–{row['end_utc']}")
        match["sources"].append(row["source"])
        match["source_names"].append(labels.get(row["source"], row["source"]))
        match["last_seen"] = max(match["last_seen"], row.get("updated_at", ""))
        match["site_names"].append(row.get("site", ""))
        match["site_claims"].append(claim)
        # Keep the most descriptive name, e.g. "WWV Colorado (m.ann.)" over "WWV".
        if len(_name_tokens(row["station"])) > len(_name_tokens(match["station"])):
            match["station"] = row["station"]
        if match.get("lat") is None and row.get("lat") is not None:
            match.update(lat=row["lat"], lon=row["lon"], coords_estimated=bool(row.get("coords_estimated")))
        elif match.get("coords_estimated") and row.get("lat") is not None and not row.get("coords_estimated"):
            match.update(lat=row["lat"], lon=row["lon"], coords_estimated=False)
        for key in ("site", "language", "target", "days", "power_kw", "azimuth", "country_code", "source_url"):
            if match.get(key) in (None, "", "?") and row.get(key) not in (None, "", "?"):
                match[key] = row[key]
        if row["source"] == "shortwave.live":
            for key in ("site", "language", "target", "days", "country_code"):
                if row.get(key) not in (None, "", "?"):
                    match[key] = row[key]
    for row in spanning:
        label = labels.get(row["source"], row["source"])
        for group in by_freq.get(round(float(row["frequency_khz"]), 1), []):
            if not (_covers(row, group) and _same_programme(row, group)):
                continue
            if row["source"] not in group["sources"]:
                group["sources"].append(row["source"])
                group["source_names"].append(label)
            group["last_seen"] = max(group["last_seen"], row.get("updated_at", ""))
            group.setdefault("other_windows", []).append(f"{label}: {row['start_utc']}–{row['end_utc']}")
            group["site_claims"].append({"site": row.get("site", ""), "lat": row.get("lat"), "lon": row.get("lon"),
                                         "coords_estimated": bool(row.get("coords_estimated")), "source": row["source"],
                                         "code": row.get("country_code", "")})
            for key in ("power_kw", "azimuth", "lat", "lon"):
                if group.get(key) in (None, "", "?") and row.get(key) not in (None, "", "?"):
                    group[key] = row[key]
    look = _country_lookups()  # once per call: checking whether it is current scans the table
    for group in groups:
        _settle_site(group)
        _set_countries(group, look)
        group["on_air"] = schedule_on_air(group["start_utc"], group["end_utc"], group.get("days", ""), at)
        group["source"] =" + ".join(dict.fromkeys(group.pop("source_names")))
        group["source_count"] = len(set(group["sources"]))
        group["signal_type"] = signal_type(group)
        group["irregular"] = day_rule(group.get("days", ""))[0] == "irregular"
        group["coords_estimated"] = bool(group.get("coords_estimated"))
        for key in ("raw_json", "site_names", "window_seen", "site_claims"):
            group.pop(key, None)
    return groups


def query_on_air(at: dt.datetime | None = None, min_khz: float = 2300, max_khz: float = 26200) -> list[dict]:
    """Merged schedule rows with transmitter coordinates that are on air at `at` (UTC, default now)."""
    init_db()
    at = at or utc_now()
    with connect() as db:
        rows = [dict(r) for r in db.execute(
            "SELECT * FROM schedules WHERE frequency_khz BETWEEN ? AND ?", (min_khz, max_khz))]
    # Merge first: sources can disagree on times, and the merged window decides.
    groups = combine_records(_fill_coordinates(rows), at)
    return [g for g in groups if g["on_air"] and g.get("lat") is not None and g.get("lon") is not None]


def status() -> dict:
    init_db()
    with connect() as db:
        states = {row["source"]: dict(row) for row in db.execute("SELECT * FROM source_state")}
        total = db.execute("SELECT COUNT(*) FROM schedules").fetchone()[0]
        feeds = {row["source"]: row["n"] for row in db.execute("SELECT source,COUNT(*) AS n FROM schedules GROUP BY source")}
    for name in (*FULL_FEEDS, "short-wave.info"):
        states.setdefault(name, {"source": name, "status": "waiting", "updated_at": "", "row_count": feeds.get(name, 0), "message": ""})
        states[name]["row_count"] = feeds.get(name, 0)
    return {"total": total, "sources": states}


def full_sources_are_fresh(hours: int = 12) -> bool:
    st = status()["sources"]
    for source in FULL_FEEDS:
        entry = st[source]
        if entry["status"] != "ok" or not entry["updated_at"]:
            return False
        try:
            if utc_now() - dt.datetime.fromisoformat(entry["updated_at"]) >= dt.timedelta(hours=hours):
                return False
        except ValueError:
            return False
    return True


