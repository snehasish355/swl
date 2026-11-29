# SWL Band Finder

Personal **shortwave-only** listening dashboard: band recommendations, schedule search, and an estimate of
which station a listener will actually hear at their location and time. FM/MW support was removed on purpose;
do not bring it back unless asked.

To change anything here, follow the `swl-update` skill (`.claude/skills/swl-update/SKILL.md`).

## Stack and layout

Python standard library only (no pip packages), vanilla ES modules (no build step, no framework), SQLite,
Leaflet from a CDN.

| Path | Purpose |
|---|---|
| `server.py` | HTTP server, JSON API, Short-Wave.Info fetch, weather, space weather |
| `schedule_db.py` | SQLite cache, source fetchers, day/time rules, merging, countries |
| `index.html`, `static/app.css` | Page and styles |
| `static/js/model.js` | Ionosphere, noise, antenna and path model (pure, no DOM) |
| `static/js/stationmodel.js` | Per-station estimate, co-channel verdict, signal type, confidence (pure) |
| `static/js/util.js` | Helpers plus sorting, slot joining, country grouping, paging (pure functions) |
| `static/js/cards.js` | HTML for country cards and time slots |
| `static/js/main.js` | Page wiring: search, filters, map, paging, verdict updates |
| `tests/` | `test_backend.py` (unittest), `model.test.mjs` (node:test) |

## Commands

Run from the repo root.

```bash
python server.py                       # http://127.0.0.1:9080/  (Windows: Start-SWL-Band-Finder.bat)
python -m unittest discover -s tests   # backend tests
node --test tests/model.test.mjs       # JavaScript tests
```

If Node is not installed on Windows, VS Code's bundled runtime works (Git Bash):

```bash
ELECTRON_RUN_AS_NODE=1 "$LOCALAPPDATA/Programs/Microsoft VS Code/Code.exe" --test tests/model.test.mjs
```

Environment: `SWL_HOST`, `SWL_PORT`, `SWL_NO_BROWSER`, `SWL_DB_PATH`, `SWL_ALLOWED_HOSTS`,
`SWL_DISABLE_SHUTDOWN`, `OPENWEATHER_API_KEY` (in `.env`, never committed).

## Data sources: what each field really means

| Source | Fetch | Country code means | Coordinates | Notes |
|---|---|---|---|---|
| Shortwave.am | full dump, 12 h | none | yes | blank `days`; stored on-air flag is stale |
| Shortwave.live | full dump, 12 h | **broadcaster** | no | site starts with a flag emoji = **transmitter** country |
| Short-Wave.Info | per search, throttled | **transmitter** (ITU code) | yes | returns only hours near the search time |

## Rules that must stay true

**Data**
- Never trust the stored `on_air` column. `schedule_on_air()` computes it for the requested time.
- All day formats go through `day_rule()`. Irregular entries are never assumed on air.
- Don't delete cached Short-Wave.Info rows just because one search did not return them: a search covers only
  part of the day. They expire after 30 days, or are superseded by a newer overlapping slot.
- Merging (`combine_records`): same frequency, compatible name/language/target/site and time. Different
  windows merge only across sources; entries from one source in different slots stay separate. One long
  listing covering another source's hourly slots corroborates them instead of becoming its own entry.
- Unknown stays unknown ("Country not listed", "power not listed"). Do not invent values. Anything taken from
  other listings is flagged (`*_inferred`, `coords_estimated`).
- Build lookup tables once per `combine_records` call (`_country_lookups`). Calling it per row made searches
  take 30+ seconds.

**Reception model**
- Band cards use the ionosphere at the listener. Individual stations use `pathLink()` along the real path.
- AM has no capture effect. Verdict thresholds are named constants in `stationmodel.js`
  (`DOMINANCE_DB`, `AUDIBLE_DB`, `MIN_PATH_OPEN`, `SAME_CHANNEL_KHZ`, `SAME_SITE_KM`).
- A transmitter is never its own rival; the same programme from another site is not interference.
- Results are estimates. UI text must not promise reception. Signal type is a guess from names.

**Page**
- Results: one `.countryCard` per frequency + broadcaster country; each broadcast is a `.stationCard` slot.
- The DOM order of `.stationCard` must match the `lastStations` index (`showSector-N`, `drawMap`).
- A slot's `hidden` is filter state (the map follows it). Paging uses the `pagedOut` class on cards.
- A global `header {}` style exists: reset margin on any new `<header>`.
- The selected date and time on the left drive search, ON AIR badges and reception tags together.
- Saved settings in `localStorage` override new HTML defaults. Changing a default needs a one-time migration
  in `storage.js`; new remembered controls go in `SETTING_IDS`.
- Escape all schedule text with `esc()`; links go through `safeUrl()`.

**Server and deploy**
- Static files are allow-listed: only `.css`/`.js` in `static/` and `static/js/`.
- The `Dockerfile` copies only `*.py`, `*.html` and `static/`. A new file type or folder needs a change there.
- Render deploys from `main`. On a public host set `SWL_ALLOWED_HOSTS` to the real hostname **and**
  `SWL_DISABLE_SHUTDOWN=1` together. The hostname in `render.yaml` may not match the live service.
- This repository is public. Never commit `.env`, `schedule.sqlite3`, `.claude/settings.local.json` or
  personal details.

## Known limits

Some listings have no broadcaster country; flares and sporadic-E are not modelled; ground wave assumes land;
parts of `README.md` ("What it does") still describe the older single-card layout and location-only model.
