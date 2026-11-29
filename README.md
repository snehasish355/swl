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

## Which station will I hear?

Schedule sources often list several stations on one frequency. The app sorts them out in two steps.

**1. Merge listings of the same broadcast.** Rows from Shortwave.am, Shortwave.live and Short-Wave.Info are merged when they share the frequency, transmitter site and time window, even when the sources spell things differently: "WWV" / "WWV Colorado (m.ann.)", "China Radio Int." / "China Radio International", "Hausa" / "Haussa", "Pucheng" / "Pucheng (Shaanxi)", "00:00–00:00 1234567" / "00:00–24:00 Everyday". Different sources whose time windows overlap but differ are also merged, because one transmitter cannot carry two programmes on one frequency at once; the card shows the most recently fetched window and notes the other. Entries from one source in different time slots stay separate (Voice of Korea, for example, uses one frequency for several hours in different languages). Rows without coordinates take them from the same named site elsewhere in the database, marked "from site name".

Listings that one source gives as a single long slot over several hourly slots from another source count as confirmation of those slots, not as an extra listing.

**Results are grouped** into one card per broadcaster country on each frequency, with each broadcast as a time slot inside and back-to-back hours joined. The broadcaster country (whose station it is) comes from Shortwave.live; the transmitter country (where the signal leaves from, often a relay) from the site's flag or Short-Wave.Info. When only other listings of the same station or site name state it, the card or slot says so; when no source does, it shows "Country not listed". A country code in the site search matches the transmitter country.

**2. Rank what is on air for your location.** For the selected date and time, every station within 1 kHz is estimated along its own great-circle path (hop midpoints for the ionosphere, the listener's noise, the transmitter's power and beam). AM has no capture effect, so:

| Tag | Meaning |
|---|---|
| Likely heard · channel clear | Audible and nothing else audible on the channel |
| Likely heard · over X | Audible and at least 10 dB ahead of every rival |
| Mixed with X | A rival is within 10 dB: expect both, fading in and out |
| Under X | A rival is 10 dB or more stronger and usually masks it |
| Not expected here | Path probably closed (above the MUF, or in the skip zone) or too weak |

Listings within 50 km of each other on the same frequency are treated as one transmitter and never as rivals. A listener within ground-wave range of a transmitter hears it regardless of the ionosphere. Unlisted power is assumed to be 100 kW for broadcasters and 10 kW for time, utility and data stations. Each frequency gets a header line summarising what is on air and who is likely heard.

Every card also shows a **signal type** guessed from the station name, language and day field (AM broadcast, time signal, voice SSB, Morse, data, DRM, jammer; no source states the mode) and a **listing confidence** (number of sources, single source, stale after 21 days unseen, or irregular). All three are filters. **My radio can play** hides what your receiver cannot turn into audio: AM only (AM broadcasts and time signals), AM + SSB/CW, AM + SSB + DRM, or everything except jammers for an SDR with data decoders.

Day fields are parsed in every form the sources use: digit lists with gaps (`1.....7`), weekday lists and ranges, "Broadcast only on 3 Nov", "First Saturday of the month". Irregular and "alternative frequency" entries are never assumed to be on air. Short-Wave.Info search results are cached and removed after 30 days without being seen again.

## Best stations on air, favourites and log

- **Best stations on air** ranks the transmissions with known coordinates that are on air at the selected UTC time. Each station is scored along its own path with its own distance, frequency, power (100 kW assumed for unlisted broadcasters, 10 kW for time and utility stations) and beam bearing: on-axis curtain arrays get about 16 dBi, non-directional about 3 dBi, rolling off outside the assumed beam width. The result is an estimate of signal-to-noise and band opening, not a reception guarantee. The list re-ranks when the listening conditions change.
- **Favourites and reception log** store stations and your SIO/SINPO reports in this browser only (localStorage). The log exports to CSV; cells that start with `=`, `+`, `-` or `@` are neutralised so spreadsheets do not run them.
- Every titled card is collapsible (click its heading); open/closed state is remembered per card in this browser. The listening-conditions panel and the propagation snapshot stay fixed.
- Listening conditions (location, antenna, noise, path, time zone, beam width) are remembered between sessions. Date, time, SFI and K-index are not.
- SFI and K-index are filled from NOAA SWPC (`/api/spaceweather`, cached 30 minutes). They are global values, the same everywhere; your location changes how they are applied. Untick **Live from NOAA SWPC** to enter them by hand.

## Project layout

| Path | Purpose |
|---|---|
| `server.py` | Local HTTP helper: static files, JSON API, refresh jobs, Host/Origin checks on POST |
| `schedule_db.py` | SQLite schedule cache, source fetchers, on-air logic |
| `index.html`, `static/app.css` | Page and styles |
| `static/js/model.js` | Pure propagation, noise and antenna model (no DOM) |
| `static/js/stationmodel.js` | Pure per-station estimate, co-channel verdict, signal-type and confidence labels |
| `static/js/data.js`, `geo.js`, `util.js`, `storage.js` | Band/antenna tables, great-circle maths, helpers, localStorage |
| `static/js/onair.js`, `logbook.js`, `collapse.js` | On-air dashboard, favourites and log, collapsible cards |
| `static/js/cards.js` | Country cards and time slots in search results |
| `static/js/main.js` | Remaining page logic (weather, map, schedule search, filters, paging) |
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

