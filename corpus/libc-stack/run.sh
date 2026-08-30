#!/usr/bin/env bash
# Recurses ~1 MiB on a pthread created with default attributes.
# Passes on glibc/Debian (default thread stack = RLIMIT_STACK, ~8 MiB).
# Crashes on musl/Alpine (default thread stack ~128 KiB).
#
# Native counterpart of stack-depth, which approximates the same class of
# failure with `ulimit -s 128`. This one changes the libc, not the ulimit.
#
# Compiles in-container at a fixed -O2; no prebuilt binary is shipped, because
# a prebuilt one would carry the libc we are trying to vary.
set -u

ERROR=99
FAIL=1

SRC=thread_stack.c
OPT_LEVEL=-O2

# The recursion needs ~1.05 MiB. glibc's default thread stack is RLIMIT_STACK,
# so a small `ulimit -s` shrinks the pass side too — the stack axis would be
# varying alongside libc and attribution would be worthless. Require enough
# headroom (4x) that only libc can explain a crash. Applied to both images so
# the check never introduces an asymmetry of its own.
MIN_STACK_RLIMIT_KB=4096

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

have_cmd() { command -v "$1" >/dev/null 2>&1; }

kernel="$(uname -s)"
if [[ "$kernel" != "Linux" ]]; then
  echo "ERROR: libc-stack needs a Linux container (musl or glibc); host is ${kernel}."
  echo "       Darwin's own default thread stack is 512 KiB, so a crash here would"
  echo "       not be evidence about libc."
  exit "$ERROR"
fi

stack_kb="$(ulimit -s 2>/dev/null || echo unknown)"
if [[ "$stack_kb" != "unlimited" && "$stack_kb" =~ ^[0-9]+$ ]]; then
  if (( stack_kb < MIN_STACK_RLIMIT_KB )); then
    echo "ERROR: RLIMIT_STACK is ${stack_kb} KiB (need >= ${MIN_STACK_RLIMIT_KB})."
    echo "       glibc sizes default thread stacks from it, so the stack axis would"
    echo "       be varying too and the libc axis could not be isolated."
    exit "$ERROR"
  fi
elif [[ "$stack_kb" != "unlimited" ]]; then
  echo "ERROR: could not read RLIMIT_STACK (got '${stack_kb}')"
  exit "$ERROR"
fi

CC=
for candidate in cc gcc clang; do
  if have_cmd "$candidate"; then
    CC=$candidate
    break
  fi
done
if [[ -z "$CC" ]]; then
  echo "ERROR: no C compiler (cc/gcc/clang) on PATH."
  echo "       Alpine: apk add build-base. Debian: apt-get install -y build-essential."
  exit "$ERROR"
fi

if [[ ! -f "${here}/${SRC}" ]]; then
  echo "ERROR: ${SRC} missing next to run.sh"
  exit "$ERROR"
fi

tmpdir=
for candidate in "${TMPDIR:-}" /tmp "$here"; do
  if [[ -n "$candidate" && -d "$candidate" && -w "$candidate" ]]; then
    tmpdir=$candidate
    break
  fi
done
if [[ -z "$tmpdir" ]]; then
  echo "ERROR: no writable temp directory"
  exit "$ERROR"
fi

bin=$(mktemp "${tmpdir}/blindspot-libc-stack.XXXXXX") || {
  echo "ERROR: mktemp failed in ${tmpdir}"
  exit "$ERROR"
}
trap 'rm -f "$bin" "$bin.cc.err"' EXIT

if ! "$CC" "$OPT_LEVEL" -pthread "${here}/${SRC}" -o "$bin" 2>"${bin}.cc.err"; then
  echo "ERROR: compile failed (${CC} ${OPT_LEVEL} -pthread ${SRC})"
  sed 's/^/  /' "${bin}.cc.err" 2>/dev/null || true
  exit "$ERROR"
fi
chmod +x "$bin"

set +e
# Hide the shell's own "Segmentation fault" line; the program classifies its own
# fault and we translate that below.
exec 3>&2 2>/dev/null
output=$("$bin")
rc=$?
exec 2>&3 3>&-
set -u

printf '%s\n' "$output"

case "$rc" in
  0)
    echo "PASS: thread completed the recursion; default thread stack was large enough"
    exit 0
    ;;
  42)
    echo "FAIL: thread stack exhausted before the declared depth (default thread stack too small)"
    exit "$FAIL"
    ;;
  43)
    echo "ERROR: the program faulted away from the stack boundary; not evidence about libc"
    exit "$ERROR"
    ;;
  99)
    echo "ERROR: probe could not run (see line above)"
    exit "$ERROR"
    ;;
esac

if (( rc >= 128 )); then
  echo "ERROR: killed by signal $((rc - 128)) without reaching the fault classifier;"
  echo "       cannot tell a stack overflow from an unrelated kill, so no claim is made"
  exit "$ERROR"
fi

echo "ERROR: unexpected exit code ${rc} from the probe"
exit "$ERROR"
