#!/usr/bin/env node
// Copies the OCR engine (Tesseract.js, Apache-2.0) into extension/vendor/tesseract/
// so "Copy text from image" runs fully offline. Files are copied unmodified
// from node_modules; run `npm run vendor:ocr` after updating the packages.
//   tesseract.min.js       main-thread API (creates the worker)
//   worker.min.js          the Web Worker
//   core/…simd-lstm.wasm.js  the WebAssembly engine (LSTM only, SIMD)
//   lang/eng.traineddata.gz  English model (best_int)
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'extension', 'vendor', 'tesseract');
// The engine is the copy tesseract.js itself resolves to, so the two always
// match; it isn't a dependency of its own in package.json.
const manifestOf = (pkg) => require.resolve(`${pkg}/package.json`, pkg === 'tesseract.js-core'
  ? { paths: [path.dirname(require.resolve('tesseract.js/package.json'))] } : undefined);
const from = (pkg, file) => path.join(path.dirname(manifestOf(pkg)), file);

const files = [
  [from('tesseract.js', 'dist/tesseract.min.js'), 'tesseract.min.js'],
  [from('tesseract.js', 'dist/worker.min.js'), 'worker.min.js'],
  [from('tesseract.js', 'dist/tesseract.min.js.LICENSE.txt'), 'tesseract.min.js.LICENSE.txt'],
  [from('tesseract.js', 'dist/worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
  [from('tesseract.js', 'LICENSE.md'), 'LICENSE-tesseract.js.md'],
  [from('tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'), 'core/tesseract-core-simd-lstm.wasm.js'],
  [from('tesseract.js-core', 'LICENSE'), 'core/LICENSE'],
  [from('@tesseract.js-data/eng', '4.0.0_best_int/eng.traineddata.gz'), 'lang/eng.traineddata.gz'],
];

// Check everything first, so a missing file never costs the working copy.
for (const [source] of files) {
  if (!fs.existsSync(source)) {
    console.error(`vendor-ocr: missing ${source}. Run npm install first.`);
    process.exit(1);
  }
}
fs.rmSync(out, { recursive: true, force: true });
for (const [source, target] of files) {
  fs.mkdirSync(path.dirname(path.join(out, target)), { recursive: true });
  fs.copyFileSync(source, path.join(out, target));
}
const versions = ['tesseract.js', 'tesseract.js-core', '@tesseract.js-data/eng']
  .map((pkg) => `${pkg}@${require(manifestOf(pkg)).version}`).join('\n');
fs.writeFileSync(path.join(out, 'VERSIONS.txt'), `${versions}\n`);
console.log(`vendor-ocr: copied ${files.length} files to ${path.relative(root, out)}\n${versions}`);
