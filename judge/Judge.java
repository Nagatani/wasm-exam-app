import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * Single-file HTTP judge for student Java and C submissions. Runs as the only
 * process in the `judge` Docker container (see Dockerfile / docker-compose.yml)
 * — compilation and execution never touch the host, and the container is the
 * sandbox boundary (no caps, read-only rootfs, tmpfs workdir, pids/mem caps,
 * no outbound network via the `internal` compose network).
 *
 * Protocol (called only by the app's own server, never a browser):
 *   POST /run
 *     { "language": "JAVA" | "C" | "JS" | "TS" | "PYTHON",   // default "JAVA"
 *       "code": "<Main.java or main.c source>",
 *       "tests": [ { "id": "...", "stdin": "...",
 *                    "timeLimitMs": 2000, "memoryLimitMb": 256,
 *                    "files": [ { "name": "in.txt", "content": "..." } ],
 *                    "collect": [ "out.txt" ] } ] }   // both optional, Java and Python only
 *   200 { "compile": { "ok": bool, "stderr": "..." },
 *         "results": [ { "id", "stdout", "stderr", "exitCode",
 *                        "timedOut": bool, "oom": bool, "timeMs": long,
 *                        "killed": true (only when killed from outside),
 *                        "files": [ { "name", "content": "..." | null } ]
 *                          (only with "collect"; null = not written) } ] }
 *   timeMs = wall-clock from process start to exit (for Java this includes
 *   JVM startup, typically a few hundred ms).
 *
 * The verdict (AC/WA/CE) is NOT computed here — the app server re-derives it
 * from these raw outcomes via its own judgeSubmission(). This service only
 * reports what the program printed and how it exited.
 *
 * Languages (2026-09-26 — "本採点のサーバー実行化"): besides Java, the judge
 * grades the languages whose day-to-day preview runs in the student's browser
 * (C / JS / TS / Python), using the SAME runtimes as the browser so a program
 * can't behave differently here than in the preview:
 *   - C: clang 16 (the browser's @wasmer/sdk clang is 16.0.0) compiling to
 *     wasm32-wasi against wasi-libc, run with Node's WASI (runner/runWasm.mjs)
 *     — same type sizes (long = 4 bytes), same libc, same -O0, same
 *     --max-memory cap.
 *   - JS / TS / Python: delegated to runner/run.mjs (Node), which uses the
 *     code shared with the browser in runner/shared/ (stdin helpers, output
 *     formatting, sucrase TS transform, Pyodide of the same version).
 * For these four languages the request's per-test timeLimitMs/memoryLimitMb
 * are ignored: the limits come from runner/shared/limits.js, read once at
 * startup, which the browser uses too.
  */
public final class Judge {

  private static final int PORT =
      Integer.parseInt(System.getenv().getOrDefault("JUDGE_PORT", "8080"));
  // How many /run requests may compile+execute at once. The app server also
  // bounds this from its side; this is the in-container backstop.
  private static final int MAX_CONCURRENT_RUNS =
      Integer.parseInt(System.getenv().getOrDefault("JUDGE_MAX_CONCURRENT", "2"));
  private static final long COMPILE_TIMEOUT_MS = 25_000;
  private static final long STUCK_COMPILE_EXIT_MS = 120_000;
  private static final int MAX_CODE_BYTES = 200_000;
  private static final int MAX_REQUEST_BYTES = 2_000_000;
  // = OUTPUT_LIMIT_BYTES / OUTPUT_TRUNCATED_MARKER in runner/shared/output.js
  // (runtimeParity.test checks both).
  private static final int MAX_STREAM_BYTES = 64 * 1024;
  private static final String TRUNCATED_MARKER = "\n...[出力が長いため以降を省略しました]";

  // Node runner (JS/TS/Python/C-wasm) and the wasm32-wasi C toolchain.
  private static final Path RUNNER_DIR =
      Path.of(System.getenv().getOrDefault("JUDGE_RUNNER_DIR", "/app/runner"));
  private static final String NODE = System.getenv().getOrDefault("JUDGE_NODE", "/usr/local/bin/node");
  private static final String CLANG =
      System.getenv().getOrDefault("JUDGE_CLANG", "/usr/lib/llvm-16/bin/clang");
  private static final String WASI_SYSROOT =
      System.getenv().getOrDefault("JUDGE_WASI_SYSROOT", "/usr");
  // First Pyodide load inside run.mjs (mirrors its PY_LOAD_TIMEOUT_MS) plus
  // process startup — added on top of the per-test limits for the overall
  // wall-clock cap on one run.mjs invocation.
  private static final long NODE_RUNNER_BASE_TIMEOUT_MS = 95_000;
  // Grace for Node startup + wasm instantiation on top of the C time limit.
  private static final long C_RUN_GRACE_MS = 300;
  // Runs of killed programs again, per request (server: judgeClient.ts, checked by runtimeParity.test).
  private static final int MAX_KILLED_RERUNS = 2;
  private static final java.util.concurrent.atomic.AtomicLong KILLED_RUNS = new java.util.concurrent.atomic.AtomicLong();

  private static SharedLimits SHARED;

  private static final Semaphore RUN_SLOTS = new Semaphore(MAX_CONCURRENT_RUNS, true);
  // Processes this service started for a job and hasn't finished with yet
  // (see startJobProcess / reapStrays). Guarded by PROCESS_LOCK, which also
  // serializes starting a process against reaping, so a process is never
  // seen between its start and its registration.
  private static final Object PROCESS_LOCK = new Object();
  private static final Set<Long> LIVE_JOB_PROCESSES = new HashSet<>();
  private static final String SANDBOX = "/app/bin/sandbox";
  private static final Path WORK_ROOT = Path.of(System.getenv().getOrDefault("JUDGE_WORK", "/work"));

  // The jobs share WORK_ROOT (a small tmpfs): one that fills it would make
  // another's compile fail, which must never look like that student's error.
  // A job's program may write this much; watchWorkSpace() stops it beyond.
  private static final long MIN_JOB_BYTES = 8L * 1024 * 1024;
  private static final long MAX_JOB_BYTES = 64L * 1024 * 1024;
  private static final long LOW_SPACE_BYTES = 8L * 1024 * 1024;
  private static final int COMPILE_TRIES = 3;
  private static final Map<Path, Process> RUNNING_PROGRAMS = new java.util.concurrent.ConcurrentHashMap<>();
  private static final Set<Path> OVER_QUOTA = java.util.concurrent.ConcurrentHashMap.newKeySet();
  private static volatile long lowSpaceAt = 0;

  private Judge() {}

  public static void main(String[] args) throws IOException, InterruptedException {
    Files.createDirectories(WORK_ROOT);
    SHARED = loadSharedLimits();
    String sandbox = checkSandbox();
    watchWorkSpace();
    HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", PORT), 0);
    server.setExecutor(Executors.newFixedThreadPool(Math.max(4, MAX_CONCURRENT_RUNS + 2)));
    server.createContext("/health", ex -> writeJson(ex, 200, "{\"ok\":true}"));
    server.createContext("/run", Judge::handleRun);
    server.start();
    System.out.println("judge listening on :" + PORT
        + " (maxConcurrent=" + MAX_CONCURRENT_RUNS + ", limits=" + serializeSharedLimits(SHARED) + ", sandbox: " + sandbox + ")");
  }

  // ---- request / response DTOs ----------------------------------------------

  // runner/shared/limits.js, as JSON (see loadSharedLimits).
  static final class SharedLimits {
    Map<String, Long> timeLimitMs;
    List<String> cFlags;
    // Java's per-test limits: { default, min, max } (JAVA_TIME_LIMIT_MS /
    // JAVA_MEMORY_LIMIT_MB). The judge uses default and max; min is the editor's.
    Map<String, Long> javaTimeLimitMs;
    Map<String, Long> javaMemoryLimitMb;
  }

  // The node runner's request (run.mjs) — tests without per-test limits.
  static final class NodeRunRequest {
    final String language;
    final String code;
    final List<NodeTest> tests;

    NodeRunRequest(String language, String code, List<NodeTest> tests) {
      this.language = language;
      this.code = code;
      this.tests = tests;
    }
  }

  static final class NodeTest {
    final String id;
    final String stdin;
    final Map<String, String> files;
    final List<String> collect;

    NodeTest(TestSpec t) {
      this.id = t.id;
      this.stdin = t.stdin != null ? t.stdin : "";
      this.files = t.files;
      this.collect = t.collect;
    }
  }

  static final class RunRequest {
    String language; // "JAVA" (default) / "C" / "JS" / "TS" / "PYTHON"
    String code;
    List<TestSpec> tests;
  }

  static final class TestSpec {
    String id;
    String stdin;
    long timeLimitMs;
    long memoryLimitMb;
    // Java, Python: written into the program's folder before the run, and the names
    // to read from it afterwards.
    Map<String, String> files = Map.of();
    List<String> collect = List.of();
  }

  static final class CompileInfo {
    final boolean ok;
    final String stderr;

    CompileInfo(boolean ok, String stderr) {
      this.ok = ok;
      this.stderr = stderr;
    }
  }

  static final class TestOutcome {
    final String id;
    final String stdout;
    final String stderr;
    final Integer exitCode;
    final boolean timedOut;
    final boolean oom;
    final long timeMs;
    // Ended by SIGKILL from outside, reruns included (runTest).
    final boolean killed;
    // TestSpec.collect's files as the program left them (null = missing).
    Map<String, String> files = new LinkedHashMap<>();

    TestOutcome(String id, String stdout, String stderr, Integer exitCode,
        boolean timedOut, boolean oom, long timeMs) {
      this(id, stdout, stderr, exitCode, timedOut, oom, timeMs, false);
    }

    TestOutcome asKilled() {
      TestOutcome o = new TestOutcome(id, stdout, stderr, exitCode, timedOut, oom, timeMs, true);
      o.files = files;
      return o;
    }

    private TestOutcome(String id, String stdout, String stderr, Integer exitCode,
        boolean timedOut, boolean oom, long timeMs, boolean killed) {
      this.id = id;
      this.stdout = stdout;
      this.stderr = stderr;
      this.exitCode = exitCode;
      this.timedOut = timedOut;
      this.oom = oom;
      this.timeMs = timeMs;
      this.killed = killed;
    }
  }

  static final class RunResponse {
    final CompileInfo compile;
    final List<TestOutcome> results;

    RunResponse(CompileInfo compile, List<TestOutcome> results) {
      this.compile = compile;
      this.results = results;
    }
  }

  // ---- /run ---------------------------------------------------------------

  private static void handleRun(HttpExchange ex) throws IOException {
    try {
      if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
        writeJson(ex, 405, "{\"error\":\"method_not_allowed\"}");
        return;
      }

      byte[] body = readBody(ex.getRequestBody());
      if (body == null) {
        writeJson(ex, 413, "{\"error\":\"request_too_large\"}");
        return;
      }

      RunRequest req;
      try {
        req = parseRunRequest(new String(body, StandardCharsets.UTF_8));
      } catch (JsonParseException e) {
        writeJson(ex, 400, "{\"error\":\"invalid_json\"}");
        return;
      }
      if (req == null || req.code == null || req.tests == null) {
        writeJson(ex, 400, "{\"error\":\"missing_fields\"}");
        return;
      }
      if (req.code.getBytes(StandardCharsets.UTF_8).length > MAX_CODE_BYTES) {
        writeJson(ex, 400, "{\"error\":\"code_too_large\"}");
        return;
      }

      if (!RUN_SLOTS.tryAcquire(30, TimeUnit.SECONDS)) {
        writeJson(ex, 503, "{\"error\":\"judge_busy\"}");
        return;
      }
      try {
        RunResponse response = compileAndRun(req);
        writeJson(ex, 200, serializeRunResponse(response));
      } finally {
        RUN_SLOTS.release();
      }
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      writeJson(ex, 503, "{\"error\":\"interrupted\"}");
    } catch (Exception e) {
      writeJson(ex, 500, "{\"error\":" + Json.quote(String.valueOf(e.getMessage())) + "}");
    }
  }

  private static String normalizeLanguage(String raw) {
    if (raw == null) return "JAVA";
    String upper = raw.trim().toUpperCase(Locale.ROOT);
    return switch (upper) {
      case "C", "JS", "TS", "PYTHON" -> upper;
      default -> "JAVA";
    };
  }

  // Reads runner/shared/limits.js through Node once at startup, so the time
  // limits, Java's per-test limits and C flags have exactly one definition
  // (shared with the browser and the app server).
  private static SharedLimits loadSharedLimits() throws IOException, InterruptedException {
    String script = "import(" + Json.quote(RUNNER_DIR.resolve("shared/limits.js").toUri().toString()) + ")"
        + ".then(m => process.stdout.write(JSON.stringify({ timeLimitMs: m.RUN_TIME_LIMIT_MS, cFlags: m.C_COMPILE_FLAGS, javaTimeLimitMs: m.JAVA_TIME_LIMIT_MS, javaMemoryLimitMb: m.JAVA_MEMORY_LIMIT_MB })))";
    Process p = new ProcessBuilder(NODE, "--input-type=module", "-e", script).redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    if (!p.waitFor(20, TimeUnit.SECONDS) || p.exitValue() != 0) {
      throw new IllegalStateException("could not read runner/shared/limits.js: " + out);
    }
    return parseSharedLimits(out);
  }

  private static RunResponse compileAndRun(RunRequest req) throws IOException, InterruptedException {
    String language = normalizeLanguage(req.language);
    Path jobDir = Files.createTempDirectory(WORK_ROOT, "job-");
    try {
      if ("JS".equals(language) || "TS".equals(language) || "PYTHON".equals(language)) {
        return runNodeRunner(jobDir, language, req);
      }
      if ("C".equals(language)) {
        Path srcDir = Files.createDirectories(jobDir.resolve("src"));
        Path mainC = srcDir.resolve("main.c");
        Files.writeString(mainC, req.code);
        Path binary = jobDir.resolve("main.wasm");

        CompileInfo compile = compileWithSpace(() -> compileC(mainC, binary, srcDir));
        if (!compile.ok) {
          return new RunResponse(compile, List.of());
        }

        List<TestOutcome> outcomes = new ArrayList<>();
        int[] reruns = {MAX_KILLED_RERUNS};
        for (TestSpec test : req.tests) {
          outcomes.add(runTest(jobDir, language, binary, test, reruns));
        }
        return new RunResponse(compile, outcomes);
      }

      Path srcDir = Files.createDirectories(jobDir.resolve("src"));
      Path classesDir = Files.createDirectories(jobDir.resolve("classes"));
      Path mainJava = srcDir.resolve("Main.java");
      Files.writeString(mainJava, req.code);

      CompileInfo compile = compileWithSpace(() -> compileJava(mainJava, classesDir));
      if (!compile.ok) {
        return new RunResponse(compile, List.of());
      }

      List<TestOutcome> outcomes = new ArrayList<>();
      int[] reruns = {MAX_KILLED_RERUNS};
      for (TestSpec test : req.tests) {
        outcomes.add(runTest(jobDir, language, classesDir, test, reruns));
      }
      return new RunResponse(compile, outcomes);
    } finally {
      OVER_QUOTA.remove(jobDir);
      deleteRecursively(jobDir);
    }
  }

  private interface Compile {
    CompileInfo run() throws IOException, InterruptedException;
  }

  // A failure while the work area is full is another job's doing: compile
  // again, then give up with a 500 (grading retries later), never a CE.
  private static CompileInfo compileWithSpace(Compile compile) throws IOException, InterruptedException {
    for (int tries = 1; ; tries++) {
      long startedAt = System.nanoTime();
      CompileInfo info = compile.run();
      if (info.ok || (lowSpaceAt < startedAt && !lowOnSpace())) return info;
      if (tries == COMPILE_TRIES) throw new IllegalStateException("the work area is full");
      Thread.sleep(500);
    }
  }

  private static boolean lowOnSpace() throws IOException {
    return Files.getFileStore(WORK_ROOT).getUsableSpace() < LOW_SPACE_BYTES;
  }

  private static void watchWorkSpace() throws IOException {
    var store = Files.getFileStore(WORK_ROOT);
    long total = store.getTotalSpace();
    long quota = Math.max(MIN_JOB_BYTES, Math.min(MAX_JOB_BYTES, total / (MAX_CONCURRENT_RUNS + 1)));
    Thread watcher = new Thread(() -> {
      while (true) {
        try {
          Thread.sleep(100);
          long usable = store.getUsableSpace();
          if (usable < LOW_SPACE_BYTES) lowSpaceAt = System.nanoTime();
          if (RUNNING_PROGRAMS.isEmpty() || total - usable < quota) continue;
          for (var e : RUNNING_PROGRAMS.entrySet()) {
            if (sizeOf(e.getKey()) < quota) continue;
            OVER_QUOTA.add(e.getKey());
            e.getValue().descendants().forEach(ProcessHandle::destroyForcibly);
            e.getValue().destroyForcibly();
          }
        } catch (InterruptedException e) {
          return;
        } catch (Exception e) {
          System.err.println("watching the work area failed: " + e);
        }
      }
    }, "work-space");
    watcher.setDaemon(true);
    watcher.start();
  }

  private static long sizeOf(Path dir) {
    long[] size = {0};
    try {
      Files.walkFileTree(dir, new java.nio.file.SimpleFileVisitor<Path>() {
        @Override
        public java.nio.file.FileVisitResult visitFile(Path f, java.nio.file.attribute.BasicFileAttributes a) {
          size[0] += a.size();
          return java.nio.file.FileVisitResult.CONTINUE;
        }

        @Override
        public java.nio.file.FileVisitResult visitFileFailed(Path f, IOException e) {
          return java.nio.file.FileVisitResult.CONTINUE; // deleted meanwhile
        }
      });
    } catch (IOException ignored) {
      // the job ended
    }
    return size[0];
  }

  // The folder a Java program runs in: empty but for the test's input files, as
  // in the browser (the classes and the JVM's temporary files lie beside it). A
  // new folder each time: whatever an earlier run did to its own stays there.
  private static Path prepareRunDir(Path jobDir, TestSpec test) throws IOException {
    Files.setPosixFilePermissions(jobDir, PosixFilePermissions.fromString("rwx------"));
    Path runDir = Files.createTempDirectory(jobDir, "run-");
    for (var f : test.files.entrySet()) {
      Path target = inside(runDir, f.getKey());
      Files.createDirectories(target.getParent());
      Files.writeString(target, f.getValue());
    }
    return runDir;
  }

  private static Path inside(Path dir, String name) {
    Path path = dir.resolve(name).normalize();
    if (!path.startsWith(dir) || path.equals(dir)) throw new IllegalArgumentException("bad file name: " + name);
    return path;
  }

  // What the program left under `name`, up to the output limit; null unless it
  // is a file. This service reads it outside the sandbox, so a link the program
  // made (to another job, to this service's files) must not be followed.
  private static String readWritten(Path runDir, String name) throws IOException {
    Path path = inside(runDir, name);
    for (Path dir = path.getParent(); !dir.equals(runDir.getParent()); dir = dir.getParent()) {
      if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null;
    }
    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return null;
    try (InputStream in = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
      byte[] bytes = in.readNBytes(MAX_STREAM_BYTES + 1);
      String text = new String(bytes, 0, Math.min(bytes.length, MAX_STREAM_BYTES), StandardCharsets.UTF_8);
      return bytes.length <= MAX_STREAM_BYTES ? text : text + TRUNCATED_MARKER;
    } catch (AccessDeniedException e) {
      return null; // the program took its own read permission away
    }
  }

  // What a program wrote is gone before the next test case, as in the browser.
  private static void removeWritten(Path jobDir) {
    Set<String> kept = Set.of("src", "classes", "main.wasm");
    try (var files = Files.list(jobDir)) {
      files.filter(p -> !kept.contains(p.getFileName().toString())).toList().forEach(Judge::deleteRecursively);
    } catch (IOException ignored) {
      // best effort
    }
  }

  private static CompileInfo compileJava(Path mainJava, Path classesDir)
      throws InterruptedException {
    JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
    if (compiler == null) {
      // The judge's fault, not the student's: a 500 makes grading retry
      // instead of storing a CE.
      throw new IllegalStateException("no system Java compiler available");
    }

    DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
    // Run the in-process compiler on a worker thread so a pathological source
    // can't wedge the request thread forever.
    final CompileInfo[] holder = new CompileInfo[1];
    final boolean[] outOfMemory = new boolean[1];
    Thread worker = new Thread(() -> {
      try (StandardJavaFileManager fm =
               compiler.getStandardFileManager(diagnostics, Locale.US, StandardCharsets.UTF_8)) {
        Iterable<? extends JavaFileObject> units =
            fm.getJavaFileObjectsFromPaths(List.of(mainJava));
        List<String> options = List.of(
            "--release", "25",
            "-encoding", "UTF-8",
            "-d", classesDir.toString());
        StringWriterSink sink = new StringWriterSink();
        boolean ok = compiler.getTask(sink, fm, diagnostics, options, null, units).call();
        StringBuilder sb = new StringBuilder();
        for (Diagnostic<? extends JavaFileObject> d : diagnostics.getDiagnostics()) {
          // On a successful compile, drop informational notes such as
          // "Recompile with -Xlint" — they're just noise to a student whose
          // code built fine.
          if (ok && d.getKind() == Diagnostic.Kind.NOTE) {
            continue;
          }
          sb.append(d.toString()).append('\n');
        }
        if (!ok) {
          sb.append(sink.toString());
        }
        holder[0] = new CompileInfo(ok, sb.toString().trim());
      } catch (OutOfMemoryError e) {
        // The judge JVM ran out of memory (shared by every request): retry.
        outOfMemory[0] = true;
      } catch (Throwable e) {
        // javac crashing on this source (e.g. StackOverflowError on a deeply
        // nested expression) is reproducible: a compile error.
        holder[0] = new CompileInfo(false, String.valueOf(e));
      }
    }, "javac");
    worker.setDaemon(true);
    worker.start();
    worker.join(COMPILE_TIMEOUT_MS);
    if (worker.isAlive()) {
      worker.interrupt(); // javac ignores it
      watchStuckCompile(worker);
      return new CompileInfo(false, "compilation timed out");
    }
    if (outOfMemory[0]) throw new IllegalStateException("judge out of memory while compiling");
    return holder[0] != null ? holder[0] : new CompileInfo(false, "compilation failed");
  }

  // A javac thread past its timeout can't be stopped (Thread.stop is gone)
  // and keeps burning a CPU. Count it as a running job (a run slot, if one is
  // free) until it ends; if it still runs after STUCK_COMPILE_EXIT_MS, exit
  // so the container restarts (restart: unless-stopped) — in-flight gradings
  // are retried by the app server.
  private static void watchStuckCompile(Thread worker) {
    boolean holdsSlot = RUN_SLOTS.tryAcquire();
    Thread watcher = new Thread(() -> {
      try {
        worker.join(STUCK_COMPILE_EXIT_MS);
        if (worker.isAlive()) {
          System.err.println("javac still running " + STUCK_COMPILE_EXIT_MS + "ms after its timeout; restarting the judge");
          System.exit(1);
        }
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      } finally {
        if (holdsSlot) RUN_SLOTS.release();
      }
    }, "javac-watch");
    watcher.setDaemon(true);
    watcher.start();
  }

  // C → wasm32-wasi with clang 16 + wasi-libc: the same target, compiler
  // major version, optimisation level (-O0, clang's default) and flags
  // (runner/shared/limits.js C_COMPILE_FLAGS: the --max-memory cap) as the
  // browser's @wasmer/sdk clang, so type sizes, libc behaviour and memory
  // limits match the preview. Diagnostics read `main.c:LINE:COL: ...`.
  private static CompileInfo compileC(Path mainC, Path binary, Path srcDir)
      throws IOException, InterruptedException {
    List<String> cmd = new ArrayList<>(List.of(
        CLANG, "--target=wasm32-wasi", "--sysroot=" + WASI_SYSROOT,
        "-o", binary.toString(),
        mainC.getFileName().toString()));
    cmd.addAll(SHARED.cFlags);
    // printf / scanf of a long double: the browser's libc has it built in.
    cmd.add("-lc-printscan-long-double");
    ProcessBuilder pb = new ProcessBuilder(sandboxed(srcDir.getParent(), cmd));
    pb.directory(srcDir.toFile());
    pb.environment().clear();
    pb.environment().put("PATH", "/usr/lib/llvm-16/bin:/usr/bin:/bin");
    pb.environment().put("TMPDIR", srcDir.getParent().toString());
    pb.environment().put("LANG", "C.UTF-8");

    Process process = startJobProcess(pb);
    try {
      process.getOutputStream().close();

      StreamDrainer outDrainer = new StreamDrainer(process.getInputStream());
      StreamDrainer errDrainer = new StreamDrainer(process.getErrorStream());
      outDrainer.start();
      errDrainer.start();

      boolean exited = process.waitFor(COMPILE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
      if (!exited) {
        process.destroyForcibly();
        process.waitFor(2, TimeUnit.SECONDS);
        return new CompileInfo(false, "compilation timed out");
      }
      outDrainer.join(1_000);
      errDrainer.join(1_000);

      String stderr = errDrainer.text();
      // Killed by a signal (e.g. the container's OOM killer: 137): the judge's
      // fault, not a compile error — a 500 makes grading retry.
      if (process.exitValue() >= 128) {
        throw new IllegalStateException("clang was killed (status " + process.exitValue() + ")");
      }
      if (process.exitValue() != 0) {
        return new CompileInfo(false, stderr.isBlank() ? "clang exited with status " + process.exitValue() : stderr);
      }
      return new CompileInfo(true, stderr.trim());
    } finally {
      finishJobProcess(process);
    }
  }

  // JS / TS / Python: one run.mjs process runs the request's tests itself
  // (with the shared per-test limits and browser-identical worker lifecycle)
  // and answers test by test. A program that takes the whole process down
  // costs its own test only: the rest runs in a new process. Ended by V8's
  // abort (134: the heap limit, the same every time) it is a runtime error;
  // ended from outside, the test is run again first, like runTest does.
  private static RunResponse runNodeRunner(Path jobDir, String language, RunRequest req)
      throws IOException, InterruptedException {
    List<NodeTest> tests = new ArrayList<>();
    for (TestSpec t : req.tests) tests.add(new NodeTest(t));
    long perTest = SHARED.timeLimitMs.getOrDefault(language, 10_000L) + 2_000;
    long deadline = System.nanoTime()
        + TimeUnit.MILLISECONDS.toNanos(NODE_RUNNER_BASE_TIMEOUT_MS + perTest * (tests.size() + MAX_KILLED_RERUNS));

    List<TestOutcome> results = new ArrayList<>();
    int reruns = MAX_KILLED_RERUNS;
    while (true) {
      RunnerReplies r = runNodeProcess(jobDir, language, req.code, tests.subList(results.size(), tests.size()), deadline);
      if (r.compile == null) throw new IllegalStateException("runner failed: " + r.stderr);
      if (!r.compile.ok) return new RunResponse(r.compile, List.of());
      results.addAll(r.results);
      if (results.size() >= tests.size()) return new RunResponse(r.compile, results);
      // Only a signal (128 + n) can be the program's doing; anything else is a
      // fault of the runner itself.
      if (r.exitCode < 128) throw new IllegalStateException("runner failed (" + r.exitCode + "): " + r.stderr);

      if (OVER_QUOTA.remove(jobDir)) {
        results.add(tooManyFiles(tests.get(results.size()).id, r.sinceLastReplyMs));
        removeWritten(jobDir);
        if (results.size() == tests.size()) return new RunResponse(r.compile, results);
        continue;
      }
      boolean aborted = r.exitCode == 134;
      System.err.println("the " + language + " runner ended with " + r.exitCode + " during a test; reruns left for this request: " + reruns);
      if (!aborted && reruns > 0) {
        reruns--;
        Thread.sleep(500);
        continue;
      }
      TestOutcome crashed = new TestOutcome(tests.get(results.size()).id, "", "メモリを使いすぎたため、プログラムが強制終了しました。",
          r.exitCode, false, false, r.sinceLastReplyMs);
      results.add(aborted ? crashed : crashed.asKilled());
      if (results.size() == tests.size()) return new RunResponse(r.compile, results);
    }
  }

  private static RunnerReplies runNodeProcess(Path jobDir, String language, String code, List<NodeTest> tests, long deadline)
      throws IOException, InterruptedException {
    ProcessBuilder pb = new ProcessBuilder(
        sandboxed(jobDir, List.of(NODE, "--no-warnings", RUNNER_DIR.resolve("run.mjs").toString())));
    pb.directory(jobDir.toFile());
    pb.environment().clear();
    pb.environment().put("PATH", "/usr/local/bin:/usr/bin:/bin");
    pb.environment().put("HOME", jobDir.toString());
    // Dates and locale-dependent text as on a student's Japanese PC, like
    // Java's pinned defaults below (runtimeParity.test).
    pb.environment().put("LANG", "ja_JP.UTF-8");
    pb.environment().put("TZ", "Asia/Tokyo");
    Process process = startJobProcess(pb);
    RUNNING_PROGRAMS.put(jobDir, process);
    try {
      byte[] input = serializeNodeRunRequest(new NodeRunRequest(language, code, tests))
          .getBytes(StandardCharsets.UTF_8);
      Thread stdinPump = new Thread(() -> {
        try (OutputStream os = process.getOutputStream()) {
          os.write(input);
        } catch (IOException ignored) {
          // runner died early; reported by the caller
        }
      }, "runner-stdin");
      stdinPump.setDaemon(true);
      stdinPump.start();

      RunnerReplies replies = new RunnerReplies(process.getInputStream());
      StreamDrainer errDrainer = new StreamDrainer(process.getErrorStream());
      replies.start();
      errDrainer.start();

      if (!process.waitFor(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) {
        process.descendants().forEach(ProcessHandle::destroyForcibly);
        process.destroyForcibly();
        process.waitFor(2, TimeUnit.SECONDS);
        throw new IllegalStateException("runner timed out");
      }
      replies.join(5_000);
      errDrainer.join(1_000);
      if (replies.isAlive()) throw new IllegalStateException("runner output did not end");
      if (replies.failure != null) throw new IllegalStateException("runner answered badly: " + replies.failure);
      replies.exitCode = process.exitValue();
      replies.sinceLastReplyMs = (System.nanoTime() - replies.lastReplyAt) / 1_000_000;
      replies.stderr = errDrainer.text();
      return replies;
    } finally {
      RUNNING_PROGRAMS.remove(jobDir);
      finishJobProcess(process);
    }
  }

  // Reads run.mjs's answers, one JSON object per line: the compile result,
  // then each test's as it finishes. An unfinished last line (the process died
  // while writing it) is dropped. The fields are read after join().
  private static final class RunnerReplies extends Thread {
    // More than one line can hold: run.mjs caps both streams, and JSON writes
    // a control character as six.
    private static final int MAX_LINE_BYTES = 4 * 1024 * 1024;

    private final InputStream in;
    CompileInfo compile;
    final List<TestOutcome> results = new ArrayList<>();
    String failure;
    int exitCode;
    String stderr;
    long lastReplyAt = System.nanoTime();
    long sinceLastReplyMs;

    RunnerReplies(InputStream in) {
      super("runner-stdout");
      this.in = in;
      setDaemon(true);
    }

    @Override
    public void run() {
      ByteArrayOutputStream line = new ByteArrayOutputStream();
      byte[] chunk = new byte[8192];
      int n;
      try {
        while ((n = in.read(chunk)) != -1) {
          if (failure != null) continue; // keep draining so the process isn't blocked
          for (int start = 0, i = 0; i <= n; i++) {
            if (i < n && chunk[i] != '\n') continue;
            line.write(chunk, start, i - start);
            start = i + 1;
            if (line.size() > MAX_LINE_BYTES) {
              failure = "a line over " + MAX_LINE_BYTES + " bytes";
              break;
            }
            if (i < n) {
              accept(line.toString(StandardCharsets.UTF_8));
              line.reset();
            }
          }
        }
      } catch (IOException ignored) {
        // stream closed / process killed
      }
    }

    private void accept(String json) {
      if (failure != null) return;
      try {
        read(json);
      } catch (RuntimeException e) {
        failure = String.valueOf(e.getMessage());
      }
    }

    private void read(String json) {
      Map<String, Object> obj = asObject(Json.parse(json), "runner reply");
      if (compile == null) {
        Map<String, Object> c = asObject(obj.get("compile"), "compile");
        compile = new CompileInfo(optBoolean(c, "ok", false), optString(c, "stderr"));
      } else {
        TestOutcome outcome = new TestOutcome(
            optString(obj, "id"),
            cap(optString(obj, "stdout")),
            cap(optString(obj, "stderr")),
            optNullableInt(obj, "exitCode"),
            optBoolean(obj, "timedOut", false),
            optBoolean(obj, "oom", false),
            optLong(obj, "timeMs", 0L));
        if (obj.get("files") != null) {
          for (Object file : asArray(obj.get("files"), "files")) {
            Map<String, Object> f = asObject(file, "files[]");
            Object content = f.get("content");
            outcome.files.put(asString(f.get("name"), "files[].name"), content == null ? null : asString(content, "files[].content"));
          }
        }
        results.add(outcome);
      }
      lastReplyAt = System.nanoTime();
    }
  }

  // This service's usual per-stream cap.
  private static String cap(String s) {
    if (s == null) return "";
    byte[] b = s.getBytes(StandardCharsets.UTF_8);
    // Cut + marked like StreamDrainer.text(), so an over-limit output stays
    // over the limit (shared/output.js isOutputOverLimit → RE).
    return b.length <= MAX_STREAM_BYTES ? s : new String(b, 0, MAX_STREAM_BYTES, StandardCharsets.UTF_8) + TRUNCATED_MARKER;
  }

  // A program that ends by SIGKILL (137) though this service didn't stop it
  // was most likely killed for the container's memory while other jobs ran:
  // the environment's fault, so it is run again. Only a few times per request
  // (the server's timeout allows for them): a program can also exit with 137
  // by itself. Still killed → the outcome stands, marked `killed`.
  private static TestOutcome runTest(Path jobDir, String language, Path artifact, TestSpec test, int[] reruns)
      throws IOException, InterruptedException {
    while (true) {
      Path runDir = "C".equals(language) ? jobDir : prepareRunDir(jobDir, test);
      TestOutcome o = runOne(jobDir, runDir, language, artifact, test);
      for (String name : test.collect) o.files.put(name, readWritten(runDir, name));
      removeWritten(jobDir);
      if (OVER_QUOTA.remove(jobDir)) return tooManyFiles(test.id, o.timeMs);
      boolean killed = o.exitCode != null && o.exitCode == 137 && !o.timedOut && !o.oom;
      if (!killed) return o;
      System.err.println("a program was killed (137), " + KILLED_RUNS.incrementAndGet()
          + " time(s) since the start; reruns left for this request: " + reruns[0]);
      if (reruns[0] == 0) return o.asKilled();
      reruns[0]--;
      Thread.sleep(500);
    }
  }

  private static TestOutcome tooManyFiles(String testId, long timeMs) {
    return new TestOutcome(testId, "", "大きすぎるファイルを作ったため、プログラムが強制終了しました。", 137, false, false, timeMs);
  }

  private static TestOutcome runOne(Path jobDir, Path runDir, String language, Path artifact, TestSpec test)
      throws IOException, InterruptedException {
    boolean isC = "C".equals(language);
    // C uses the browser's fixed limit (shared/limits.js), not the request's.
    long timeLimitMs = isC
        ? SHARED.timeLimitMs.getOrDefault("C", 10_000L)
        : clamp(test.timeLimitMs, SHARED.javaTimeLimitMs);
    long memLimitMb = clamp(test.memoryLimitMb, SHARED.javaMemoryLimitMb);
    long cpuSeconds = (timeLimitMs / 1000) + 2;
    // Every language gets the test case's stdin exactly as stored.
    String stdin = test.stdin != null ? test.stdin : "";

    // ulimit gives cheap secondary guards (file size, CPU seconds, and for C
    // also address space) on top of the wall-clock kill below; `exec`
    // replaces the shell so the timeout targets the program directly. Only
    // POSIX-portable options are used (the container's /bin/sh is dash — no
    // `ulimit -u`); fork bombs are contained by the container-level
    // pids_limit instead.
    // (C's memory cap is the wasm --max-memory, not ulimit -v: Node itself
    // needs far more address space than the program.)
    String shell = "ulimit -f 32768; ulimit -t " + cpuSeconds + "; exec \"$@\"";
    List<String> cmd = isC
        ? List.of("/bin/sh", "-c", shell, "sh", NODE, "--no-warnings",
            RUNNER_DIR.resolve("runWasm.mjs").toString(), artifact.toString())
        : List.of(
            "/bin/sh", "-c", shell, "sh",
            "java",
            "-XX:+UseSerialGC",
            "-XX:ActiveProcessorCount=1",
            "-XX:-UsePerfData",
            "-Xss16m",
            "-Xmx" + memLimitMb + "m",
            // The default locale is pinned (not left to LANG): ja_JP, as on a
            // student's Japanese PC, and the browser's Demitasse runs with the
            // same one (src/runner/javaResult.ts JAVA_LOCALE, runtimeParity.test).
            // The only place a program may write (sandbox.c).
            "-Djava.io.tmpdir=" + jobDir,
            "-Duser.language=ja",
            "-Duser.country=JP",
            "-Duser.timezone=Asia/Tokyo",
            "-cp", artifact.toString(),
            "Main");

    ProcessBuilder pb = new ProcessBuilder(sandboxed(jobDir, cmd));
    pb.directory(runDir.toFile());
    pb.environment().clear();
    pb.environment().put("PATH", "/opt/java/openjdk/bin:/usr/local/bin:/usr/bin:/bin");
    pb.environment().put("HOME", jobDir.toString());
    pb.environment().put("LANG", "C.UTF-8");

    Process process = startJobProcess(pb);
    RUNNING_PROGRAMS.put(jobDir, process);
    try {
      long startedNanos = System.nanoTime();

      Thread stdinPump = new Thread(() -> {
        try (OutputStream os = process.getOutputStream()) {
          os.write(stdin.getBytes(StandardCharsets.UTF_8));
          os.flush();
        } catch (IOException ignored) {
          // program may not consume all stdin — that's fine
        }
      }, "stdin");
      stdinPump.setDaemon(true);
      stdinPump.start();

      StreamDrainer outDrainer = new StreamDrainer(process.getInputStream());
      StreamDrainer errDrainer = new StreamDrainer(process.getErrorStream());
      outDrainer.start();
      errDrainer.start();

      boolean exited = process.waitFor(timeLimitMs + (isC ? C_RUN_GRACE_MS : 500), TimeUnit.MILLISECONDS);
      long timeMs = (System.nanoTime() - startedNanos) / 1_000_000;
      boolean timedOut = false;
      if (!exited) {
        timedOut = true;
        process.descendants().forEach(ProcessHandle::destroyForcibly);
        process.destroyForcibly();
        process.waitFor(2, TimeUnit.SECONDS);
      }

      outDrainer.join(1_000);
      errDrainer.join(1_000);

      Integer exitCode = null;
      try {
        exitCode = process.exitValue();
      } catch (IllegalThreadStateException ignored) {
        // still not dead; leave exitCode null
      }

      String stdout = outDrainer.text();
      String stderr = errDrainer.text();
      // C: no reliable OOM signal (an allocation past --max-memory just fails
      // inside the program, as in the browser) — always false. Java: -Xmx.
      boolean oom = !isC
          && (stderr.contains("OutOfMemoryError") || stderr.contains("java.lang.OutOfMemoryError"));

      return new TestOutcome(test.id, stdout, stderr, exitCode, timedOut, oom, timeMs);
    } finally {
      RUNNING_PROGRAMS.remove(jobDir);
      finishJobProcess(process);
    }
  }

  // ---- job processes ------------------------------------------------------
  //
  // Every student program runs as the same user in this one container, so a
  // process it leaves behind (e.g. a background `sleep` started from Java's
  // ProcessBuilder or JS's child_process, which outlives the program and is
  // re-parented to the container's init) could keep running into later
  // students' gradings and read their job directories. After each job
  // process ends, every process that no running job owns is killed.

  // Every process that runs or compiles a student's code starts through
  // sandbox.c: it can't signal, trace or read this service or another job,
  // write outside its own job directory, or open an IP connection.
  private static List<String> sandboxed(Path jobDir, List<String> cmd) {
    List<String> full = new ArrayList<>(List.of(SANDBOX, jobDir.toString()));
    full.addAll(cmd);
    return full;
  }

  // Refuse to start where student programs couldn't be shut off.
  private static String checkSandbox() throws IOException, InterruptedException {
    Process p = new ProcessBuilder(SANDBOX, "--check").redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8).trim();
    if (p.waitFor() != 0) throw new IllegalStateException("sandbox unavailable: " + out);
    if (out.endsWith("landlock=0")) {
      System.err.println("WARNING: this kernel has no Landlock (Linux 5.13+): programs are not kept from"
          + " other jobs' files or this service's memory");
    }
    return out;
  }

  private static Process startJobProcess(ProcessBuilder pb) throws IOException {
    synchronized (PROCESS_LOCK) {
      Process process = pb.start();
      LIVE_JOB_PROCESSES.add(process.pid());
      return process;
    }
  }

  private static void finishJobProcess(Process process) {
    // Still-attached children first (a live process tree), then anything that
    // escaped it.
    process.descendants().forEach(ProcessHandle::destroyForcibly);
    if (process.isAlive()) process.destroyForcibly();
    synchronized (PROCESS_LOCK) {
      LIVE_JOB_PROCESSES.remove(process.pid());
      int killed = reapStrays();
      if (killed > 0) System.err.println("killed " + killed + " leftover process(es) of a finished job");
    }
  }

  // Kill strays until none are left (a few rounds, for one that forks while
  // being killed; the container's pids_limit bounds how many there can be).
  // Caller holds PROCESS_LOCK.
  private static int reapStrays() {
    long self = ProcessHandle.current().pid();
    Set<Long> killed = new HashSet<>();
    for (int round = 0; round < 5; round++) {
      List<ProcessHandle> strays = ProcessHandle.allProcesses()
          .filter((h) -> h.isAlive() && isStray(h, self))
          .toList();
      if (strays.isEmpty()) break;
      for (ProcessHandle h : strays) {
        if (h.destroyForcibly()) killed.add(h.pid());
      }
      // Let them go (init reaps them) before looking again, so a dying
      // process isn't counted twice and a forked child shows up.
      for (ProcessHandle h : strays) {
        try {
          h.onExit().get(200, TimeUnit.MILLISECONDS);
        } catch (Exception ignored) {
          // still exiting; the next round sees it again if it's alive
        }
      }
    }
    return killed.size();
  }

  // A stray is a process that no running job owns:
  // - re-parented to the container's init (pid 1, `init: true`) — a job
  //   process's orphan; or
  // - a direct child of this service that isn't a live job process (when the
  //   service itself is pid 1, orphans are re-parented to it instead).
  // A process outside our tree with no visible parent (`docker exec`, e.g.
  // the healthcheck) is left alone, as are this service and its ancestors.
  static boolean isStray(ProcessHandle h, long self) {
    long pid = h.pid();
    if (pid == self || pid == 1) return false;
    ProcessHandle current = h;
    for (int depth = 0; depth < 64; depth++) {
      Optional<ProcessHandle> parent = current.parent();
      if (parent.isEmpty()) return false;
      long ppid = parent.get().pid();
      if (ppid == self) return !LIVE_JOB_PROCESSES.contains(current.pid());
      if (ppid == 1) return true;
      current = parent.get();
    }
    return false;
  }

  // ---- helpers ----------------------------------------------------------

  // `range` is a { default, min, max } from limits.js: non-positive → default,
  // capped at max.
  private static long clamp(long value, Map<String, Long> range) {
    long v = value <= 0 ? range.get("default") : value;
    return Math.min(v, range.get("max"));
  }

  private static byte[] readBody(InputStream in) throws IOException {
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] chunk = new byte[8192];
    int n;
    while ((n = in.read(chunk)) != -1) {
      buf.write(chunk, 0, n);
      if (buf.size() > MAX_REQUEST_BYTES) {
        return null;
      }
    }
    return buf.toByteArray();
  }

  private static void writeJson(HttpExchange ex, int status, String json) throws IOException {
    byte[] out = json.getBytes(StandardCharsets.UTF_8);
    ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
    ex.sendResponseHeaders(status, out.length);
    try (OutputStream os = ex.getResponseBody()) {
      os.write(out);
    }
  }

  // Best effort (a container restart clears the tmpfs anyway). A program may
  // have taken a folder's permissions away: they are given back first.
  private static void deleteRecursively(Path path) {
    try {
      if (Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
        Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rwx------"));
        List<Path> children;
        try (var list = Files.list(path)) {
          children = list.toList();
        }
        children.forEach(Judge::deleteRecursively);
      }
      Files.deleteIfExists(path);
    } catch (IOException ignored) {
      // see above
    }
  }

  /** Reads a process stream fully (up to a cap) on its own thread. */
  private static final class StreamDrainer extends Thread {
    private final InputStream in;
    private final int maxBytes;
    private final ByteArrayOutputStream buf = new ByteArrayOutputStream();
    private volatile boolean truncated = false;

    StreamDrainer(InputStream in) {
      this(in, MAX_STREAM_BYTES);
    }

    StreamDrainer(InputStream in, int maxBytes) {
      this.in = in;
      this.maxBytes = maxBytes;
      setDaemon(true);
    }

    @Override
    public void run() {
      byte[] chunk = new byte[8192];
      int n;
      try {
        while ((n = in.read(chunk)) != -1) {
          int room = maxBytes - buf.size();
          if (room <= 0) {
            truncated = true;
            // keep draining so the process isn't blocked on a full pipe
            continue;
          }
          buf.write(chunk, 0, Math.min(n, room));
          if (n > room) {
            truncated = true;
          }
        }
      } catch (IOException ignored) {
        // stream closed / process killed
      }
    }

    String text() {
      String s = buf.toString(StandardCharsets.UTF_8);
      return truncated ? s + TRUNCATED_MARKER : s;
    }
  }

  /** java.io.Writer sink backed by a StringBuilder (avoids importing StringWriter twice). */
  private static final class StringWriterSink extends java.io.Writer {
    private final StringBuilder sb = new StringBuilder();

    @Override
    public void write(char[] cbuf, int off, int len) {
      sb.append(cbuf, off, len);
    }

    @Override
    public void flush() {}

    @Override
    public void close() {}

    @Override
    public String toString() {
      return sb.toString();
    }
  }

  // ---- JSON DTO mapping ---------------------------------------------------

  static RunRequest parseRunRequest(String json) {
    if (json == null || json.isBlank()) {
      return null;
    }
    Object parsed = Json.parse(json);
    if (parsed == null) {
      return null;
    }
    Map<String, Object> obj = asObject(parsed, "request");
    RunRequest req = new RunRequest();
    req.language = optString(obj, "language");
    req.code = optString(obj, "code");
    Object testsRaw = obj.get("tests");
    if (testsRaw != null) {
      List<Object> arr = asArray(testsRaw, "tests");
      req.tests = new ArrayList<>(arr.size());
      for (Object item : arr) {
        Map<String, Object> t = asObject(item, "tests[]");
        TestSpec spec = new TestSpec();
        spec.id = optString(t, "id");
        spec.stdin = optString(t, "stdin");
        spec.timeLimitMs = optLong(t, "timeLimitMs", 0L);
        spec.memoryLimitMb = optLong(t, "memoryLimitMb", 0L);
        if (t.get("files") != null) {
          spec.files = new LinkedHashMap<>();
          for (Object file : asArray(t.get("files"), "files")) {
            Map<String, Object> f = asObject(file, "files[]");
            spec.files.put(asString(f.get("name"), "files[].name"), asString(f.get("content"), "files[].content"));
          }
        }
        if (t.get("collect") != null) {
          spec.collect = asArray(t.get("collect"), "collect").stream().map(n -> asString(n, "collect[]")).toList();
        }
        req.tests.add(spec);
      }
    }
    return req;
  }

  static SharedLimits parseSharedLimits(String json) {
    Map<String, Object> obj = asObject(Json.parse(json), "sharedLimits");
    SharedLimits limits = new SharedLimits();
    Map<String, Object> tmObj = asObject(obj.get("timeLimitMs"), "timeLimitMs");
    limits.timeLimitMs = new LinkedHashMap<>();
    for (Map.Entry<String, Object> entry : tmObj.entrySet()) {
      limits.timeLimitMs.put(entry.getKey(), asLong(entry.getValue(), "timeLimitMs." + entry.getKey()));
    }
    limits.javaTimeLimitMs = parseLimitRange(obj.get("javaTimeLimitMs"), "javaTimeLimitMs");
    limits.javaMemoryLimitMb = parseLimitRange(obj.get("javaMemoryLimitMb"), "javaMemoryLimitMb");
    List<Object> flagsArr = asArray(obj.get("cFlags"), "cFlags");
    limits.cFlags = new ArrayList<>(flagsArr.size());
    for (Object flag : flagsArr) {
      limits.cFlags.add(asString(flag, "cFlags[]"));
    }
    return limits;
  }

  private static Map<String, Long> parseLimitRange(Object value, String field) {
    Map<String, Object> obj = asObject(value, field);
    Map<String, Long> range = new LinkedHashMap<>();
    for (String key : List.of("default", "min", "max")) {
      range.put(key, asLong(obj.get(key), field + "." + key));
    }
    return range;
  }

  static String serializeSharedLimits(SharedLimits limits) {
    if (limits == null) {
      return "null";
    }
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("timeLimitMs", limits.timeLimitMs);
    m.put("cFlags", limits.cFlags);
    m.put("javaTimeLimitMs", limits.javaTimeLimitMs);
    m.put("javaMemoryLimitMb", limits.javaMemoryLimitMb);
    return Json.stringify(m);
  }

  static String serializeNodeRunRequest(NodeRunRequest req) {
    List<Map<String, Object>> tests = new ArrayList<>(req.tests.size());
    for (NodeTest t : req.tests) {
      Map<String, Object> tm = new LinkedHashMap<>();
      tm.put("id", t.id);
      tm.put("stdin", t.stdin);
      if (!t.files.isEmpty()) tm.put("files", filesJson(t.files));
      if (!t.collect.isEmpty()) tm.put("collect", t.collect);
      tests.add(tm);
    }
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("language", req.language);
    m.put("code", req.code);
    m.put("tests", tests);
    return Json.stringify(m);
  }

  private static List<Map<String, Object>> filesJson(Map<String, String> files) {
    List<Map<String, Object>> list = new ArrayList<>();
    files.forEach((name, content) -> {
      Map<String, Object> m = new LinkedHashMap<>();
      m.put("name", name);
      m.put("content", content);
      list.add(m);
    });
    return list;
  }

  static String serializeRunResponse(RunResponse resp) {
    Map<String, Object> compileMap = new LinkedHashMap<>();
    compileMap.put("ok", resp.compile.ok);
    compileMap.put("stderr", resp.compile.stderr);

    List<Map<String, Object>> results = new ArrayList<>(resp.results.size());
    for (TestOutcome o : resp.results) {
      Map<String, Object> om = new LinkedHashMap<>();
      om.put("id", o.id);
      om.put("stdout", o.stdout);
      om.put("stderr", o.stderr);
      om.put("exitCode", o.exitCode);
      om.put("timedOut", o.timedOut);
      om.put("oom", o.oom);
      om.put("timeMs", o.timeMs);
      if (o.killed) om.put("killed", true);
      if (!o.files.isEmpty()) om.put("files", filesJson(o.files));
      results.add(om);
    }

    Map<String, Object> m = new LinkedHashMap<>();
    m.put("compile", compileMap);
    m.put("results", results);
    return Json.stringify(m);
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> asObject(Object value, String field) {
    if (value instanceof Map<?, ?> m) {
      return (Map<String, Object>) m;
    }
    throw new JsonParseException("Expected object for " + field);
  }

  @SuppressWarnings("unchecked")
  private static List<Object> asArray(Object value, String field) {
    if (value instanceof List<?> l) {
      return (List<Object>) l;
    }
    throw new JsonParseException("Expected array for " + field);
  }

  private static String asString(Object value, String field) {
    if (value instanceof String s) {
      return s;
    }
    throw new JsonParseException("Expected string for " + field);
  }

  private static String optString(Map<String, Object> obj, String key) {
    Object v = obj.get(key);
    if (v == null) {
      return null;
    }
    return asString(v, key);
  }

  private static long asLong(Object value, String field) {
    if (value instanceof Long l) {
      return l;
    }
    if (value instanceof Double d) {
      long l = d.longValue();
      if (d == (double) l) {
        return l;
      }
    }
    throw new JsonParseException("Expected integer for " + field);
  }

  private static long optLong(Map<String, Object> obj, String key, long defaultValue) {
    Object v = obj.get(key);
    if (v == null) {
      return defaultValue;
    }
    return asLong(v, key);
  }

  private static Integer optNullableInt(Map<String, Object> obj, String key) {
    Object v = obj.get(key);
    if (v == null) {
      return null;
    }
    long l = asLong(v, key);
    if (l < Integer.MIN_VALUE || l > Integer.MAX_VALUE) {
      throw new JsonParseException("Integer out of range for " + key);
    }
    return (int) l;
  }

  private static boolean optBoolean(Map<String, Object> obj, String key, boolean defaultValue) {
    Object v = obj.get(key);
    if (v == null) {
      return defaultValue;
    }
    if (v instanceof Boolean b) {
      return b;
    }
    throw new JsonParseException("Expected boolean for " + key);
  }

  // ---- Minimal RFC 8259 JSON parser & serializer --------------------------

  static final class JsonParseException extends RuntimeException {
    JsonParseException(String message) {
      super(message);
    }
  }

  static final class Json {
    private static final int MAX_DEPTH = 64;
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private final String src;
    private final int len;
    private int pos;

    private Json(String src) {
      this.src = src;
      this.len = src.length();
    }

    static Object parse(String input) {
      if (input == null) {
        throw new JsonParseException("Input is null");
      }
      Json parser = new Json(input);
      parser.skipWs();
      Object value = parser.parseValue(0);
      parser.skipWs();
      if (parser.pos != parser.len) {
        throw new JsonParseException("Unexpected trailing content at index " + parser.pos);
      }
      return value;
    }

    static String quote(String s) {
      if (s == null) {
        return "null";
      }
      StringBuilder sb = new StringBuilder(s.length() + 2);
      appendQuoted(sb, s);
      return sb.toString();
    }

    static String stringify(Object value) {
      StringBuilder sb = new StringBuilder();
      appendValue(sb, value);
      return sb.toString();
    }

    private Object parseValue(int depth) {
      if (depth > MAX_DEPTH) {
        throw new JsonParseException("Maximum JSON nesting depth exceeded");
      }
      if (pos >= len) {
        throw new JsonParseException("Unexpected end of JSON input");
      }
      char c = src.charAt(pos);
      return switch (c) {
        case '{' -> parseObject(depth + 1);
        case '[' -> parseArray(depth + 1);
        case '"' -> parseString();
        case 't' -> parseLiteral("true", Boolean.TRUE);
        case 'f' -> parseLiteral("false", Boolean.FALSE);
        case 'n' -> parseLiteral("null", null);
        default -> {
          if (c == '-' || (c >= '0' && c <= '9')) {
            yield parseNumber();
          }
          throw new JsonParseException("Unexpected character '" + c + "' at index " + pos);
        }
      };
    }

    private Map<String, Object> parseObject(int depth) {
      pos++; // '{'
      skipWs();
      Map<String, Object> map = new LinkedHashMap<>();
      if (pos < len && src.charAt(pos) == '}') {
        pos++;
        return map;
      }
      while (true) {
        skipWs();
        if (pos >= len || src.charAt(pos) != '"') {
          throw new JsonParseException("Expected object key string at index " + pos);
        }
        String key = parseString();
        skipWs();
        if (pos >= len || src.charAt(pos) != ':') {
          throw new JsonParseException("Expected ':' after object key at index " + pos);
        }
        pos++; // ':'
        skipWs();
        Object value = parseValue(depth);
        map.put(key, value);
        skipWs();
        if (pos >= len) {
          throw new JsonParseException("Unterminated object");
        }
        char next = src.charAt(pos);
        if (next == ',') {
          pos++;
        } else if (next == '}') {
          pos++;
          return map;
        } else {
          throw new JsonParseException("Expected ',' or '}' in object at index " + pos);
        }
      }
    }

    private List<Object> parseArray(int depth) {
      pos++; // '['
      skipWs();
      List<Object> list = new ArrayList<>();
      if (pos < len && src.charAt(pos) == ']') {
        pos++;
        return list;
      }
      while (true) {
        skipWs();
        list.add(parseValue(depth));
        skipWs();
        if (pos >= len) {
          throw new JsonParseException("Unterminated array");
        }
        char next = src.charAt(pos);
        if (next == ',') {
          pos++;
        } else if (next == ']') {
          pos++;
          return list;
        } else {
          throw new JsonParseException("Expected ',' or ']' in array at index " + pos);
        }
      }
    }

    private String parseString() {
      pos++; // opening '"'
      StringBuilder sb = new StringBuilder();
      while (pos < len) {
        char c = src.charAt(pos++);
        if (c == '"') {
          return sb.toString();
        }
        if (c < 0x20) {
          throw new JsonParseException("Unescaped control character in string at index " + (pos - 1));
        }
        if (c == '\\') {
          if (pos >= len) {
            throw new JsonParseException("Unterminated escape sequence");
          }
          char esc = src.charAt(pos++);
          switch (esc) {
            case '"' -> sb.append('"');
            case '\\' -> sb.append('\\');
            case '/' -> sb.append('/');
            case 'b' -> sb.append('\b');
            case 'f' -> sb.append('\f');
            case 'n' -> sb.append('\n');
            case 'r' -> sb.append('\r');
            case 't' -> sb.append('\t');
            case 'u' -> sb.append((char) parseHex4());
            default -> throw new JsonParseException("Invalid escape '\\" + esc + "' at index " + (pos - 1));
          }
        } else {
          sb.append(c);
        }
      }
      throw new JsonParseException("Unterminated string");
    }

    private int parseHex4() {
      if (pos + 4 > len) {
        throw new JsonParseException("Incomplete \\uXXXX escape at index " + pos);
      }
      int codeUnit = 0;
      for (int i = 0; i < 4; i++) {
        char ch = src.charAt(pos++);
        int digit = Character.digit(ch, 16);
        if (digit < 0) {
          throw new JsonParseException("Invalid hex digit '" + ch + "' in \\uXXXX escape");
        }
        codeUnit = (codeUnit << 4) | digit;
      }
      return codeUnit;
    }

    private Object parseLiteral(String literal, Object value) {
      if (!src.startsWith(literal, pos)) {
        throw new JsonParseException("Unexpected token at index " + pos);
      }
      pos += literal.length();
      return value;
    }

    private Number parseNumber() {
      int start = pos;
      if (src.charAt(pos) == '-') {
        pos++;
        if (pos >= len) {
          throw new JsonParseException("Invalid number at index " + start);
        }
      }
      char first = src.charAt(pos);
      if (first == '0') {
        pos++;
        if (pos < len && isDigit(src.charAt(pos))) {
          throw new JsonParseException("Leading zero in number at index " + start);
        }
      } else if (first >= '1' && first <= '9') {
        pos++;
        while (pos < len && isDigit(src.charAt(pos))) {
          pos++;
        }
      } else {
        throw new JsonParseException("Invalid number at index " + start);
      }

      boolean isFloat = false;
      if (pos < len && src.charAt(pos) == '.') {
        isFloat = true;
        pos++;
        if (pos >= len || !isDigit(src.charAt(pos))) {
          throw new JsonParseException("Invalid fractional number at index " + start);
        }
        while (pos < len && isDigit(src.charAt(pos))) {
          pos++;
        }
      }
      if (pos < len && (src.charAt(pos) == 'e' || src.charAt(pos) == 'E')) {
        isFloat = true;
        pos++;
        if (pos < len && (src.charAt(pos) == '+' || src.charAt(pos) == '-')) {
          pos++;
        }
        if (pos >= len || !isDigit(src.charAt(pos))) {
          throw new JsonParseException("Invalid exponent in number at index " + start);
        }
        while (pos < len && isDigit(src.charAt(pos))) {
          pos++;
        }
      }

      String raw = src.substring(start, pos);
      try {
        if (!isFloat) {
          try {
            return Long.parseLong(raw);
          } catch (NumberFormatException ignored) {
            // Fall through to Double for very large integers.
          }
        }
        double d = Double.parseDouble(raw);
        if (Double.isNaN(d) || Double.isInfinite(d)) {
          throw new JsonParseException("Number out of range: " + raw);
        }
        return d;
      } catch (NumberFormatException e) {
        throw new JsonParseException("Invalid number: " + raw);
      }
    }

    private static boolean isDigit(char c) {
      return c >= '0' && c <= '9';
    }

    private void skipWs() {
      while (pos < len) {
        char c = src.charAt(pos);
        if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
          pos++;
        } else {
          break;
        }
      }
    }

    private static void appendValue(StringBuilder sb, Object value) {
      if (value == null) {
        sb.append("null");
      } else if (value instanceof String s) {
        appendQuoted(sb, s);
      } else if (value instanceof Boolean b) {
        sb.append(b ? "true" : "false");
      } else if (value instanceof Number n) {
        if (n instanceof Double d && (d.isNaN() || d.isInfinite())) {
          throw new IllegalArgumentException("Non-finite double cannot be serialized to JSON");
        }
        if (n instanceof Float f && (f.isNaN() || f.isInfinite())) {
          throw new IllegalArgumentException("Non-finite float cannot be serialized to JSON");
        }
        sb.append(n);
      } else if (value instanceof Map<?, ?> m) {
        sb.append('{');
        boolean first = true;
        for (Map.Entry<?, ?> entry : m.entrySet()) {
          if (!first) {
            sb.append(',');
          }
          first = false;
          appendQuoted(sb, String.valueOf(entry.getKey()));
          sb.append(':');
          appendValue(sb, entry.getValue());
        }
        sb.append('}');
      } else if (value instanceof List<?> l) {
        sb.append('[');
        for (int i = 0; i < l.size(); i++) {
          if (i > 0) {
            sb.append(',');
          }
          appendValue(sb, l.get(i));
        }
        sb.append(']');
      } else {
        throw new IllegalArgumentException("Unsupported JSON value type: " + value.getClass().getName());
      }
    }

    private static void appendQuoted(StringBuilder sb, String s) {
      sb.append('"');
      for (int i = 0; i < s.length(); i++) {
        char c = s.charAt(i);
        switch (c) {
          case '"' -> sb.append("\\\"");
          case '\\' -> sb.append("\\\\");
          case '\b' -> sb.append("\\b");
          case '\f' -> sb.append("\\f");
          case '\n' -> sb.append("\\n");
          case '\r' -> sb.append("\\r");
          case '\t' -> sb.append("\\t");
          default -> {
            if (c < 0x20) {
              sb.append("\\u00");
              sb.append(HEX[(c >> 4) & 0xF]);
              sb.append(HEX[c & 0xF]);
            } else {
              sb.append(c);
            }
          }
        }
      }
      sb.append('"');
    }
  }
}
