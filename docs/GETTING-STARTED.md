# Getting started

Three ways to run AEGIS: the [demo](#demo) with fictitious data, [your own terminal](#use-real-data) with real data, or a [server](#run-your-own-instance). For a desktop icon and an installer, see the [desktop guide](DESKTOP.md).

You need [Node.js 22.16 or newer](https://nodejs.org/en/download). There is no `npm install` step: AEGIS has no runtime dependency.

## Demo

The [quick start](../README.md#quick-start) gives the commands. The demo runs on your machine only, makes no market-data request and needs no account. A banner reminds you on every page that the figures are fictitious.

| Setting | Why |
| --- | --- |
| `SEED_DEMO_DATA=true` | Fills an empty database with fictitious prices, notes, decisions and a simulated portfolio. |
| `ENABLE_LIVE_FETCH=false` | No request to a market-data source. |
| `DB_PATH=./data/demo.db` | Keeps the demo apart from your real database. |
| `OBSIDIAN_VAULT_PATH=./Demo-Vault` | Keeps the demo notes apart from your real vault. |

Four pages to start with:

- [Decision center](http://localhost:3000/decisions): one conclusion per company, with its reasons. AEGIS often concludes that it cannot conclude.
- [Portfolio](http://localhost:3000/portefeuille): eight months of simulated trading, with costs and dividends.
- [Simulated orders](http://localhost:3000/simulation): open **Details** on a rejected order to see which risk limit stopped it.
- [Models and validation](http://localhost:3000/modeles): the published study on real prices, ten strategies tested and ten rejected.

The demo is a snapshot dated 30 November 2026. AEGIS computed it with its own engines on a fictitious market, then froze it: decisions and
orders are not recomputed on fictitious prices. A demo database created before this version keeps its old content; delete it to get the new one.

**Reading needs no account. To change something**, open a session in **System > Administration** with the administrator key: the terminal shows it once, at the first start. Lost it? Run `npm run admin:key` with the same settings.

Stop with `Ctrl+C`. To remove the demo, delete `data/demo.db*` and `Demo-Vault/`.

No Git? [Download the ZIP](https://github.com/baclava684/AEGIS-project/archive/refs/heads/main.zip), extract it and run the last command of the quick start in that folder.

## Use real data

In the project folder:

1. Create your configuration. The example file listens on `127.0.0.1` only and enables live collection. On PowerShell, use `Copy-Item .env.example .env`.

   ```bash
   cp .env.example .env
   ```

2. Load the first real data set: 10 years of daily prices, dividends, ECB, Eurostat and OECD series, regulated publications, news and annual fundamentals for the companies in [`config/watchlist.json`](../config/watchlist.json). Allow 5 to 15 minutes, depending on your network and machine. Each step prints its status, and a source that does not answer is reported, not hidden.

   ```bash
   npm run bootstrap:real
   ```

3. Start the terminal and open <http://localhost:3000>.

   ```bash
   npm start
   ```

   The first start shows your administrator key once. Copy it: it opens a session in **System > Administration**. If it is lost, run `npm run admin:key`.

Next time, `npm start` is enough. If a page does not load, check <http://localhost:3000/health> and the terminal logs. Behind an outbound proxy, set `NODE_USE_ENV_PROXY=1`, and `NODE_EXTRA_CA_CERTS` if it re-signs TLS.

The interface is in English by default; French is available in **Settings**. Prefer a desktop application, with its own icon and installer? See the [desktop guide](DESKTOP.md).

## Run your own instance

The demo settings are not safe for a public deployment. Read the [runbook](../RUNBOOK.md) and [security operations](SECURITY-OPERATIONS.md) first, and start from a clean database and vault.

- Set `NODE_ENV=production`, `SITE_URL`, `COOKIE_SECURE=true`, and strong values for `SESSION_SECRET` and `DEFAULT_ADMIN_API_KEY`. Production refuses to start without them.
- Serve it over HTTPS, keep `REQUIRE_AUTH_FOR_WRITES=true`, and never commit `.env`.
- Run `npm run ops:check` before you start.

| Task | Command |
| --- | --- |
| Restart automatically during development | `npm run dev` |
| Run in the background, started with your session ([guide](local-ai-infrastructure/DEPLOYMENT.md)) | `npm run service -- install` |
| Create a verified SQLite backup: the command gives its name | `npm run db:backup` |
| Restore it, with the service stopped. The present database is kept beside it | `npm run db:restore -- <name>.sqlite --force` |
| Import market data you are allowed to use | `npm run import:market -- prices.json` |
| Connect an assistant through MCP ([guide](../MCP.md#connect-a-client)) | `node src/mcp/server.js`, started by the assistant |
| Reproduce a synthetic benchmark | `npm run benchmark:algorithm -- --json` |
| Rerun the validation study on your database | `npm run research:validate` |

A minimal [`Dockerfile`](../Dockerfile) is included. Pass secrets with `-e`; never copy a `.env` file into the image.

```bash
docker build -t aegis .
```

```bash
docker run --rm --name aegis -p 127.0.0.1:3000:3000 -v aegis-data:/app/data aegis
```

The administrator key is in the volume, not in the logs. Copy it, then delete the file:

```bash
docker exec aegis cat /app/data/admin-key.txt
```

Opening AEGIS by another name than `localhost` or an IP address, for example `http://nas.local:3000`? Add `-e ALLOWED_HOSTS=nas.local`.
