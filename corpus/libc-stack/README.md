# libc-stack

Native musl-vs-glibc counterpart of `stack-depth`.

A pthread created with default attributes recurses ~1 MiB. musl's default
thread stack is ~128 KiB; glibc's is `RLIMIT_STACK` (~8 MiB). The same source
therefore completes on Debian and dies on Alpine.

`stack-depth` approximates this with `ulimit -s 128` and is labelled
**simulated**. This entry changes the C library and is labelled **native**.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Thread completed the recursion |
| 1 | Stack exhausted at the boundary (program failure; evidence) |
| 99 | Could not run — not Linux, no compiler, small `RLIMIT_STACK`, unrelated fault |

## What has been verified

- On Darwin, `run.sh` exits 99 with a message that this host is not evidence.
- Missing `cc`/`gcc`/`clang` exits 99.
- The C source compiles on this host and measures ~4 KiB/frame at `-O2`.

## What has not been verified

The actual musl crash and glibc completion. That requires Linux containers
(Daytona with `DAYTONA_API_KEY`, or Docker). Do not treat this entry as a
working native axis until those two outcomes have been observed.
