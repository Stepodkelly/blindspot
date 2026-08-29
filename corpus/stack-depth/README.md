# stack-depth

**Bug class:** Deep recursion / large stack frames that fit on glibc/Debian
defaults (~8 MB) but segfault on musl/Alpine, whose default thread stack is
about 128 KB.

**Blame axis:** `stack` (simulated via `ulimit -s`; see axis registry fidelity)

**Why it's realistic:** Parsers, template engines, and graph walks recurse
without an explicit stack limit. The same binary "works on my laptop" and dies
in a slim container. This case uses a small C program (compiled at run time)
with 4 KiB frames and depth 50 — empirically fatal at 128 KB and safe at 8 MB.

**Expectation:** Pass under `ulimit -s 8192`. Fail under `ulimit -s 128`.
Missing compiler / unable to compile under a hard-clamped stack → exit `99`.
A crash is reported as fail (`1`), never pass.

**Note:** macOS `ulimit -s N` also lowers the hard limit, so clang cannot
compile inside the fail config. `deep.Darwin-arm64` is shipped for the demo
host; Linux hosts compile from `deep.c` (hard limit usually remains raisable).
