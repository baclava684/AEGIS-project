#!/usr/bin/env bash
# The test suite, run as if it were a later day: scripts/check-later.sh 45
# Needs `faketime` (Debian, Ubuntu: apt install faketime). It shifts the clock of Node and of SQLite, not the one of the disk: the two tests
# that compare a file just written with the time of day cannot run this way.
set -euo pipefail
cd "$(dirname "$0")/.."
days="${1:-45}"
[[ "$days" =~ ^[0-9]{1,4}$ ]] || { echo "Usage: $0 <number of days>" >&2; exit 2; }
echo "Tests as if it were $(date -u -d "+${days} days" +%F)"
faketime -f "+${days}d" node --import ./tests/helpers/test-env.js --test --test-skip-pattern='/^Rétention : les plus récents/' \
  --test-skip-pattern='/verrou malformé périmé/' tests/*.test.js
