// Copies the WebAssembly build of the solvers to where the browser version of the app loads it from.
const fs = require('fs');
const path = require('path');
const from = path.join(__dirname, '..', 'crates', 'solvers', 'target', 'wasm32-unknown-unknown', 'release', 'tbx_solvers.wasm');
const to = path.join(__dirname, '..', 'app', 'public', 'solvers.wasm');
fs.mkdirSync(path.dirname(to), { recursive: true });
fs.copyFileSync(from, to);
console.log(`solvers.wasm ${(fs.statSync(to).size / 1024).toFixed(0)} kB`);
