# Data sources

Nothing was rebuilt. The collection, its registry and its quotas already existed, and stay documented in one place each:

| Question | Read |
|---|---|
| Which sources, what they give, conditions and limits of the free access | [Provider matrix](../DATA_PROVIDER_MATRIX.md) |
| Keys, encryption, turning a source on or off, tests | [Provider registry](../PROVIDER-REGISTRY.md) |
| What may be collected and shown | [Source policy](../SOURCE-PROVENANCE-POLICY.md), [ADR-005](../adr/005-source-selection-and-compliance.md) |
| Quotas shared between processes | [Scheduler and quotas](../SCHEDULER-FENCING-AND-QUOTA.md) |
| Add a source | `AGENTS.md`, section 2 |

| Asked source | State in AEGIS |
|---|---|
| SEC EDGAR, AMF Info-financière, FRED, World Bank, ECB, Eurostat, OECD | Connected, without a key (the SEC needs a contact address) |
| Alpha Vantage, Finnhub, Financial Modeling Prep | Connected, with your free key |
| Stooq | Connected, but now answers with an anti-bot page, which AEGIS does not bypass |
| Nasdaq Data Link | Not connected: a price source with attested closes comes first |

The local AI changes no quota: it only reads what is already in the database.
