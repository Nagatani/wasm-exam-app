// Runs one compiled C program (wasm32-wasi, built by the judge's clang with
// the same flags as the browser) with the process's own stdin/stdout/stderr.
// Judge.java spawns one of these per test case and kills it on timeout.
//
// The program's file system is the working directory (the test case's files,
// new for each run), also under the browser's name for it, and an empty /tmp.
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';

const folder = process.cwd();
const preopens = { '/': folder, '/workspace': folder, '/tmp': mkdtempSync(`${folder}-tmp-`) };
const wasi = new WASI({ version: 'preview1', args: ['main'], env: {}, preopens, returnOnExit: true });
const module = await WebAssembly.compile(await readFile(process.argv[2]));
const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
process.exitCode = wasi.start(instance);
