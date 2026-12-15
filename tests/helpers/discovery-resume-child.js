// Processus enfant pour le test d'interruption P4-11 : exécute un run de découverte sur une base fichier.
// Arguments : <dbPath> <artifactsDir>. Écrit le résumé JSON sur stdout s'il termine.
import { DiscoveryEngine } from '../../src/engine/discovery/engine.js';
import { resumeConfig, resumeBars } from './discovery-resume-config.js';

const [dbPath, artifactsDir] = process.argv.slice(2);
const engine = new DiscoveryEngine({ dbPath, config: resumeConfig(artifactsDir) });
try {
  const out = await engine.run({ bars: resumeBars(), dataset: { source: 'test-resume' } });
  process.stdout.write(JSON.stringify({ validated: out.summary.independently_validated }));
} finally {
  engine.close();
}
