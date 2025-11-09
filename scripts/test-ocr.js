#!/usr/bin/env node
// Minimal test runner to exercise preprocessing, Vision, and Tesseract fallback.
const fs = require('fs');
const path = require('path');
(async function main(){
  const samplesDir = path.resolve(__dirname, '..', 'tests', 'ocr-samples');
  if (!fs.existsSync(samplesDir)) {
    console.error('No sample folder found at', samplesDir);
    process.exit(1);
  }
  const files = fs.readdirSync(samplesDir).filter(f=>/\.(png|jpe?g|tiff|pdf)$/i.test(f));
  for (const f of files) {
    const p = path.join(samplesDir, f);
    const b = fs.readFileSync(p);
    console.log('---', f, '---');
    try {
      const mod = require('../lib/parsing.server');
      const type = mod.guessMimeType ? mod.guessMimeType(f) : 'image/jpeg';
      const res = await mod.parseDocumentToText({ id: 'local-test', storage_path: f, file_type: type });
      console.log('Result source:', res?.source, '\nPreview:', res?.text?.slice(0,400));
    } catch (err) {
      console.error('Error processing', f, err);
    }
  }
})();


