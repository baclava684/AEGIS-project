"""Valeurs de référence quantstats pour le test différentiel des métriques de Méridien (outil de développement).

Hors runtime : nécessite Python, pandas, numpy et quantstats (Apache-2.0) dans un environnement séparé, par ex.
    python3 -m venv /tmp/qs && /tmp/qs/bin/pip install quantstats
    /tmp/qs/bin/python scripts/reference/quantstats_reference.py > tests/fixtures/quantstats-reference.json
Les séries sont déterministes (graine fixe) ; rien n'est téléchargé.
"""
import json
import numpy as np
import pandas as pd
import quantstats as qs
import quantstats.stats as st


def series(seed, n, drift, vol):
    rng = np.random.default_rng(seed)
    r = rng.normal(drift, vol, n)
    r[::37] *= -3.0  # quelques chocs pour des drawdowns non triviaux
    return np.round(r, 10)


cases = []
for name, seed, n, drift, vol in [("chocs_frequents", 7, 640, 0.0006, 0.012), ("baisse", 11, 400, -0.0004, 0.018), ("courte_200j", 3, 200, 0.0002, 0.01)]:
    r = series(seed, n, drift, vol)
    dates = pd.bdate_range("2021-01-04", periods=n + 1)
    equity = 100.0 * np.concatenate([[1.0], np.cumprod(1 + r)])
    ret = pd.Series(r, index=dates[1:])
    calendar_days = (dates[-1] - dates[0]).days
    cases.append({
        "name": name,
        "dates": [d.strftime("%Y-%m-%d") for d in dates],
        "equity": [float(x) for x in equity],
        "reference": {
            "sharpe_rf0": float(st.sharpe(ret, rf=0.0)),
            "sharpe_rf2pct": float(st.sharpe(ret, rf=0.02, periods=252)),
            "sortino_rf0": float(st.sortino(ret, rf=0.0)),
            "volatility_annualized": float(st.volatility(ret)),
            "max_drawdown": float(st.max_drawdown(ret)),
            "cagr_trading_periods": float(st.cagr(ret)),
            "cagr_calendar_365_25": float((equity[-1] / equity[0]) ** (365.25 / calendar_days) - 1) if calendar_days >= 365 else None,
            "historical_var_5pct_numpy_linear": float(np.quantile(r, 0.05)),
            "downside_deviation_daily": float(np.sqrt((r[r < 0] ** 2).sum() / len(r))),
            "win_rate_nonzero": float(st.win_rate(ret)),
            "best": float(st.best(ret)),
            "worst": float(st.worst(ret)),
        },
    })

print(json.dumps({
    "generator": "scripts/reference/quantstats_reference.py",
    "quantstats": qs.__version__, "pandas": pd.__version__, "numpy": np.__version__,
    "cases": cases,
}, indent=1))
