import test from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../src/web/i18n.js';

test('i18n : une clé absente est renvoyée échappée (clé dynamique jamais interprétée comme HTML)', () => {
  assert.equal(translate('fr-FR', 'alerts.dir.<img src=x onerror=alert(1)>'), 'alerts.dir.&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(translate('en', 'inconnu."quote"'), 'inconnu.&quot;quote&quot;');
  // Les entrées existantes, y compris celles qui contiennent volontairement du HTML, sont inchangées.
  assert.match(translate('fr-FR', 'common.missing'), /^<span class="c-chip c-chip--missing">/);
  assert.equal(translate('en', 'alerts.sources.any'), 'All ex-dates');
});
