#!/usr/bin/env node
// Entry point of the AEGIS CLI (read-only). Logic: src/cli/aegis.js.
import { runCli } from '../src/cli/aegis.js';

process.exitCode = runCli(process.argv.slice(2));
