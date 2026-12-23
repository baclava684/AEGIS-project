"""Reference p-values of the SPA test, for the differential test of AEGIS (development tool).

Outside the runtime: needs Python, numpy and arch (NCSA licence) in a separate environment, for example
    python3 -m venv /tmp/arch && /tmp/arch/bin/pip install arch==9.0.0
    /tmp/arch/bin/python scripts/reference/arch_spa_reference.py > tests/fixtures/arch-spa-reference.json
The returns are rebuilt from a seed by the same generator as in tests/162: only the p-values are stored.
"""
import json
import numpy as np
import arch
from arch.bootstrap import SPA


def mulberry32(seed):
    state = seed

    def imul(a, b):
        return (a * b) & 0xFFFFFFFF

    def random():
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        v = imul(state ^ (state >> 15), 1 | state)
        v = ((v + imul(v ^ (v >> 7), 61 | v)) & 0xFFFFFFFF) ^ v
        return (v ^ (v >> 14)) / 4294967296
    return random


def returns(case):
    """Sum of 12 uniform draws minus 6: nearly normal, and identical bit for bit in JavaScript."""
    draw = mulberry32(case["seed"])
    return np.array([[(sum(draw() for _ in range(12)) - 6) * c["volatility"] + c["mean"] for c in case["candidates"]] for _ in range(case["observations"])])


good = {"mean": 0.0025, "volatility": 0.01}
flat = {"mean": 0.0, "volatility": 0.01}
bad = {"mean": -0.006, "volatility": 0.03}
cases = [
    {"name": "no signal", "seed": 11, "observations": 250, "candidates": [flat] * 5},
    {"name": "one good candidate", "seed": 12, "observations": 250, "candidates": [good] + [flat] * 4},
    {"name": "one good candidate among bad and volatile ones", "seed": 12, "observations": 250, "candidates": [good, flat, flat] + [bad] * 12},
    {"name": "only bad candidates", "seed": 13, "observations": 250, "candidates": [bad] * 4},
]
for case in cases:
    x = returns(case)
    p = []
    for seed in range(5):
        test = SPA(np.zeros(len(x)), -x, block_size=5, reps=5000, bootstrap="circular", seed=seed)
        test.compute()
        p.append(test.pvalues["consistent"])
    case["p_value"] = round(float(np.mean(p)), 4)

print(json.dumps({"generator": "scripts/reference/arch_spa_reference.py", "arch": arch.__version__, "block_length": 5, "cases": cases}, indent=1))
