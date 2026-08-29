# control-passes

**Bug class:** None — negative control.

**Blame axis:** none. A full matrix of passes must produce verdict `not_proven`,
never a claim that the bug is absent or that the build is "safe".

**Why it's realistic:** Many tickets describe flaky or environment-specific
failures that do not reproduce. The honest product output is `not_proven`
plus the list of axes not exercised. This case stays boring and deterministic
so that result is trustworthy.

**Expectation:** Pass under every axis and configuration.
