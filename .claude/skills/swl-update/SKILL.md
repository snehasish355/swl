---
name: swl-update
description: Workflow for changing, testing, shipping and checking the SWL Band Finder app. Use for any feature, bug fix, wrong or duplicate station listing, reception-estimate question, UI change, commit/push, or "not showing on Render" report in this repository.
---

# Updating SWL Band Finder

Read `CLAUDE.md` first: it holds the rules the code must keep.

## 1. Understand before editing

For a data complaint ("duplicates", "wrong station", "wrong country"), look at the raw rows before blaming
the page. Run from the repo root (plain `python`; `-I` cannot import the project):

```bash
python -c "
import schedule_db as s
with s.connect() as db:
    for r in db.execute('select source,station,site,language,target,start_utc,end_utc,days,country_code,lat from schedules where frequency_khz between 15124.9 and 15125.1 order by start_utc'):
        print(dict(r))
print('--- merged ---')
for g in s.query_schedule({'freq': '15125'}):
    print(g['start_utc'], g['end_utc'], g['station'], '| by', g['broadcaster_country'], 'from', g['transmitter_country'], g['source_count'], g.get('other_windows'))
"
```

Decide which it is, and tell the user:
- **True duplicate** (one broadcast, sources spell it differently): fix the matching rules.
- **Different broadcasts** (other hours, language or site): correct data; improve the display if confusing.
- **Source disagreement or error**: show the disagreement; do not guess which is right.

## 2. Make the change

- Put logic in pure functions (`util.js`, `stationmodel.js`, `model.js`, `schedule_db.py`) so it can be tested.
- Add a test that fails without the change.
- Files have mixed line endings (CRLF and LF; `index.html` is mixed inside the repo). Before committing, run
  `git diff --stat`: if far more lines changed than you edited, restore the original endings.

## 3. Test

```bash
python -m unittest discover -s tests
node --test tests/model.test.mjs      # see CLAUDE.md if Node is missing
```

**All bands.** A change to merging, time rules or countries must be checked on the real database, not only on
the frequency that was reported:

```bash
python -c "
import schedule_db as s, collections, time
for b in '120m 90m 75m 60m 49m 41m 31m 25m 22m 19m 16m 15m 13m 11m'.split():
    t = time.time(); g = s.query_schedule({'band': b})
    c = collections.Counter((round(x['frequency_khz'], 1), x['station'], x['language'], x['site'], x['start_utc'], x['end_utc'], x['days']) for x in g)
    print(f\"{b:5} {len(g):5} listings  exact repeats {sum(n - 1 for n in c.values()):3}  no broadcaster {sum(not x['broadcaster_country'] for x in g):4}  {time.time() - t:.1f}s\")
"
```

Compare with the figures before your change. A band should take about a second or less.

**Reception model changes.** Check several listener locations (for example Kolkata, New York, Honolulu) at
local noon and midnight. Long-distance low bands should open at night, high bands by day.

**Page changes.** Unit tests do not cover the page. Restart the app (Python changes need a restart; static
files are served fresh) and check in a browser, or drive headless Edge/Chrome:
- Search several bands and one frequency; no console errors.
- Rows and Grid view, a phone-width window, no overflow.
- Each filter, sort both ways, paging, "Select all" on the map.
- Change the time: ON AIR badges and reception tags follow it.

Server control: start with `Start-SWL-Band-Finder.bat`, or `SWL_NO_BROWSER=1 python server.py`; stop with
`curl -X POST http://127.0.0.1:9080/api/shutdown`.

Say plainly what was and was not tested.

## 4. Commit and push

Only when the user asks.

1. `git status` and `git diff --stat`. Never add `.env`, `schedule.sqlite3` or `.claude/settings.local.json`.
2. Pushing to `main` is what Render deploys. Confirm with the user unless they asked for it.
3. If Git has no identity configured, don't change global config. Reuse the author of recent commits
   (`git log -1 --format='%an <%ae>'`) with `git -c user.name=... -c user.email=... commit`. GitHub rejects
   a private email address; the account's `noreply` address works.
4. Update `README.md` and `CLAUDE.md` when behaviour or rules change.

## 5. "I deployed but can't see the change"

1. `git ls-remote origin refs/heads/main`: is the commit on GitHub `main`, or only on a branch?
2. Render dashboard header: which commit is Live? Auto-deploy may be off: use **Manual Deploy → Deploy a
   specific commit**.
3. Check the live page without changing anything: fetch it and look for a new element or file.
4. `curl -X POST -H "Origin: https://HOST" https://HOST/api/no-such-endpoint`: `404` means the host is
   allowed, `403` means `SWL_ALLOWED_HOSTS` is wrong (the update button will fail). Set it together with
   `SWL_DISABLE_SHUTDOWN=1`.
5. Hard refresh (Ctrl+F5). On the free plan the database is rebuilt after a deploy and may be empty at first.
