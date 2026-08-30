/*
 * libc-stack: default *thread* stack size, musl vs glibc.
 *
 * A pthread created with default attributes recurses with fixed-size frames.
 * musl's default thread stack is ~128 KiB; glibc's is RLIMIT_STACK (~8 MiB).
 * The same binary therefore completes on Debian/glibc and dies on Alpine/musl.
 *
 * Frame budget
 * ------------
 *   per level   4096 B buffer + saved registers/alignment  ~= 4.1 KiB
 *               (measured 4176 B/level at -O2; the program measures this at
 *               run time rather than trusting the estimate)
 *   TARGET_DEPTH 256 levels                                 ~= 1.02 MiB
 *
 *   musl   default thread stack    128 KiB -> 1 MiB is 8x the budget;
 *                                             overflows near level 30
 *   glibc  default thread stack   8192 KiB -> 1 MiB is 1/8 of the budget;
 *                                             ~7 MiB still unused at return
 *
 * 1 MiB is the geometric midpoint of 128 KiB and 8 MiB, so the margin is 8x on
 * both sides. Nothing here sits near either boundary.
 *
 * The recursion must be real for that arithmetic to mean anything, so the frame
 * is memset (touching every page, which also makes it impossible to step over a
 * one-page guard), its address escapes through an opaque asm barrier, the
 * function is noinline, and its result is combined with a live local *after*
 * the recursive call so the compiler cannot rewrite it as a loop. The program
 * does not assume those defences worked: it measures the real distance between
 * two frames at run time and refuses to report anything if the frames collapsed.
 *
 * The crash must be the stack for the verdict to mean anything, so SIGSEGV is
 * caught on an alternate signal stack and the fault address is compared with the
 * deepest recorded frame. A fault anywhere else (null deref, heap) exits 43 and
 * is reported as "could not run", never as evidence about libc.
 *
 * Exits: 0 completed | 42 stack exhausted | 43 fault elsewhere | 99 cannot run.
 * Optional argv[1] overrides the depth; the corpus runner never passes one.
 */
#define _GNU_SOURCE

#include <pthread.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <unistd.h>

#ifdef __GLIBC__
#include <gnu/libc-version.h>
#endif

#define FRAME_BYTES 4096
#define TARGET_DEPTH 256

#define EXIT_COMPLETED 0
#define EXIT_STACK_OVERFLOW 42
#define EXIT_OTHER_FAULT 43
#define EXIT_CANNOT_RUN 99

/* Stack addresses are ~0x7f.., the null page and the heap are many GiB away, so
 * a fault within one MiB of the deepest frame is the stack boundary. */
#define STACK_FAULT_WINDOW ((uintptr_t)1 << 20)

static volatile sig_atomic_t depth_reached;
static volatile sig_atomic_t in_handler;
static volatile uintptr_t deepest_frame;
static volatile uintptr_t frame_at_level_1;
static volatile uintptr_t frame_at_level_2;
static volatile unsigned long opaque_sink;

/* Must not live on the thread stack: it is the stack that is gone. */
static char fault_stack[64 * 1024];

#if defined(__GNUC__)
#define OPAQUE(p) __asm__ __volatile__("" : : "r"(p) : "memory")
#else
#define OPAQUE(p) opaque_sink += (unsigned long)(uintptr_t)(p)
#endif

static uintptr_t distance(uintptr_t a, uintptr_t b) { return a > b ? a - b : b - a; }

/* --- async-signal-safe output (the handler runs after the stack is gone) --- */

static void emit(const char *s) {
  size_t n = 0;
  while (s[n] != '\0') n++;
  ssize_t written = write(STDOUT_FILENO, s, n);
  (void)written;
}

static void emit_ul(unsigned long v) {
  char buf[24];
  int i = (int)sizeof buf;
  buf[--i] = '\0';
  if (v == 0) buf[--i] = '0';
  while (v > 0) {
    buf[--i] = (char)('0' + (v % 10));
    v /= 10;
  }
  emit(&buf[i]);
}

static void emit_hex(unsigned long v) {
  static const char digits[] = "0123456789abcdef";
  char buf[24];
  int i = (int)sizeof buf;
  buf[--i] = '\0';
  if (v == 0) buf[--i] = '0';
  while (v > 0) {
    buf[--i] = digits[v & 0xf];
    v >>= 4;
  }
  emit("0x");
  emit(&buf[i]);
}

static unsigned long measured_frame_bytes(void) {
  if (frame_at_level_1 == 0 || frame_at_level_2 == 0) return 0;
  return (unsigned long)distance(frame_at_level_1, frame_at_level_2);
}

static void on_fault(int sig, siginfo_t *info, void *ucontext) {
  (void)ucontext;

  if (in_handler) _exit(EXIT_OTHER_FAULT);
  in_handler = 1;

  uintptr_t fault = (uintptr_t)info->si_addr;
  uintptr_t frame = deepest_frame;
  unsigned long per_level = measured_frame_bytes();
  unsigned long depth = (unsigned long)depth_reached;

  /* The next frame is allocated below the deepest one we recorded, so a stack
   * overflow faults just below it. Anything else is a different bug. */
  int at_stack_boundary = fault < frame && (frame - fault) < STACK_FAULT_WINDOW;

  emit("OBSERVED: signal=");
  emit_ul((unsigned long)sig);
  emit(" fault_addr=");
  emit_hex((unsigned long)fault);
  emit(" deepest_frame=");
  emit_hex((unsigned long)frame);
  emit(" distance=");
  emit_ul((unsigned long)distance(frame, fault));
  emit(" B depth=");
  emit_ul(depth);
  emit(" frame=");
  emit_ul(per_level);
  emit(" B/level consumed=");
  emit_ul(per_level * depth);
  emit(" B\n");

  if (!at_stack_boundary) {
    emit("UNRELATED: fault is not at the thread stack boundary; no libc claim.\n");
    _exit(EXIT_OTHER_FAULT);
  }

  emit("EXHAUSTED: thread stack ran out at depth ");
  emit_ul(depth);
  emit("\n");
  _exit(EXIT_STACK_OVERFLOW);
}

/* --- the recursion --- */

static __attribute__((noinline)) unsigned long descend(unsigned long acc, int level, int target) {
  char frame[FRAME_BYTES];

  /* Touch every page of the frame: cannot skip over a one-page guard. */
  memset(frame, (int)((unsigned)level & 0xffu), sizeof frame);
  OPAQUE(frame);

  deepest_frame = (uintptr_t)frame;
  depth_reached = level;
  if (level == 1) frame_at_level_1 = (uintptr_t)frame;
  if (level == 2) frame_at_level_2 = (uintptr_t)frame;

  if (level >= target) return acc + (unsigned long)(unsigned char)frame[0];

  unsigned long deeper = descend(acc + (unsigned long)(unsigned char)frame[level & 0xff], level + 1, target);

  /* Uses a local of *this* frame after the call: not a tail call, and the frame
   * has to stay live across it. */
  return deeper ^ (unsigned long)(unsigned char)frame[FRAME_BYTES - 1];
}

/* --- thread --- */

struct thread_state {
  int target;
  int setup_failed;
  const char *setup_error;
  int completed;
};

static void *thread_main(void *arg) {
  struct thread_state *st = (struct thread_state *)arg;

  stack_t ss;
  ss.ss_sp = fault_stack;
  ss.ss_size = sizeof fault_stack;
  ss.ss_flags = 0;
  if (sigaltstack(&ss, NULL) != 0) {
    st->setup_failed = 1;
    st->setup_error = "sigaltstack failed";
    return NULL;
  }

  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = on_fault;
  sa.sa_flags = SA_SIGINFO | SA_ONSTACK;
  sigemptyset(&sa.sa_mask);
  if (sigaction(SIGSEGV, &sa, NULL) != 0 || sigaction(SIGBUS, &sa, NULL) != 0) {
    st->setup_failed = 1;
    st->setup_error = "sigaction failed";
    return NULL;
  }

  opaque_sink = descend(1UL, 1, st->target);
  st->completed = 1;
  return NULL;
}

/* --- reporting --- */

static size_t default_thread_stack_bytes(void) {
  pthread_attr_t attr;
  size_t size = 0;
  if (pthread_attr_init(&attr) != 0) return 0;
  if (pthread_attr_getstacksize(&attr, &size) != 0) size = 0;
  pthread_attr_destroy(&attr);
  return size;
}

static const char *libc_identity(void) {
#ifdef __GLIBC__
  static char buf[64];
  snprintf(buf, sizeof buf, "glibc %s", gnu_get_libc_version());
  return buf;
#else
  return "non-glibc (musl on Alpine; not directly detectable)";
#endif
}

int main(int argc, char **argv) {
  /* Unbuffered: a crash must not swallow what we already printed. */
  setvbuf(stdout, NULL, _IONBF, 0);

  int target = TARGET_DEPTH;
  if (argc > 1) {
    target = atoi(argv[1]);
    if (target < 2) {
      fprintf(stdout, "ERROR: depth argument must be >= 2\n");
      return EXIT_CANNOT_RUN;
    }
  }

  size_t stack_bytes = default_thread_stack_bytes();
  struct rlimit rl;
  long rlimit_kb = -1;
  if (getrlimit(RLIMIT_STACK, &rl) == 0 && rl.rlim_cur != RLIM_INFINITY) {
    rlimit_kb = (long)(rl.rlim_cur / 1024);
  }

  printf("OBSERVED: libc=%s default_thread_stack=", libc_identity());
  if (stack_bytes > 0) {
    printf("%zu KiB", stack_bytes / 1024);
  } else {
    printf("unknown");
  }
  printf(" RLIMIT_STACK=");
  if (rlimit_kb >= 0) {
    printf("%ld KiB", rlimit_kb);
  } else {
    printf("unlimited");
  }
  printf(" target_depth=%d frame=%d B\n", target, FRAME_BYTES);

  struct thread_state st = {target, 0, NULL, 0};
  pthread_t tid;
  int rc = pthread_create(&tid, NULL, thread_main, &st);
  if (rc != 0) {
    printf("ERROR: pthread_create failed (%s)\n", strerror(rc));
    return EXIT_CANNOT_RUN;
  }
  rc = pthread_join(tid, NULL);
  if (rc != 0) {
    printf("ERROR: pthread_join failed (%s)\n", strerror(rc));
    return EXIT_CANNOT_RUN;
  }

  if (st.setup_failed) {
    printf("ERROR: %s\n", st.setup_error ? st.setup_error : "thread setup failed");
    return EXIT_CANNOT_RUN;
  }

  unsigned long per_level = measured_frame_bytes();
  if (per_level < FRAME_BYTES) {
    printf(
        "ERROR: frames measured %lu B/level, expected >= %d B — the recursion was "
        "optimized away, so depth proves nothing about stack size\n",
        per_level, FRAME_BYTES);
    return EXIT_CANNOT_RUN;
  }

  if (!st.completed) {
    printf("ERROR: thread returned without completing depth %d\n", target);
    return EXIT_CANNOT_RUN;
  }

  printf("COMPLETED: depth %d at %lu B/level = %lu KiB consumed\n", target, per_level,
         (per_level * (unsigned long)target) / 1024);
  return EXIT_COMPLETED;
}
