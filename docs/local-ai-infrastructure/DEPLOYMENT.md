# Deployment

## Background service

Needs the source and Node 22.16 or later. Run as your own user, never as administrator.

```bash
npm run service -- print       # shows the file and the commands, changes nothing
npm run service -- install     # installs and starts it
npm run service -- status
npm run service -- uninstall   # the data stays
```

- **Data of the desktop application**: add `--home <folder>`, the folder given by Settings → Application. The window then uses the service.
- **Linux, without an open session**: `loginctl enable-linger`. Log: `journalctl --user -u aegis -f`.
- **Update**: `git pull`, then `npm run service -- install` again. The database is saved before each change of structure.
- **Server or NAS**: the container of the [runbook](../../RUNBOOK.md), with `--restart unless-stopped`.

Never run two AEGIS on the same data with two different ports: only the port prevents a second scheduler.
