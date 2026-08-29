#!/usr/bin/env bash
# Deep recursion with ~4KiB frames. Depth 50 fails at ulimit -s 128, passes at 8192.
#
# On macOS, `ulimit -s N` lowers the hard limit too, so clang cannot compile under
# the fail config. Prefer a prebuilt deep.$(uname -s)-$(uname -m); otherwise
# compile in a raised-stack subshell (works on Linux where the hard limit stays).
set -u

ERROR=99
FAIL=1
DEPTH=50

have_cmd() { command -v "$1" >/dev/null 2>&1; }

arch="$(uname -s)-$(uname -m)"
prebuilt="./deep.${arch}"
bin=""
tmpdir_bin=""

resolve_bin() {
  if [[ -x "$prebuilt" ]]; then
    bin=$prebuilt
    return 0
  fi

  local CC=
  if have_cmd cc; then
    CC=cc
  elif have_cmd gcc; then
    CC=gcc
  elif have_cmd clang; then
    CC=clang
  else
    echo "ERROR: no prebuilt ${prebuilt} and no C compiler (cc/gcc/clang) on PATH"
    return "$ERROR"
  fi

  if [[ ! -f deep.c ]]; then
    echo "ERROR: deep.c missing next to run.sh"
    return "$ERROR"
  fi

  local tmpdir= candidate
  for candidate in "${TMPDIR:-}" /tmp "$PWD"; do
    if [[ -n "$candidate" && -d "$candidate" && -w "$candidate" ]]; then
      tmpdir=$candidate
      break
    fi
  done
  if [[ -z "$tmpdir" ]]; then
    echo "ERROR: no writable temp directory"
    return "$ERROR"
  fi

  tmpdir_bin=$(mktemp "${tmpdir}/blindspot-deep.XXXXXX") || {
    echo "ERROR: mktemp failed in ${tmpdir}"
    return "$ERROR"
  }
  bin=$tmpdir_bin

  local cc_err="${bin}.cc.err"
  # Raise stack in the compile subshell when the hard limit still allows it.
  if ! (
    ulimit -s 8192 2>/dev/null || ulimit -s unlimited 2>/dev/null || true
    exec "$CC" -O0 deep.c -o "$bin"
  ) 2>"$cc_err"; then
    echo "ERROR: compile failed (under small ulimit, ship prebuilt deep.${arch})"
    sed 's/^/  /' "$cc_err" 2>/dev/null || true
    rm -f "$cc_err" "$tmpdir_bin"
    tmpdir_bin=""
    return "$ERROR"
  fi
  rm -f "$cc_err"
  chmod +x "$bin"
  return 0
}

resolve_bin
resolve_rc=$?
if [[ "$resolve_rc" -ne 0 ]]; then
  [[ -n "$tmpdir_bin" ]] && rm -f "$tmpdir_bin"
  exit "$resolve_rc"
fi

if [[ -n "$tmpdir_bin" ]]; then
  trap 'rm -f "$tmpdir_bin"' EXIT
fi

set +e
# Hide bash's "Segmentation fault" noise; we translate signals into exit 1 ourselves.
exec 3>&2 2>/dev/null
"$bin" "$DEPTH" >/dev/null
rc=$?
exec 2>&3 3>&-
set -u

# 128+signal → crashed. Treat as assertion failure (stack too small), not harness error.
if [[ "$rc" -ge 128 ]]; then
  sig=$((rc - 128))
  echo "FAIL: recursion depth ${DEPTH} crashed with signal ${sig} (stack too small)"
  exit "$FAIL"
fi

if [[ "$rc" -ne 0 ]]; then
  echo "FAIL: recursion depth ${DEPTH} exited ${rc}"
  exit "$FAIL"
fi

echo "PASS: recursion depth ${DEPTH} completed (stack sufficient)"
exit 0
