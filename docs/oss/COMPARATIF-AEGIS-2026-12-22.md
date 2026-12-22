# Comparison of 8 open source projects — 2026-12-22

Method: licence read in each repository, activity taken from the GitHub API on 2026-12-22, code read at the stated commit.
None of these projects was run here: the Performance entry describes the architecture, it is not a measurement.

| Project | Licence | Last activity | Commit read | Decision |
|---|---|---|---|---|
| QuantConnect LEAN | Apache-2.0 | 2026-12-22 | `aac96bd` | Formulas ported, engine not integrated |
| NautilusTrader | LGPL-3.0 | 2026-12-22 | `012cfaf` | Ideas: states, rate limiter |
| Microsoft Qlib | MIT | 2026-12-09 | `8a16503` | Alpha158, linear model and TopkDropout ported |
| FinRL | MIT | 2026-12-15 | `f99a934` | Turbulence ported and tested, learning discarded |
| vectorbt | Apache-2.0 + Commons Clause | 2026-11-28 | `16eae93` | Ideas only |
| backtesting.py | AGPL-3.0 | 2026-08-05 | `ca2e261` | Ideas only |
| Riskfolio-Lib | BSD-3-Clause | 2026-11-04 | `344b899` | CDaR ported and tested |
| PyPortfolioOpt | MIT | 2026-07-07 | `a6638d2` | Ledoit-Wolf and minimum variance ported and tested |

## Profiles

### QuantConnect LEAN
- **Architecture**: C# event-driven engine, C# or Python algorithms, many brokerage connectors.
- **Requirements**: .NET, data in LEAN format, Docker image recommended. **Integration**: heavy.
- **Performance**: designed for multi-asset intraday, far beyond a daily need.
- **Security**: live connectors widen the attack surface. **Value**: its statistics, already ported
  into `src/engine/quant/portfolioStats.js`.

### NautilusTrader
- **Architecture**: Rust core in about thirty crates, Python interface. Explicit order state machine
  (`OrderStatus::transition`), separate risk engine with `Active`, `Halted`, `Reducing` states, reconciliation module.
- **Requirements**: recent Rust toolchain or binary Python package. **Integration**: heavy. The LGPL allows use as a
  library, not copying code into an MIT project.
- **Performance**: the best of the lot by design. **Security**: well-tooled project (`deny.toml`, `osv-scanner.toml`),
  but live adapters to be disabled.
- **Value**: confirms three AEGIS choices, written independently: closed transitions, risk before execution,
  a mode where only sales remain possible.

### Microsoft Qlib
- **Architecture**: Python research pipeline: data, factors, models, evaluation.
- **Requirements**: pandas, Cython, cvxpy, PyTorch depending on the models. **Integration**: heavy as a whole, simple piece by piece.
- **Performance**: good on large panels thanks to its binary format. **Security**: serialized models, never to be
  loaded from an unknown source. **Value**: 157 factors ported (`docs/ALPHA158.md`).

### FinRL
- **Architecture**: reinforcement learning environments on top of Gym, Stable-Baselines3 and Ray.
- **Requirements**: PyTorch, Ray, GPU useful. **Integration**: heavy. **Performance**: costly training.
- **Security**: large dependency tree. **Value**: low here, results unstable and hard to validate.

### vectorbt
- **Architecture**: numpy and numba vectorized simulation, optional Rust engine.
- **Requirements**: Python ≥ 3.11, pandas 3. **Integration**: medium. **Performance**: very good for parameter sweeps.
- **Security**: nothing particular. The **Commons Clause** forbids selling the software: it is not an open
  licence in the OSI sense. **Value**: sweeps already covered, with multiple-testing correction.

### backtesting.py
- **Architecture**: one `Strategy` class, a bar-by-bar engine, Bokeh charts. A single security at a time.
- **Requirements**: numpy, pandas, Bokeh. **Integration**: simple. **Performance**: sufficient on one security.
- **Security**: the **AGPL** would impose its licence on the service. **Value**: no portfolio, hence insufficient.

### Riskfolio-Lib
- **Architecture**: cvxpy convex optimization, more than twenty risk measures, HRP and HERC, C++ core.
- **Requirements**: Python ≥ 3.10, cvxpy ≥ 1.7, scipy, vectorbt. **Integration**: medium, through a separate Python process.
- **Performance**: depends on the solver; slow on conic programs. **Security**: compiled extensions.
- **Value**: CDaR is ported as a measure and as an allocation. The allocation fails validation.

### PyPortfolioOpt
- **Architecture**: 3,500 clear lines: shrunk covariance, efficient frontier, Black-Litterman, HRP, CLA.
- **Requirements**: Python ≥ 3.10, cvxpy, scipy. **Integration**: medium. **Performance**: good at this scale.
- **Security**: nothing particular. **Value**: exact Ledoit-Wolf estimator and minimum variance ported. Volatility falls, not the return per unit of risk.

## Conclusion

The ported methods were tested out of sample: none passes validation (ADR-022).

No dependency added. AEGIS processes daily bars on a few hundred securities in a single process.
A second environment (.NET, Rust or scientific Python) would cost more in operations and security than it would bring.
The first real gap is data (historical index composition, delisted securities), not the engine.
