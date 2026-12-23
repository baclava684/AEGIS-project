"""Closed weekdays and shortened sessions of the followed exchanges, for the differential test of the AEGIS calendar (development tool).

Outside the runtime: needs Python and exchange_calendars (Apache-2.0) in a separate environment, for example
    python3 -m venv /tmp/xc && /tmp/xc/bin/pip install exchange_calendars==4.13.4
    /tmp/xc/bin/python scripts/reference/exchange_calendars_reference.py > tests/fixtures/exchange-calendars-reference.json
The calendars are computed locally; nothing is downloaded. Only dates and closing times are kept, no code is copied.
"""
import json
import exchange_calendars as xc
import pandas as pd

FIRST, LAST = 2005, 2027
MARKETS = {"PA": "XPAR", "AS": "XAMS", "DE": "XETR", "MI": "XMIL", "L": "XLON", "US": "XNYS"}

markets = {}
for suffix, code in MARKETS.items():
    calendar = xc.get_calendar(code, start=f"{FIRST}-01-01", end=f"{LAST}-12-31")
    sessions = set(calendar.sessions.strftime("%Y-%m-%d"))
    weekdays = pd.bdate_range(f"{FIRST}-01-01", f"{LAST}-12-31").strftime("%Y-%m-%d")
    markets[suffix] = {
        "calendar": code,
        "closed_weekdays": [d for d in weekdays if d not in sessions],
        "early_closes": {
            d.strftime("%Y-%m-%d"): calendar.session_close(d).tz_convert(calendar.tz).strftime("%H:%M")
            for d in calendar.early_closes
        },
    }

print(json.dumps({
    "generator": "scripts/reference/exchange_calendars_reference.py",
    "exchange_calendars": xc.__version__, "first_year": FIRST, "last_year": LAST,
    "markets": markets,
}, indent=1))
