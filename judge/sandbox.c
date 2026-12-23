// sandbox RW_DIR COMMAND [ARGS…] — starts one student program (or a compiler
// reading a student's source) shut off from the rest of the container.
//
// Every program runs as the same user as the judge itself, and the container
// holds no capability to change that. These kernel features need none, are
// inherited by every child and can't be undone:
//   - seccomp: no signal, ptrace or scheduling / limit change aimed at another
//     process, no IP socket. Required: without it nothing is started.
//   - Landlock (Linux 5.13+): writes only below RW_DIR, no other job's
//     directory, no /proc/PID/mem of a process outside. Used when the kernel has it.
//   - oom_score_adj: out of memory, the kernel kills the program, not the judge.
//
// `sandbox --check` prints what this kernel supports.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>

#if defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
#else
#error "unsupported architecture"
#endif

#define FAILED 125

static int fail(const char *what) {
  fprintf(stderr, "sandbox: %s: %s\n", what, strerror(errno));
  return FAILED;
}

// ---- Landlock ---------------------------------------------------------------

// The newest layout, for build hosts with older headers. A kernel that doesn't
// know the later fields accepts them as long as they are zero.
struct ruleset {
  uint64_t fs, net, scoped;
};
#define FS_ABI1 ((1ULL << 13) - 1)
#define FS_REFER (1ULL << 13)     // ABI 2
#define FS_TRUNCATE (1ULL << 14)  // ABI 3
#define FS_IOCTL_DEV (1ULL << 15) // ABI 5
#define NET_TCP 3ULL              // ABI 4: bind, connect
#define SCOPES 3ULL               // ABI 6: abstract unix sockets, signals
#define FS_READ (LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR)

static int landlock_abi(void) {
  int abi = syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
  return abi < 0 ? 0 : abi;
}

static int allow(int ruleset, const char *path, uint64_t access) {
  struct landlock_path_beneath_attr rule = {.allowed_access = access};
  rule.parent_fd = open(path, O_PATH | O_CLOEXEC);
  if (rule.parent_fd < 0) return errno == ENOENT ? 0 : -1;
  int r = syscall(SYS_landlock_add_rule, ruleset, LANDLOCK_RULE_PATH_BENEATH, &rule, 0);
  close(rule.parent_fd);
  return r;
}

static int restrict_files(const char *rw_dir) {
  int abi = landlock_abi();
  if (abi == 0) return 0;
  struct ruleset attr = {.fs = FS_ABI1};
  if (abi >= 2) attr.fs |= FS_REFER;
  if (abi >= 3) attr.fs |= FS_TRUNCATE;
  if (abi >= 4) attr.net = NET_TCP;
  if (abi >= 5) attr.fs |= FS_IOCTL_DEV;
  if (abi >= 6) attr.scoped = SCOPES;
  int ruleset = syscall(SYS_landlock_create_ruleset, &attr, sizeof attr, 0);
  if (ruleset < 0) return -1;

  // Not "/": that would include every job's directory under /work, and /tmp.
  static const char *const readable[] = {"/usr", "/lib", "/lib64", "/bin", "/sbin", "/etc", "/opt", "/app", "/proc", "/sys"};
  for (size_t i = 0; i < sizeof readable / sizeof *readable; i++) {
    if (allow(ruleset, readable[i], FS_READ)) return -1;
  }
  uint64_t device = FS_READ | LANDLOCK_ACCESS_FS_WRITE_FILE | FS_TRUNCATE | FS_IOCTL_DEV;
  if (allow(ruleset, "/dev", device & attr.fs)) return -1;
  if (allow(ruleset, rw_dir, attr.fs)) return -1;
  if (syscall(SYS_landlock_restrict_self, ruleset, 0)) return -1;
  close(ruleset);
  return 0;
}

// ---- seccomp ----------------------------------------------------------------

#define LOAD(field) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, field))
#define LOW(n) LOAD(args[n]) // both architectures are little-endian
#define RET(value) BPF_STMT(BPF_RET | BPF_K, value)
#define DENY RET(SECCOMP_RET_ERRNO | EPERM)
#define ALLOW RET(SECCOMP_RET_ALLOW)
#define NEVER(call) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, call, 0, 1), DENY
// Argument n may only be this very process (threads signal each other so).
#define ONLY_SELF(call, n) \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, call, 0, 4), LOW(n), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, self, 0, 1), ALLOW, DENY
// … or 0, which these calls read as "the caller".
#define ONLY_SELF_OR_0(call, n) \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, call, 0, 5), LOW(n), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, self, 1, 0), \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 0, 1), ALLOW, DENY

static int restrict_calls(void) {
  // The pid is the same after execve; a child gets this filter as it is.
  const uint32_t self = getpid();
  struct sock_filter filter[] = {
      LOAD(arch),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 1, 0),
      RET(SECCOMP_RET_KILL_PROCESS),
      LOAD(nr),
#if defined(__x86_64__)
      BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1), // x32
      RET(SECCOMP_RET_KILL_PROCESS),
#endif
      ONLY_SELF(SYS_kill, 0),
      ONLY_SELF(SYS_tgkill, 0),
      ONLY_SELF(SYS_rt_sigqueueinfo, 0),
      ONLY_SELF(SYS_rt_tgsigqueueinfo, 0),
      NEVER(SYS_tkill),
      NEVER(SYS_pidfd_open),
      NEVER(SYS_pidfd_send_signal),
      NEVER(SYS_pidfd_getfd),
      NEVER(SYS_ptrace),
      NEVER(SYS_process_vm_readv),
      NEVER(SYS_process_vm_writev),
      NEVER(SYS_process_madvise),
      ONLY_SELF_OR_0(SYS_prlimit64, 0),
      NEVER(SYS_setpriority),
      NEVER(SYS_ioprio_set),
      NEVER(SYS_sched_setparam),
      NEVER(SYS_sched_setscheduler),
      NEVER(SYS_sched_setattr),
      NEVER(SYS_sched_setaffinity),
      // Could open sockets without the socket() call below.
      NEVER(SYS_io_uring_setup),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_socket, 0, 4),
      LOW(0),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AF_UNIX, 0, 1),
      ALLOW,
      DENY,
      ALLOW,
  };
  struct sock_fprog program = {sizeof filter / sizeof *filter, filter};
  return prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program);
}

int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "--check") == 0) {
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || restrict_calls()) return fail("seccomp");
    printf("seccomp, landlock=%d\n", landlock_abi());
    return 0;
  }
  if (argc < 3) {
    fprintf(stderr, "usage: sandbox RW_DIR COMMAND [ARGS...]\n");
    return FAILED;
  }
  int oom = open("/proc/self/oom_score_adj", O_WRONLY | O_CLOEXEC);
  if (oom >= 0) {
    if (write(oom, "1000", 4) < 0) perror("sandbox: oom_score_adj");
    close(oom);
  }
  setsid(); // its own process group, not the judge's
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) return fail("no_new_privs");
  if (restrict_files(argv[1])) return fail("landlock");
  if (restrict_calls()) return fail("seccomp");
  execvp(argv[2], argv + 2);
  return fail(argv[2]);
}
