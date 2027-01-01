// The files of ONE JavaScript / TypeScript run, all in memory, and the `fs`
// object the program reads and writes them with: the synchronous functions of
// Node.js's `fs` that a course needs, with the same names, arguments and
// errors. The judge uses this too, never Node's own `fs`, so both sides agree
// and a program can't reach a real file.
//
// The program's folder is the root: `data.txt`, `./data.txt` and `/data.txt`
// are the same file.

/** What all files together may hold: a loop that never stops writing ends with ENOSPC. */
export const MAX_FILE_SYSTEM_BYTES = 16 * 1024 * 1024;

const MESSAGES = {
  ENOENT: 'no such file or directory',
  EEXIST: 'file already exists',
  EISDIR: 'illegal operation on a directory',
  ENOTDIR: 'not a directory',
  ENOTEMPTY: 'directory not empty',
  EINVAL: 'invalid argument',
  ENOSPC: 'no space left on device',
};

function failure(code, syscall, path, dest) {
  const at = path === undefined ? '' : ` '${path}'`;
  const to = dest === undefined ? '' : ` -> '${dest}'`;
  return Object.assign(new Error(`${code}: ${MESSAGES[code]}, ${syscall}${at}${to}`), { code, syscall, path, ...(dest !== undefined && { dest }) });
}

const encoder = new TextEncoder();
const decode = (bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

function checkEncoding(encoding) {
  if (encoding === undefined || encoding === null) return null;
  if (/^utf-?8$/i.test(String(encoding))) return 'utf8';
  throw new TypeError(`文字コード '${String(encoding)}' は使えません。'utf8' を指定してください。`);
}

// What readFileSync() gives without an encoding. Like Node's Buffer, it turns
// into its text, not into a list of numbers.
class FileBytes extends Uint8Array {
  static get [Symbol.species]() {
    return Uint8Array;
  }
  toString(encoding) {
    checkEncoding(encoding);
    return decode(this);
  }
}

const settings = (options) => (typeof options === 'string' ? { encoding: options } : (options ?? {}));

/** `given`: the input files, { name, content }. */
export function createJsFiles(given = []) {
  // Path from the root without a leading slash → a folder (null) or a file,
  // whose buffer grows by doubling: appending line by line stays cheap.
  const nodes = new Map([['', null]]);
  let used = 0;

  const resolve = (path) => {
    if (typeof path !== 'string') throw new TypeError(`ファイル名は文字列で指定してください（${typeof path} が渡されました）。`);
    const parts = [];
    for (const part of path.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '' && part !== '.') parts.push(part);
    }
    return parts.join('/');
  };
  const parentOf = (key) => key.slice(0, Math.max(key.lastIndexOf('/'), 0));
  const isFolder = (key) => nodes.get(key) === null;
  const inside = (key) => {
    const prefix = key === '' ? '' : `${key}/`;
    return [...nodes.keys()].filter((k) => k !== '' && k !== key && k.startsWith(prefix));
  };
  // The node's key, for an operation on something that must be there.
  const existing = (path, syscall, dest) => {
    const key = resolve(path);
    if (path === '' || !nodes.has(key)) throw failure('ENOENT', syscall, path, dest);
    return key;
  };
  // The key where something may be made: its folder is there.
  const place = (path, syscall, from) => {
    const key = resolve(path);
    const named = from === undefined ? [path] : [from, path];
    const parent = parentOf(key);
    if (path === '' || !nodes.has(parent)) throw failure('ENOENT', syscall, ...named);
    if (!isFolder(parent)) throw failure('ENOTDIR', syscall, ...named);
    return key;
  };
  const contentOf = (file) => file.buffer.subarray(0, file.size);
  const removeNode = (key) => {
    used -= nodes.get(key)?.size ?? 0;
    nodes.delete(key);
  };

  const toBytes = (data) => {
    if (typeof data === 'string') return encoder.encode(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new TypeError(`ファイルに書く内容は文字列で指定してください（${data === null ? 'null' : typeof data} が渡されました）。`);
  };
  const store = (path, data, options, defaultFlag) => {
    const { encoding, flag = defaultFlag } = settings(options);
    checkEncoding(encoding);
    if (!['w', 'a', 'wx', 'ax'].includes(flag)) throw new TypeError(`flag '${String(flag)}' は使えません。`);
    const bytes = toBytes(data);
    const key = place(path, 'open');
    if (isFolder(key)) throw failure('EISDIR', 'open', path);
    if (flag.endsWith('x') && nodes.has(key)) throw failure('EEXIST', 'open', path);
    let file = nodes.get(key);
    if (!file) {
      file = { buffer: new Uint8Array(0), size: 0 };
      nodes.set(key, file);
    }
    const start = flag.startsWith('a') ? file.size : 0;
    const size = start + bytes.length;
    if (used - file.size + size > MAX_FILE_SYSTEM_BYTES) throw failure('ENOSPC', 'write');
    if (size > file.buffer.length) {
      const grown = new Uint8Array(start === 0 ? size : Math.max(size, file.buffer.length * 2));
      grown.set(file.buffer.subarray(0, start));
      file.buffer = grown;
    }
    file.buffer.set(bytes, start);
    used += size - file.size;
    file.size = size;
  };

  const fs = {
    readFileSync(path, options) {
      const encoding = checkEncoding(settings(options).encoding);
      const key = existing(path, 'open');
      if (isFolder(key)) throw failure('EISDIR', 'read');
      const bytes = contentOf(nodes.get(key));
      return encoding ? decode(bytes) : FileBytes.from(bytes);
    },
    writeFileSync(path, data, options) {
      store(path, data, options, 'w');
    },
    appendFileSync(path, data, options) {
      store(path, data, options, 'a');
    },
    existsSync(path) {
      return typeof path === 'string' && path !== '' && nodes.has(resolve(path));
    },
    readdirSync(path) {
      const key = existing(path, 'scandir');
      if (!isFolder(key)) throw failure('ENOTDIR', 'scandir', path);
      return inside(key).filter((k) => parentOf(k) === key).map((k) => k.slice(key === '' ? 0 : key.length + 1)).sort();
    },
    statSync(path) {
      const key = existing(path, 'stat');
      const folder = isFolder(key);
      return { size: folder ? 0 : nodes.get(key).size, isFile: () => !folder, isDirectory: () => folder };
    },
    mkdirSync(path, options) {
      if (settings(options).recursive) {
        const parts = resolve(path).split('/');
        for (let i = 1; i <= parts.length; i++) {
          const key = parts.slice(0, i).join('/');
          if (nodes.has(key) && !isFolder(key)) throw failure(i === parts.length ? 'EEXIST' : 'ENOTDIR', 'mkdir', path);
          nodes.set(key, null);
        }
        return;
      }
      const key = place(path, 'mkdir');
      if (nodes.has(key)) throw failure('EEXIST', 'mkdir', path);
      nodes.set(key, null);
    },
    unlinkSync(path) {
      const key = existing(path, 'unlink');
      if (isFolder(key)) throw failure('EISDIR', 'unlink', path);
      removeNode(key);
    },
    rmdirSync(path) {
      const key = existing(path, 'rmdir');
      if (!isFolder(key)) throw failure('ENOTDIR', 'rmdir', path);
      if (key === '') throw failure('EINVAL', 'rmdir', path);
      if (inside(key).length > 0) throw failure('ENOTEMPTY', 'rmdir', path);
      removeNode(key);
    },
    rmSync(path, options) {
      const { recursive = false, force = false } = settings(options);
      if (force && !fs.existsSync(path)) return;
      const key = existing(path, 'rm');
      if (isFolder(key) && !recursive) throw failure('EISDIR', 'rm', path);
      if (key === '') throw failure('EINVAL', 'rm', path);
      for (const k of [...inside(key), key]) removeNode(k);
    },
    renameSync(from, to) {
      const source = existing(from, 'rename', to);
      const target = place(to, 'rename', from);
      if (source === target) return;
      if (source === '' || target.startsWith(`${source}/`)) throw failure('EINVAL', 'rename', from, to);
      if (nodes.has(target)) {
        if (isFolder(source) && !isFolder(target)) throw failure('ENOTDIR', 'rename', from, to);
        if (!isFolder(source) && isFolder(target)) throw failure('EISDIR', 'rename', from, to);
        if (inside(target).length > 0) throw failure('ENOTEMPTY', 'rename', from, to);
        removeNode(target);
      }
      for (const k of [source, ...inside(source)]) {
        const node = nodes.get(k);
        nodes.delete(k);
        nodes.set(target + k.slice(source.length), node);
      }
    },
    copyFileSync(from, to) {
      const source = existing(from, 'copyfile', to);
      const target = place(to, 'copyfile', from);
      if (isFolder(source) || isFolder(target)) throw failure('EISDIR', 'copyfile', from, to);
      if (source !== target) store(to, contentOf(nodes.get(source)), undefined, 'w');
    },
  };
  // The program ends before a callback or a promise could be served.
  for (const name of ['readFile', 'writeFile', 'appendFile']) {
    fs[name] = () => {
      throw new Error(`fs.${name} は使えません。fs.${name}Sync を使ってください。`);
    };
  }

  for (const { name, content } of given) {
    const folder = parentOf(resolve(name));
    if (folder !== '') fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(name, content);
  }

  return {
    fs,
    /** Every file's name, in order. */
    file_names: () => [...nodes.keys()].filter((k) => !isFolder(k)).sort(),
    /** A file's bytes, or undefined. */
    read_file: (name) => {
      const file = nodes.get(name);
      return file ? contentOf(file) : undefined;
    },
  };
}
