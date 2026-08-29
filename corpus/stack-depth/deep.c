/*
 * Recursion probe: ~4 KiB frame each level.
 * Depth 50 ≈ 200 KiB of frames — exceeds ulimit -s 128, fine at 8192.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

volatile int sink;

static int deep(int n) {
  char buf[4096];
  memset(buf, (char)(n & 0xff), sizeof(buf));
  sink = buf[0] + buf[4095];
  if (n <= 0) {
    return 0;
  }
  return 1 + deep(n - 1);
}

int main(int argc, char **argv) {
  int n = (argc > 1) ? atoi(argv[1]) : 50;
  printf("reached depth=%d\n", deep(n));
  return 0;
}
