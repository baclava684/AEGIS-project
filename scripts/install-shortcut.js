// Crée un raccourci « Méridien » sur le bureau (Windows, macOS ou Linux).
// Usage : node scripts/install-shortcut.js [--dir <dossier-bureau>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT_DIR } from '../src/config.js';

const NAME = 'Méridien';
const launch = path.join(ROOT_DIR, 'scripts', 'launch.js');
const node = process.execPath;
const dirFlag = process.argv.indexOf('--dir');

function desktopDir() {
  if (dirFlag !== -1 && process.argv[dirFlag + 1]) return path.resolve(process.argv[dirFlag + 1]);
  if (process.platform === 'win32') {
    try {
      return execFileSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], { encoding: 'utf8' }).trim();
    } catch { /* repli ci-dessous */ }
  } else if (process.platform === 'linux') {
    try {
      const d = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' }).trim();
      if (d) return d;
    } catch { /* repli ci-dessous */ }
  }
  return path.join(os.homedir(), 'Desktop');
}

const dir = desktopDir();
fs.mkdirSync(dir, { recursive: true });
let created;

if (process.platform === 'win32') {
  created = path.join(dir, `${NAME}.lnk`);
  const ps = [
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($args[0])',
    '$s.TargetPath = $args[1]',
    '$s.Arguments = \'"\' + $args[2] + \'"\'',
    '$s.WorkingDirectory = $args[3]',
    '$s.Description = "Terminal Méridien"',
    '$s.Save()',
  ].join('; ');
  execFileSync('powershell', ['-NoProfile', '-Command', ps, created, node, launch, ROOT_DIR], { stdio: 'inherit' });
} else if (process.platform === 'darwin') {
  created = path.join(dir, `${NAME}.command`);
  fs.writeFileSync(created, `#!/bin/bash\ncd "${ROOT_DIR}" && exec "${node}" "${launch}"\n`);
  fs.chmodSync(created, 0o755);
} else {
  created = path.join(dir, `${NAME}.desktop`);
  fs.writeFileSync(created, [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${NAME}`,
    'Comment=Terminal Méridien',
    `Exec="${node}" "${launch}"`,
    `Path=${ROOT_DIR}`,
    'Terminal=true',
    '',
  ].join('\n'));
  fs.chmodSync(created, 0o755);
}

console.log(`Raccourci créé : ${created}`);
