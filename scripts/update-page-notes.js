#!/usr/bin/env node
// Writes ha-overwatch/CHANGELOG.md, the text on Home Assistant's update page, from the
// newest versions in the full CHANGELOG.md. Run it after editing CHANGELOG.md:
//   node scripts/update-page-notes.js
// With --check it writes nothing and fails when the file is out of date (smoke test, CI).
//
// Home Assistant looks for a line that is only "## <version>" and shows from the newest
// version down to the installed one, so the brackets and the date can't be on that line.
const fs = require('fs');
const path = require('path');

const KEEP = 20;   // up to date, Home Assistant shows the whole file, so it must stay short
const root = path.join(__dirname, '..');
const target = path.join(root, 'ha-overwatch', 'CHANGELOG.md');

function fail(msg) { console.error('FAIL ' + msg); process.exit(1); }

const source = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const config = fs.readFileSync(path.join(root, 'ha-overwatch', 'config.yaml'), 'utf8');
const version = (config.match(/^version:\s*"?([^"\s]+)"?/m) || [])[1];

const versions = source.split(/^(?=## )/m).slice(1).map(part => {
  const m = part.match(/^## \[([\d.]+)\] - (\d{4}-\d\d-\d\d)\n([\s\S]*)$/);
  return m && { version: m[1], date: m[2], text: m[3].trim() };
}).filter(Boolean);

if (!versions.length || versions[0].version !== version) {
  fail(`the newest version in CHANGELOG.md is ${versions[0] && versions[0].version}, config.yaml has ${version}`);
}
if (!versions[0].text) fail(`CHANGELOG.md says nothing about ${version}`);

const notes = '# Changelog\n\n'
  + versions.slice(0, KEEP).map(v => `## ${v.version}\n*${v.date}*\n\n${v.text}\n`).join('\n')
  + '\n---\n[All changes](https://github.com/DM-AU/ha-overwatch/blob/main/CHANGELOG.md)\n';

if (!process.argv.includes('--check')) {
  fs.writeFileSync(target, notes);
  console.log(`Wrote ha-overwatch/CHANGELOG.md, newest ${version}`);
} else if (fs.readFileSync(target, 'utf8') !== notes) {
  fail('ha-overwatch/CHANGELOG.md is out of date: run node scripts/update-page-notes.js');
} else {
  console.log(`ok   update page notes, newest ${version}`);
}
