# Blindspot corpus

Self-contained repro programs. Each case is a directory with executable `run.sh`
(no args). The harness runs roughly:

```bash
env LC_ALL=... TZ=... bash -c 'ulimit -s N; ./run.sh'
```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Pass — assertion held |
| `1` | Fail — assertion did not hold (program failure; evidence for attribution) |
| `99` | Error — could not run (missing locale, no compiler, no network, bad setup). Not a program failure. |

A crash of the subject under test is converted to exit `1` with a clear message
so it is never mistaken for a pass. Setup/prerequisite failures use `99`.

## Cases

| Case id | Expected axis | Pass config | Fail config |
| --- | --- | --- | --- |
| `locale-sort` | `locale` | `LC_ALL=C` | `LC_ALL=en_US.UTF-8` |
| `stack-depth` | `stack` | `ulimit -s 8192` | `ulimit -s 128` *(simulated musl)* |
| `control-passes` | *(none — `not_proven`)* | every exercised axis | never |
| `timezone-boundary` | `timezone` | `TZ=UTC` | `TZ=Pacific/Auckland` |
| `geo-http` | `network` | direct egress (US) | residential proxy geo ≠ US (e.g. DE) |
| `libc-stack` | `libc` | Debian / glibc (~8 MiB thread stack) | Alpine / musl (~128 KiB thread stack) |

`control-passes` is intentionally boring: it must never fail, so a clean matrix
yields `not_proven` rather than a false claim of safety.

`libc-stack` is the native counterpart of `stack-depth`. Same class of failure
(thread stack too small for ~1 MiB of recursion); `stack-depth` approximates it
with `ulimit -s 128` and is labelled simulated, while `libc-stack` changes the
C library via Daytona images and is labelled native. It compiles in-container
and exits 99 on macOS, missing compilers, or a small `ulimit -s`, so a local
run is never evidence about libc. The musl/glibc split itself is unverified on
this host — that requires a Daytona (or Docker) credential.
