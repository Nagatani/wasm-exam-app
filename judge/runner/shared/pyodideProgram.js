// The Python half of the shared runner: given an already-loaded Pyodide
// instance (browser: py.worker.ts from the CDN; judge: Node + the pyodide npm
// package of the same version), check or run one program. Both sides call
// exactly these functions, so stdin handling, the fresh-globals exec, the
// traceback → stderr / ok=false mapping and MemoryError → oom are identical.

import { PYTHON_MEMORY_LIMIT_BYTES } from './limits.js';
import { OUTPUT_LIMIT_BYTES, producedFile } from './output.js';

// The folder a program runs in, and the other one it may write to.
const HOME = '/home/pyodide';
const TMP = '/tmp';

// The interpreter's environment (the judge's is baked into its snapshot). A
// fixed hash seed: the order a set of strings prints in would otherwise change
// with every load, so a program could be right in the preview and wrong in
// grading.
export const PYTHON_ENV = { PYTHONHASHSEED: '0', LANG: 'ja_JP.UTF-8' };

// Call before loading Pyodide, in the worker that hosts it: its heap then grows
// no further than PYTHON_MEMORY_LIMIT_BYTES. Pyodide has no setting for this;
// a refused grow is what it already handles at wasm's own limit (malloc fails
// → MemoryError).
export function limitPythonMemory() {
  const { grow } = WebAssembly.Memory.prototype;
  WebAssembly.Memory.prototype.grow = function (pages) {
    if (this.buffer.byteLength + pages * 65_536 > PYTHON_MEMORY_LIMIT_BYTES) {
      throw new RangeError('memory limit');
    }
    return grow.call(this, pages);
  };
}

// Redirects stdin/stdout/stderr, runs the student program in a fresh global
// namespace, and reports (ok, stdout, stderr, oom) — a traceback goes to
// stderr and flips ok to false, matching how the C/JS runners report a
// runtime error, and so does sys.exit() with a non-zero / message status;
// MemoryError additionally sets oom (→ MLE).
//
// The program is compiled as "main.py" and its lines are put in linecache, so
// a traceback shows each frame's source line (and Python's ~~~^^^ markers)
// like running `python main.py`; the template's own frame is left out
// (tb_next), so every frame shown is the student's.
//
// The interpreter is reused for the next test case (and, in the browser, the
// next program), so what one run leaves behind goes first: its files and working
// directory (resetFiles), the modules imported from such files, and what it
// changed of the interpreter: the recursion and integer-digit limits, the
// built-in names and decimal's context.
const RUN_TEMPLATE = `
try:
    # First, since even \`import\` goes through the built-in names.
    __bd__.update(__b0__)
    for __name0__ in [n for n in __bd__ if n not in __b0__]:
        del __bd__[__name0__]
except NameError:
    import builtins
    __bd__ = builtins.__dict__
    __b0__ = __bd__.copy()
import sys, io, gc, atexit, importlib, traceback, linecache
class __Buffer__(io.BytesIO):
    # A program may close its stdout; what it printed still counts.
    def close(self):
        pass
def __text__(buffer):
    return io.TextIOWrapper(buffer, encoding="utf-8", errors="surrogatepass", newline="\\n")
def __printed__(stream):
    try:
        stream.flush()
    except ValueError:
        pass  # closed
    data = stream.buffer.getvalue()
    try:
        return data.decode("utf-8", "surrogatepass")
    except UnicodeDecodeError:
        return data.decode("utf-8", "replace")
def __clean__():
    for name, module in list(sys.modules.items()):
        if str(getattr(module, "__file__", None)).startswith(("${HOME}/", "${TMP}/")):
            del sys.modules[name]
    importlib.invalidate_caches()
    sys.setrecursionlimit(1000)
    sys.set_int_max_str_digits(sys.int_info.default_max_str_digits)
    d = sys.modules.get("decimal")
    if d:
        d.setcontext(d.Context(
            prec=28, rounding="ROUND_HALF_EVEN", Emin=-999999, Emax=999999, capitals=1, clamp=0,
            flags=[], traps=[d.InvalidOperation, d.DivisionByZero, d.Overflow]))
__clean__()
atexit._clear()
__ns__ = {"__name__": "__main__"}
__out__, __err__ = __text__(__Buffer__()), __text__(__Buffer__())
__saved__ = (sys.stdin, sys.stdout, sys.stderr)
sys.stdin, sys.stdout, sys.stderr = __text__(io.BufferedReader(io.BytesIO(__stdin__.encode("utf-8", "surrogatepass")))), __out__, __err__
linecache.cache["main.py"] = (len(__src__), None, __src__.splitlines(True), "main.py")
__ok__ = True
__oom__ = False
# Freed on a MemoryError: reporting it needs memory, too.
__reserve__ = bytearray(4_000_000)
def __finish__():
    # What CPython does at exit, while the output is still collected: atexit's
    # functions, then the program's names, private ones first (\`__del__\`).
    try:
        atexit._run_exitfuncs()
    except BaseException:
        pass
    names = [n for n in __ns__ if n != "__builtins__"]
    for name in [n for n in names if n[:1] == "_"] + [n for n in names if n[:1] != "_"]:
        __ns__[name] = None
    __ns__.clear()
    gc.collect()
def __report__(e):
    traceback.print_exception(type(e), e, e.__traceback__.tb_next if e.__traceback__ else None, file=__err__)
try:
    exec(compile(__src__, "main.py", "exec"), __ns__)
except SystemExit as __e__:
    # Like CPython's exit status: None / 0 is success; any other int, or a
    # message (printed to stderr), is a failure — a runtime error, as a
    # non-zero exit is in the C / Java / JS runners.
    __code__ = __e__.code
    if __code__ is not None and __code__ != 0:
        __ok__ = False
        if not isinstance(__code__, int):
            print(__code__, file=__err__)
except MemoryError as __e__:
    __reserve__ = None
    __ok__ = False
    __oom__ = True
    __report__(__e__)
except BaseException as __e__:
    __ok__ = False
    __report__(__e__)
finally:
    __reserve__ = None
    try:
        __finish__()
    except BaseException as __e__:
        __ok__ = False
        __oom__ = __oom__ or isinstance(__e__, MemoryError)
        __report__(__e__)
    sys.stdin, sys.stdout, sys.stderr = __saved__
__result__ = [__ok__, __printed__(__out__), __printed__(__err__), __oom__]
`;

// Syntax check only (a SyntaxError here is reported as a compile error), in
// the form Python prints it: `File "main.py", line N`, the line with a caret,
// then `SyntaxError: …` — without the Pyodide frames around the check.
const CHECK_TEMPLATE = `
import traceback
try:
    compile(__src__, "main.py", "exec")
    __syntax_error__ = ""
except Exception as __e__:
    __syntax_error__ = "".join(traceback.format_exception_only(type(__e__), __e__))
`;

export function checkPythonSyntax(py, source) {
  py.globals.set('__src__', source ?? '');
  try {
    py.runPython(CHECK_TEMPLATE);
    const error = String(py.globals.get('__syntax_error__') ?? '');
    return { ok: error === '', error };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  } finally {
    py.globals.delete('__src__');
    if (py.globals.has('__syntax_error__')) py.globals.delete('__syntax_error__');
  }
}

const entries = (FS, folder) => FS.readdir(folder).filter((name) => name !== '.' && name !== '..');

function emptyFolder(FS, folder) {
  // A program may have taken its folders' permissions away.
  FS.chmod(folder, 0o777);
  for (const name of entries(FS, folder)) {
    const path = `${folder}/${name}`;
    if (FS.isDir(FS.lstat(path).mode)) {
      emptyFolder(FS, path);
      FS.rmdir(path);
    } else {
      FS.unlink(path);
    }
  }
}

// Only the test case's input files (shared/taskFiles.js), in the folder the
// program starts in.
function resetFiles(FS, files) {
  for (const folder of [HOME, TMP]) {
    FS.mkdirTree(folder);
    emptyFolder(FS, folder);
  }
  for (const { name, content } of files) {
    const path = `${HOME}/${name}`;
    FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
    FS.writeFile(path, content);
  }
  FS.chdir(HOME);
}

/**
 * The files the last program left, like a DemitasseSession's: names relative
 * to its folder, or absolute ones for /tmp. They are there until the next run.
 */
export function pythonFiles({ FS }) {
  const list = (folder, prefix) =>
    entries(FS, folder).flatMap((name) => {
      const { mode } = FS.lstat(`${folder}/${name}`);
      if (FS.isDir(mode)) return list(`${folder}/${name}`, `${prefix}${name}/`);
      return FS.isFile(mode) ? [`${prefix}${name}`] : [];
    });
  return {
    file_names() {
      try {
        return [...list(HOME, ''), ...list(TMP, `${TMP}/`)].sort();
      } catch {
        return []; // a folder the program made unreadable
      }
    },
    // undefined when there is no such (readable) file. `max`: only the start.
    read_file(name, max = Infinity) {
      const path = name.startsWith('/') ? name : `${HOME}/${name}`;
      try {
        const { mode, size } = FS.stat(path);
        if (!FS.isFile(mode)) return undefined;
        const bytes = new Uint8Array(Math.min(size, max));
        const stream = FS.open(path, 'r');
        FS.read(stream, bytes, 0, bytes.length, 0);
        FS.close(stream);
        return bytes;
      } catch {
        return undefined;
      }
    },
  };
}

// `files`: the input files, { name, content }; `collect`: the names of the
// files to read back once the program has ended (`produced`).
export function runPythonProgram(py, source, stdin, files = [], collect = []) {
  resetFiles(py.FS, files);
  py.globals.set('__src__', source ?? '');
  const input = typeof stdin === 'string' ? stdin : '';
  py.globals.set('__stdin__', input);
  // The same input on file descriptor 0, for open(0) and os.read(0, …).
  let rest = input;
  py.setStdin({
    stdin: () => {
      const chunk = rest;
      rest = '';
      return chunk === '' ? null : chunk;
    },
  });
  try {
    py.runPython(RUN_TEMPLATE);
    const proxy = py.globals.get('__result__');
    const [ok, stdout, stderr, oom] = proxy.toJs();
    proxy.destroy();
    const left = pythonFiles(py);
    const produced = collect.map((name) => producedFile(name, left.read_file(name, OUTPUT_LIMIT_BYTES + 4)));
    return { ok, stdout, stderr, oom, produced };
  } finally {
    py.globals.delete('__src__');
    py.globals.delete('__stdin__');
  }
}
