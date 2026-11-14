# SWL Band Finder

A personal shortwave listening dashboard with band recommendations, an antenna setup calculator, formatted schedule cards, and a map of transmitters and approximate beam directions.

## Run on Windows

1. Install Python 3 if it is not already installed.
2. Double-click `Start-SWL-Band-Finder.bat`. It stops an existing SWL helper on ports 8765 or 9080 before starting the new one.
3. Leave the console window open while using the page. Press `Ctrl+C` in that window to stop the local helper.

The helper serves the page at `http://127.0.0.1:9080/` and opens it in your browser. It uses only Python's standard library. No Python packages need to be installed. On first launch it creates `schedule.sqlite3` beside the app and refreshes the full Shortwave.am and Shortwave.live schedules. The database stays on your computer; it is not included in GitHub.

## What it does

- Estimates useful shortwave bands with a simplified physical model instead of a rule-of-thumb table: foF2 from solar flux, time of day, season, geomagnetic latitude (including the equatorial anomaly) and K-index; a path MUF for the chosen path length (500 to 10,000 km, multi-hop); the probability the band is below the MUF; D-layer absorption; frequency-dependent atmospheric, man-made and galactic noise; and a link budget for a typical 100-250 kW broadcaster. Scores are the open-band probability times a signal-to-noise score. The ionosphere is evaluated at your location as a proxy for the path, there is no live space-weather feed, flare, or sporadic-E modelling, and the figures are indicative, not a prediction for any particular transmitter. The entered local time uses the UTC offset you set (blank uses this computer's zone), and the equation of time is applied.
- Shows current local weather from OpenWeather when an API key is configured. Thunderstorms add a modest low-band reception/noise penalty; weather is not treated as an ionospheric propagation or signal-strength forecast.
- Shows wire length in wavelengths by band and rule-of-thumb quarter-/half-wave lengths. Antenna loss is estimated from electrical length plus a coarse feed/matching term, and it only changes the score when external noise approaches receiver noise (mostly higher bands at quiet sites). It is not an impedance or signal-strength calculation: layout, height, counterpoise/ground, receiver, and local noise matter. A 9:1 UnUn does not make every wire a perfect 50-ohm match.
- Lets you choose a supported active-loop profile. Loop recommendations use the published or entered frequency range as a coverage check; they do not claim gain, SNR, or guaranteed reception. Broadband loop performance depends on preamp noise, orientation, receiver overload, and local interference.
- Searches your local SQLite schedule database by broadcast band, frequency, station, language, or transmitter site. Matching Short-Wave.Info results are cached locally when available.
- Converts schedule records into readable station cards with frequency, station, language, UTC hours and days, target area, transmitter power, site, country, coordinates, azimuth, distance, and source attribution.
- Shows a flag and transmitter/relay country when the schedule source identifies it. This is the transmitting site’s country and may differ from the broadcaster’s home country.
- Displays legacy transmitter-country codes as ISO 3166-1 alpha-2 codes with full country names and flags. Verified station-name aliases are stored locally with their original schedule label and evidence link; unverified station names stay as published rather than being guessed.
- Calculates the initial bearing from each transmitter to the listener and compares it with the listed transmit azimuth.
- Filters schedule cards by transmitter country, on-air status, and whether the listed beam azimuth is within the assumed width toward your location. The shortlist is a useful starting point, not a reception guarantee.
- Shows a selectable, adjustable-width directional sector and great-circle path for each transmitter with coordinates; the sector appears only when the source provides a directional azimuth.
- Refreshes the two complete schedule feeds automatically when the cache is missing or older than 12 hours. Use **Update schedule data** to refresh them manually.

## Map and beam interpretation

The light sector on the map is a visualization based on a user-adjustable assumed beam angle and display reach. Short-Wave.Info publishes transmitter coordinates, power, and antenna azimuth for many schedule rows, but generally does not publish the specific antenna pattern or beamwidth. The sector is therefore an aiming aid, not a predicted radio-coverage boundary. Off-axis transmissions can still be received through side lobes, broad antenna patterns, and changing ionospheric paths. Actual reception also depends on frequency, schedule, path geometry, time, noise, receiver, and antenna.

The map uses OpenStreetMap tiles and requires an internet connection. Map tiles are attributed to OpenStreetMap contributors. Shortwave.am and Shortwave.live provide full schedule feeds to the local SQLite cache. Short-Wave.Info has no public full-database export in the inspected interface, so its results are fetched per search, cached locally, and subject to its rate limits. Receiver coordinates are used locally for bearing and distance calculations; they are not sent to any schedule source.

## AM, FM, and SW scope

Shortwave remains international and has the first tab to itself. The **FM / MW** tab (also reachable at `/#fm`) holds the MW/FM discovery panel, with its own location row that stays in sync with the Shortwave tab. It imports Indian listings from the All India Radio and FM-broadcasting pages, plus Bangladesh Betar MW/FM transmitter listings. Its area selector progresses from the receiver's city to nearby cities, state, country, and all sourced countries. Set a distance cap in kilometres (0 means unlimited); distances are calculated from receiver coordinates to station-city coordinates when available. Results are ordered by distance within each scope. Distance categories are geographic hints, not propagation forecasts. Each entry links to its station article when available and the source frequency list. Wikipedia pages can be stale, so rows are unverified discovery leads, not confirmed on-air schedules. The antenna selector offers MW ferrite/loop/long-wire choices and FM whip/dipole/Yagi choices. Each card shows a tip for the chosen antenna (element lengths for FM, behaviour for MW). For FM the choice also stretches the "local / regional / DX" distance bands by an assumed gain relative to a whip (dipole +2 dB, aimed Yagi +8 dB); it never changes which stations are listed, and MW bands are not scaled because MW reception is noise-limited. Stations in your own city show "in your city" rather than a distance, because distances use the city centre. Rows whose frequency is off the MW 9 kHz grid or outside the FM band carry a warning. Geography and mode availability are configured in `dx_modes.json` and exposed at `http://127.0.0.1:9080/api/config`.

The FM article itself marks its station section as needing an update, so that catalogue preserves source labels and treats its entries as unverified. For Kolkata's AIR FM rows, the app uses Prasar Bharati's existing-stations/transmitters list and Vividh Bharati centres listing as the authoritative override: FM Gold 100.1 MHz, Vividh Bharati 101.8 MHz, and FM Rainbow 107.0 MHz, each listed at 20 kW. Conflicting Wikipedia-derived AIR rows at 100.2 and 100.3 MHz are omitted from Kolkata's AIR FM results. The selected official source is shown on each of the three cards. Clicking **Refresh radio data** downloads the configured Wikipedia catalogues and reapplies this explicitly sourced Kolkata correction. The verified expansion of `AIR Akashvani Ext.Sce` in SW station cards is **All India Radio (Akashvani) External Services**, with the original schedule label retained for traceability. West Bengal MW is overridden the same way: the 31 May 2024 list shows exactly four MW transmitters there (594 kHz Chinsurah, 657 kHz Kolkata A, 711 kHz Siliguri, 1008 kHz Kolkata B), and the [VU2JOS Akashvani MW table](https://www.qsl.net/vu2jos/mw/freq.htm) agrees and marks Chinsurah 1134 kHz "Off Air. 594 kHz is used". Wikipedia-derived West Bengal MW rows at 1134, 1142, 1323 and 1440 kHz are therefore dropped on refresh. Chinsurah uses fallback coordinates because the Wikipedia lookup does not resolve it. Sources: [Prasar Bharati transmitter list (dated 31 May 2024)](https://prasarbharati.gov.in/wp-content/uploads/2025/03/19-LIST-OF-EXISTING-STATIONS-AND-TRANSMITTERS-310524.pdf), [Prasar Bharati Vividh Bharati centres](https://prasarbharati.gov.in/en/vividh-bharati/).

The references supplied for this design: [All India Radio](https://en.wikipedia.org/wiki/All_India_Radio) and [FM broadcasting in India](https://en.wikipedia.org/wiki/FM_broadcasting_in_India). For international SW, Broadcast.be describes broadcast engineering and propagation consultancy services, not a public station-frequency schedule feed.

## Best stations on air, favourites and log

- **Best stations on air** ranks the transmissions with known coordinates that are on air at the selected UTC time. Each station is scored with its own distance, frequency, power (100 kW assumed when unlisted) and beam bearing: on-axis curtain arrays get about 16 dBi, non-directional about 3 dBi, rolling off outside the assumed beam width. The result is an estimate of signal-to-noise and band opening, not a reception guarantee. The list re-ranks when the listening conditions change.
- **Favourites and reception log** store stations and your SIO/SINPO reports in this browser only (localStorage). The log exports to CSV; cells that start with `=`, `+`, `-` or `@` are neutralised so spreadsheets do not run them.
- Every titled card is collapsible (click its heading); open/closed state is remembered per card in this browser. The listening-conditions panel and the propagation snapshot stay fixed.
- Listening conditions (location, antenna, noise, path, time zone, beam width) are remembered between sessions. Date, time, SFI and K-index are not.
- SFI and K-index are filled from NOAA SWPC (`/api/spaceweather`, cached 30 minutes). They are global values, the same everywhere; your location changes how they are applied. Untick **Live from NOAA SWPC** to enter them by hand.

## Project layout

| Path | Purpose |
|---|---|
| `server.py` | Local HTTP helper: static files, JSON API, refresh jobs, Host/Origin checks on POST |
| `schedule_db.py` | SQLite schedule cache, source fetchers, on-air logic |
| `india_radio.py` | MW/FM catalogue import |
| `index.html`, `static/app.css` | Page and styles |
| `static/js/model.js` | Pure propagation, noise and antenna model (no DOM) |
| `static/js/stationmodel.js` | Pure per-station estimate and time-left helper |
| `static/js/data.js`, `geo.js`, `util.js`, `storage.js` | Band/antenna tables, great-circle maths, helpers, localStorage |
| `static/js/onair.js`, `logbook.js`, `tabs.js` | On-air dashboard, favourites and log, Shortwave / FM-MW tabs |
| `static/js/main.js` | Remaining page logic (weather, map, schedule search, MW/FM) |
| `tests/` | Backend (`unittest`) and model (`node:test`) tests |

## Tests

```
python -m unittest discover -s tests -v
node --test tests/model.test.mjs
```

The model tests include a check that every left-panel input changes the result, and that antenna loss helps only as far as receiver noise matters.

## Docker

```
docker build -t swl .
docker run -p 127.0.0.1:9080:9080 -e OPENWEATHER_API_KEY=your_key -v swl-data:/data swl
```

The container listens on all interfaces internally; publish it to localhost only, as above. `SWL_HOST`, `SWL_PORT`, `SWL_NO_BROWSER` and `SWL_DB_PATH` configure the server.

## Privacy and network behavior

The server binds only to `127.0.0.1` (this computer). The SQLite database stores public schedule rows locally and is ignored by Git. It has no login or app telemetry. The browser loads Leaflet from unpkg and OpenStreetMap tiles for map display.


## OpenWeather setup

Copy `.env.example` to `.env`, then set `OPENWEATHER_API_KEY` to your key. The `.env` file is ignored by Git; the browser calls the local Python helper, which keeps the key out of browser code and URLs. This integration uses OpenWeather One Call API 4.0, which requires the matching One Call subscription. Weather refreshes on startup, when receiver coordinates change, and every 15 minutes.

