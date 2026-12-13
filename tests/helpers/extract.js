// Extracts top-level functions/consts from app.js by name and evaluates them in a
// sandbox, so protocol code can be tested exactly as shipped without moving it.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
// Modules loaded before app.js, in index.html order (vendor scripts and i18n excluded).
const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const MODULE_FILES = [...HTML.matchAll(/<script src="([^"]+\.js)"[^>]*><\/script>/g)].map(m => m[1])
  .filter(f => !/^(mqtt\.min|i18n|app|chat-summary)\.js$/.test(f));

// Module-defined functions that tests may replace with a stub (everything else keeps the real module code).
const STUBBABLE = new Set(['getDB', 'saveDB', 'broadcastGroupCallOffer', 'renderChat', 'renderLoginAccounts', 'broadcast', '_saveOutbox', '_mqttSend', '_dcRestartIfStale', 'toggleMute', '_isCallActive', 'restartMicWithSettings']);

function skipString(s, i) { // returns index after the string/template/comment starting at i, or i if none
  const c = s[i];
  if (c === '/' && s[i + 1] === '/') { const e = s.indexOf('\n', i); return e < 0 ? s.length : e; }
  if (c === '/' && s[i + 1] === '*') { return s.indexOf('*/', i + 2) + 2; }
  if (c === '"' || c === "'" || c === '`') {
    let j = i + 1;
    while (j < s.length && s[j] !== c) { if (s[j] === '\\') j++; j++; }
    return j + 1;
  }
  return i;
}

function extract(name) {
  const re = new RegExp(`^(?:async )?function ${name}\\(|^const ${name}\\s*=|^let ${name}\\s*=`, 'm');
  const m = re.exec(SRC);
  if (!m) throw new Error('extract: ' + name + ' not found in app.js');
  let i = m.index;
  if (/^(?:const|let)/.test(m[0])) { // single statement: ends at first ';' outside strings/brackets at depth 0
    let depth = 0;
    for (let j = i; j < SRC.length; j++) {
      const k = skipString(SRC, j); if (k !== j) { j = k - 1; continue; }
      const c = SRC[j];
      if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
      else if (c === ';' && depth === 0) return SRC.slice(i, j + 1);
    }
  }
  const open = SRC.indexOf('{', SRC.indexOf(')', i)); // first '{' after the parameter list
  let depth = 0;
  for (let j = open; j < SRC.length; j++) {
    const k = skipString(SRC, j); if (k !== j) { j = k - 1; continue; }
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}' && --depth === 0) return SRC.slice(i, j + 1);
  }
  throw new Error('extract: unbalanced braces for ' + name);
}

// Builds a sandbox with the real functions named in `names` plus the given globals.
function sandbox(names, globals = {}) {
  const orig = names;
  const ctx = {
    crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, URL, Set, Map, JSON, Date, Math, Error, Promise, Array, Object, String,
    btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'),
    console: { warn() {}, error() {}, log() {} }, ...globals,
  };
  vm.createContext(ctx);
  // utils.js and crypto.js provide helpers app.js expects as globals (loaded first, like in index.html)
  const modules = MODULE_FILES.map(f => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8'));
  ctx.window = ctx; // some modules assign window.foo = ...
  modules.forEach(m => vm.runInContext(m, ctx));
  // Names declared with let/const in a module shadow the injected sandbox globals; assign the injected
  // values to those bindings (a plain property on ctx would be ignored by module code).
  ctx.__inj = globals;
  for (const k of Object.keys(globals)) { if (modules.some(m => new RegExp(`^(?:async )?function ${k}\\(`, 'm').test(m)) && !(typeof globals[k] === 'function' && STUBBABLE.has(k))) continue; try { vm.runInContext(`${k} = __inj[${JSON.stringify(k)}]`, ctx); } catch (e) { /* const or undeclared: ctx property is enough */ } }
  // names that now live in those modules are already defined; only extract the rest from app.js
  names = names.filter(n => !modules.some(m => new RegExp(`^(?:async )?function ${n}\\(|^const ${n}\\s*=`, 'm').test(m)));
  // top-level function/const declarations become properties via var-hoisting trick: wrap in an object
  const code = names.map(extract).join('\n') + '\n;this.__api = {' + orig.join(',') + '};';
  vm.runInContext(code, ctx);
  // top level let/const are not properties of the context; run() evaluates an expression inside it
  const run = code => vm.runInContext(code, ctx);
  return { ctx, api: ctx.__api, run };
}
module.exports = { extract, sandbox };
