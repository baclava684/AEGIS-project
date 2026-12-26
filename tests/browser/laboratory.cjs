// The quantitative laboratory as a person uses it: `LAB_UI_BASE_URL=http://127.0.0.1:3097 LAB_UI_KEY=… node tests/browser/laboratory.cjs` (isolated demo instance).
// The result of an experiment was 760,000 characters of code. It is now a sentence, a table of the signals with what each one lacks, and the code is a file to download.
const assert = require('node:assert/strict');
const { audit, launch, settled, texts } = require('./support.cjs');

const base = process.env.LAB_UI_BASE_URL; const key = process.env.LAB_UI_KEY; if (!base || !key) throw new Error('LAB_UI_BASE_URL and LAB_UI_KEY required (isolated instance).');
const metrics = (gain, more = {}) => ({ n: 103, net_mean_return: gain, annualized_net_sharpe: gain * 400, hit_rate: 0.5 + gain * 20, ...more });
const candidate = (name, decision, gain, reasons) => ({ candidate_id: name, decision, definition: { canonical_expression: name }, development: { development: { date_start: '2021-12-21', date_end: '2024-12-05', metrics: metrics(gain) } },
  out_of_sample: { date_start: '2024-12-12', date_end: '2026-12-14', metrics: metrics(gain), regime_metrics: { 'tendance_positive+volatilite_basse': metrics(gain, { n: 60 }), 'tendance_negative+volatilite_haute': metrics(gain, { n: 43 }) }, cost_sensitivity: { '1x': metrics(gain, { costs_bps: 10 }), '5x': metrics(gain - 0.002, { costs_bps: 50 }) } }, statistical_results: { rejection_reasons: reasons } });
/** An answer of the server with one signal kept, one refused, one left out before, and an experiment made before the reasons were recorded. */
const made = (kept) => ({ experiment: { id: 'exp_made', ticker: 'AIR.PA', hypothesis: 'A strong month <b>continues</b>', status: 'completed', final_decision: kept ? 'human_review_required' : 'no_candidate_passed', data_cutoff: '2026-12-24', dataset_version: 'sha256:abc', hyperparameters: { horizon: 5, costs_bps: 10 },
  statistical_results: { pbo: { pbo: 0.2 } }, benchmark_results: { buy_and_hold: metrics(0.0025) }, reproducibility: { code_version: 'aegis-research-engine-1.1.0', seed: 7 } },
candidates: [candidate('f("rsi_14d")', 'rejected_validation', -0.003, kept ? ['no_net_gain', 'overfitting'] : undefined), ...(kept ? [candidate('sub(f("momentum_20d"),f("volatility_63d"))', 'candidate_for_human_review', 0.004, [])] : []), { candidate_id: 'x', decision: 'rejected_screen', definition: {}, out_of_sample: null }], candidate_pagination: { total: 32 } });

(async () => {
  const browser = await launch(); const { t, families } = await texts('en'); const plain = (k, vars) => t(k, vars).replace(/<[^>]+>/g, '');
  try {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-US', reducedMotion: 'reduce', bypassCSP: true }); assert.equal((await context.request.post(`${base}/api/v1/auth/login`, { data: { api_key: key } })).status(), 200);
      const page = await context.newPage(); const errors = []; page.on('pageerror', (err) => errors.push(err.message)); const result = page.locator('#research-detail'); let kept = true;
      await page.goto(`${base}/recherche`); await settled(page);
      if (width === 1280) { // For real, on the demo: its prices are not attested, and the laboratory says so.
        await page.fill('#lab-ticker', 'air.pa'); await page.fill('#lab-hypothesis', 'A strong month continues'); await page.locator('#research-run button[type="submit"]').click(); await result.waitFor(); await settled(page); const text = await result.innerText(); assert.match(text, /^AIR\.PA/); assert.ok(text.includes(plain('lab.verdict.data', { n: 301 })), text.slice(0, 300));
        assert.equal(await page.inputValue('#lab-hypothesis'), 'A strong month continues', 'what was typed stays'); assert.ok(await page.locator('[data-research-detail][aria-current="true"]').count(), 'in the list at once');
        await page.fill('#lab-ticker', 'NOTHING.XX'); await page.locator('#research-run button[type="submit"]').click(); await page.waitForFunction(() => document.querySelector('#research-run-status.t-down')?.textContent.trim() || /NOTHING/.test(document.getElementById('research-detail')?.innerText)); assert.ok(await page.locator('#research-run button[type="submit"]').isEnabled(), 'can be started again');
      }
      if (width === 1280) { // An address for each result: the assistant leads there.
        const id = await page.locator('[data-research-detail]').first().getAttribute('data-research-detail'); await page.goto(`${base}/recherche/${id}`); await result.waitFor(); assert.match(await result.innerText(), /this horizon needs 301/); await page.goto(`${base}/recherche/exp_none`); await page.getByText('Experiment not found', { exact: false }).first().waitFor(); await page.goto(`${base}/recherche`); await settled(page);
      }
      await page.route(/\/research\/experiments\/[^?]+/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(made(kept)) }));
      await page.locator('[data-research-detail]').first().click(); await result.filter({ hasText: 'AIR.PA' }).waitFor(); await settled(page); let text = await result.innerText();
      assert.ok(text.includes(plain('lab.verdict.kept', { n: 1, tried: 32 }).slice(0, 40)), text.slice(0, 300)); for (const reason of ['no_net_gain', 'overfitting']) assert.ok(text.includes(plain(`lab.reason.${reason}`)), reason);
      assert.ok(text.includes('momentum_20d') && text.includes(plain('lab.signal.rsi', { n: 14 }))); assert.ok(text.includes(plain('lab.reference.buyAndHold'))); assert.ok(text.includes(`1 ${plain('lab.leftAt.rejected_screen')}`)); assert.ok(text.includes('<b>continues</b>'), 'the words of the person are not HTML'); assert.doesNotMatch(text, /[{}]|undefined|NaN|lab\.|rejected_/); assert.ok(text.length < 3000, `${text.length} characters`);
      assert.match(await page.locator('#research-detail tbody tr').first().innerText(), /momentum_20d/, 'the one that is kept comes first'); assert.deepEqual(await audit(page, { families }), []);
      const link = result.getByRole('link', { name: plain('lab.download') }); assert.match(await link.getAttribute('download'), /^aegis-AIR\.PA-exp_made\.json$/); assert.equal(await link.getAttribute('href'), '/api/v1/admin/research/experiments/exp_made?limit=100');
      const real = await page.locator('[data-research-detail]').first().getAttribute('data-research-detail'); assert.equal((await (await context.request.get(`${base}/api/v1/admin/research/experiments/${real}?limit=100`)).json()).experiment.id, real);
      kept = false; await page.locator('[data-research-detail]').first().click(); await page.waitForFunction((words) => document.getElementById('research-detail')?.innerText.includes(words), plain('lab.reason.unknown')); text = await result.innerText(); assert.ok(text.includes(plain('lab.decision.no_candidate_passed'))); assert.deepEqual(errors, []); await context.close();
      console.log(`ok - ${width} px: the result in words, ${text.length} characters, and the file to download`);
    }
  } finally { await browser.close(); }
})().catch((err) => { console.error(err); process.exit(1); });
