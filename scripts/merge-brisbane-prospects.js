#!/usr/bin/env node
/**
 * merge-brisbane-prospects.js
 *
 * One-shot: extracts Brisbane venues from the AllAustralia XLSX and merges
 * them into seed-sources/prospects.json. Idempotent — skips venues already
 * present by name+suburb match.
 *
 *   node scripts/merge-brisbane-prospects.js --dry-run
 *   node scripts/merge-brisbane-prospects.js --apply
 *
 * Brisbane venues have no placeId in the XLSX. They are given a synthetic
 * stable ID (bri-<index>) used only for seed idempotency — not a real Google
 * Place ID. seed-venues.js handles null/synthetic IDs via --no-places.
 */
'use strict';

const XLSX = require('xlsx');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const DRY = process.argv.includes('--dry-run');
const APPLY = process.argv.includes('--apply');
if (!DRY && !APPLY) { console.error('Pass --dry-run or --apply'); process.exit(1); }

const XLSX_PATH = resolve(__dirname, '..', '..', '..', 'RubRatings_ProspectList_AllAustralia_2026.xlsx');
const JSON_PATH = resolve(__dirname, '..', '..', '..', 'seed-sources', 'prospects.json');

// ── Load XLSX Brisbane rows ───────────────────────────────────────────────────

const wb = XLSX.readFile(XLSX_PATH);
const ws = wb.Sheets['Prospects'];
const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1 });
const headers = rawRows[1];
const allRows = rawRows.slice(2).filter(r => r[0]).map(r => {
  const o = {};
  headers.forEach((h, i) => { if (h) o[h] = r[i] ?? ''; });
  return o;
});

const brisRows = allRows.filter(r => r['City'] === 'Brisbane');
console.log(`XLSX: ${brisRows.length} Brisbane rows`);

// ── Load existing prospects.json ──────────────────────────────────────────────

const json = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
const existing = json.prospects;

function normKey(name, suburb) {
  return `${String(name).toLowerCase().replace(/[^a-z0-9]/g, '')}|${String(suburb).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

const existingKeys = new Set(existing.map(p => normKey(p.name, p.suburb)));

// ── Build new Brisbane entries ────────────────────────────────────────────────

// Synthetic placeId prefix — NOT a Google Place ID, used only for seed idempotency.
// seed-venues.js detects the 'bri-' prefix and skips the Places API call.
let syntheticIndex = existing.filter(p => p.placeId?.startsWith('bri-')).length;

const newEntries = [];
let skipped = 0;

for (const row of brisRows) {
  const name = row['Venue Name'];
  const suburb = row['Suburb'];
  const key = normKey(name, suburb);

  if (existingKeys.has(key)) {
    skipped++;
    continue;
  }

  // Map XLSX Type → serviceTypeRaw short form matching existing JSON style
  const typeMap = {
    'Thai Massage':              'Thai',
    'Remedial Massage':          'Remedial',
    'Chinese Massage':           'Chinese',
    'Swedish Massage':           'Swedish',
    'Sports Massage':            'Sports',
    'Pregnancy Massage':         'Pregnancy',
    'Deep Tissue Massage':       'Deep Tissue',
    'Hot Stone Massage':         'Hot Stone',
    'Lymphatic Drainage Massage':'Lymphatic',
    'Shiatsu Massage':           'Shiatsu',
  };

  const entry = {
    placeId: `bri-${String(++syntheticIndex).padStart(3, '0')}`,
    city: 'Brisbane',
    index: existing.length + newEntries.length + 1,
    name,
    tier: row['Tier'] || 'C',
    serviceTypeRaw: typeMap[row['Type']] || row['Type'],
    services: '',
    brandProfile: '',
    outreachPriority: '',
    streetAddress: row['Street Address'] || '',
    suburb,
    phone: row['Phone'] || '',
    rating: parseFloat(row['Rating']) || 0,
    reviewCount: parseInt(row['Reviews']) || 0,
    hoursRaw: row['Hours'] || '',
    source: 'prospect-list-2026-04',
    placesLastSyncedAt: null,
    classification: 'keep-curated',
    synthetic: true,
  };

  newEntries.push(entry);
  existingKeys.add(key);
}

console.log(`New Brisbane entries: ${newEntries.length} (${skipped} already present)`);
if (DRY) {
  console.log('[DRY-RUN] No changes written.');
  console.log('Sample entry:', JSON.stringify(newEntries[0], null, 2));
  process.exit(0);
}

// ── Write updated prospects.json ──────────────────────────────────────────────

json.prospects = [...existing, ...newEntries];
json.counts.brisbane = newEntries.length;
json.counts.total = json.prospects.length;
json.updatedAt = new Date().toISOString();

writeFileSync(JSON_PATH, JSON.stringify(json, null, 2), 'utf8');
console.log(`Written: ${JSON_PATH}`);
console.log(`Total prospects: ${json.prospects.length}`);
