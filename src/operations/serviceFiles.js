/**
 * AEGIS as a service of the operating system: starts with the session, without a window, and starts again after a crash.
 * Pure functions: they give the file to install and the commands to run. `scripts/service.js` writes and runs them.
 */
import path from 'node:path';

export const SERVICE_NAME = 'aegis';
const LABEL = 'io.aegis.server';
export const TASK_NAME = 'AEGIS background service';
export const SERVICE_PLATFORMS = Object.freeze(['linux', 'darwin', 'win32']);

/** A line break in a path would add a directive to the file: refused. */
function safe(value) {
  const text = String(value);
  if (/[\u0000-\u001f\u007f]/.test(text)) throw new Error('A path of the service contains a control character.');
  return text;
}
const xml = (value) => safe(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
/** systemd: `%` starts a specifier everywhere, `$` a variable in the commands only. */
const unit = (value) => `"${safe(value).replace(/[\\"]/g, '\\$&').replaceAll('%', '%%')}"`;
const unitWord = (value) => unit(value).replaceAll('$', '$$$$');
/** `WorkingDirectory=` takes the rest of the line as it is: quotes would be part of the path. */
const unitPath = (value) => safe(value).replaceAll('%', '%%');

/**
 * No `StartLimit`: a computer left alone for weeks must not give up after a few crashes. The pause between two starts avoids a loop.
 * `Nice` and `CPUWeight`: the work of AEGIS gives way to what the user is doing.
 */
function systemdUnit({ node, script, root, home }) {
  return `# Written by AEGIS (npm run service -- install). Remove it with: npm run service -- uninstall
[Unit]
Description=AEGIS background service (collection, analysis, notes; simulation only)
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=${unitPath(root)}
Environment=${unit(`AEGIS_HOME=${home}`)}
ExecStart=${unitWord(node)} ${unitWord(script)}
Restart=always
RestartSec=15
TimeoutStopSec=45
Nice=5
CPUWeight=50
NoNewPrivileges=true
UMask=0077

[Install]
WantedBy=default.target
`;
}

function launchdPlist({ node, script, root, home, logFile }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(node)}</string><string>${xml(script)}</string></array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>AEGIS_HOME</key><string>${xml(home)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>ExitTimeOut</key><integer>45</integer>
  <key>ProcessType</key><string>Background</string>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

/**
 * Task Scheduler, in the session of the user and without administrator rights. `conhost --headless` avoids the console window of Node.
 * A task has no environment variables: the folder of the data goes on the command line.
 */
function windowsTask({ node, script, root, home, user }) {
  const args = `--headless "${safe(node)}" "${safe(script)}" --home "${safe(home)}"`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>AEGIS background service (simulation only)</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author"><Exec><Command>conhost.exe</Command><Arguments>${xml(args)}</Arguments><WorkingDirectory>${xml(root)}</WorkingDirectory></Exec></Actions>
</Task>
`;
}

/**
 * What to install on this system.
 * @param {{ platform: string, node: string, root: string, home: string, userHome: string, user?: string, uid?: number, configHome?: string }} options
 *   `root`: the program; `home`: the folder of the data (`AEGIS_HOME`).
 * @returns {{ file: string, content: string, encoding: BufferEncoding, install: string[][], uninstall: string[][], status: string[], logs: string }}
 */
export function serviceDefinition({ platform, node, root, home, userHome, user = '', uid = 0, configHome = '' }) {
  if (platform === 'linux') {
    const file = path.posix.join(configHome || path.posix.join(userHome, '.config'), 'systemd', 'user', `${SERVICE_NAME}.service`);
    const ctl = (...args) => ['systemctl', '--user', ...args];
    return {
      file, encoding: 'utf8', content: systemdUnit({ node, script: path.posix.join(root, 'scripts', 'service-run.js'), root, home }),
      install: [ctl('daemon-reload'), ctl('enable', `${SERVICE_NAME}.service`), ctl('restart', `${SERVICE_NAME}.service`)],
      uninstall: [ctl('disable', '--now', `${SERVICE_NAME}.service`)],
      status: ctl('is-active', `${SERVICE_NAME}.service`), logs: `journalctl --user -u ${SERVICE_NAME} -f`,
    };
  }
  if (platform === 'darwin') {
    const file = path.posix.join(userHome, 'Library', 'LaunchAgents', `${LABEL}.plist`);
    const logFile = path.posix.join(userHome, 'Library', 'Logs', 'aegis-service.log');
    return {
      file, encoding: 'utf8', content: launchdPlist({ node, script: path.posix.join(root, 'scripts', 'service-run.js'), root, home, logFile }),
      install: [['launchctl', 'bootstrap', `gui/${uid}`, file]],
      uninstall: [['launchctl', 'bootout', `gui/${uid}/${LABEL}`]],
      status: ['launchctl', 'print', `gui/${uid}/${LABEL}`], logs: `tail -f "${logFile}"`,
    };
  }
  if (platform === 'win32') {
    const file = path.win32.join(home, 'aegis-service.xml');
    return {
      file, encoding: 'utf16le', content: `\ufeff${windowsTask({ node, script: path.win32.join(root, 'scripts', 'service-run.js'), root, home, user })}`,
      install: [['schtasks', '/Create', '/F', '/TN', TASK_NAME, '/XML', file], ['schtasks', '/Run', '/TN', TASK_NAME]],
      uninstall: [['schtasks', '/End', '/TN', TASK_NAME], ['schtasks', '/Delete', '/F', '/TN', TASK_NAME]],
      status: ['schtasks', '/Query', '/TN', TASK_NAME], logs: 'Administration page of AEGIS, section Jobs',
    };
  }
  throw new Error(`No service for this system: ${platform}. Use the container (Dockerfile) or your own supervisor on scripts/service-run.js.`);
}
