#!/usr/bin/env node
// Point d'entrée de la CLI Méridien (lecture seule). Logique et tests : src/cli/meridien.js.
import { runCli } from '../src/cli/meridien.js';

process.exitCode = runCli(process.argv.slice(2));
