#!/usr/bin/env bash
set -u

# A real repro can wedge below the shell the harness spawned. The runner must
# terminate the process tree, not only this immediate shell.
sleep 5
echo "PASS: descendant unexpectedly completed"
exit 0
