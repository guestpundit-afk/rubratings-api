#!/usr/bin/env node
/**
 * export-prospects-csv.js
 *
 * One-shot: converts RubRatings_ProspectList_SydMelb_v2_2026.xlsx → data/sydmelb-prospects.csv
 * Joins placeIds from seed-sources/prospects.json (matched on name + suburb).
 * The resulting CSV is the full 268-row prospect pool with all 10 service types,
 * usable as PROSPECT_CSV for inventory-audit.ts.
 *
 *   node scripts/export-prospects-csv.js
 *
 * Requires: xlsx package (npm install --no-save xlsx)
 * Output:   platform/api/data/sydmelb-prospects.csv
 */
'use strict';

const XLSX = require('xlsx');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { resolve } = require('node:path');

const XLSX_PATH = resolve(__dirname, '..', '..', '..', 'R&T referrals', 'RubRatings_ProspectList_SydMelb_v2_2026.xlsx');
const JSON_PATH = resolve(__dirname, '..', '..', '..', 'seed-sources', 'prospects.json');
const OUT_DIR   = resolve(__dirname, '..', 'data');
const OUT_CSV   = resolve(OUT_DIR, 'sydmelb-prospects.csv');

// ── Load XLSX ─────────────────────────────────────────────────────────────────

const wb = XLSX.readFile(XLSX_PATH);
const ws = wb.Sheets['Prospects'];
const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1 });

// Row 0: title banner. Row 1: column headers. Row 2+: data.
const headers = rawRows[1];
const dataRows = rawRows.slice(2).filter(r => r[0]); // drop empty trailing rows

const xlsxProspects = dataRows.map(r => {
  const obj = {};
  headers.forEach((h, i) => { if (h) obj[h] = r[i] ?? ''; });
  return obj;
});

console.log(`XLSX: ${xlsxProspects.length} rows loaded`);

// ── Load JSON placeId lookup ──────────────────────────────────────────────────

const jsonData = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
// Key: normalised "name|suburb" → placeId
const placeIdByKey = new Map();
for (const p of jsonData.prospects) {
  const key = norm(p.name) + '|' + norm(p.suburb);
  if (p.placeId) placeIdByKey.set(key, p.placeId);
}
console.log(`JSON: ${placeIdByKey.size} placeId entries`);

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// ── Build CSV rows ────────────────────────────────────────────────────────────

const CSV_COLUMNS = [
  'placeId', 'city', 'suburb', 'serviceTypeRaw', 'name',
  'tier', 'rating', 'reviewCount', 'classification',
];

let matched = 0, unmatched = 0;

const csvRows = xlsxProspects.map(p => {
  const key = norm(p['Venue Name']) + '|' + norm(p['Suburb']);
  const placeId = placeIdByKey.get(key) ?? '';
  if (placeId) matched++; else unmatched++;

  return {
    placeId,
    city: p['City'] ?? '',
    suburb: p['Suburb'] ?? '',
    serviceTypeRaw: p['Type'] ?? '',
    name: p['Venue Name'] ?? '',
    tier: p['Tier'] ?? '',
    rating: p['Rating'] ?? '',
    reviewCount: p['Reviews'] ?? '',
    classification: 'keep-curated',
  };
});

console.log(`placeId match: ${matched} matched, ${unmatched} unmatched (will be treated as unseeded)`);

// ── Write CSV ─────────────────────────────────────────────────────────────────

function escapeCSV(val) {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

mkdirSync(OUT_DIR, { recursive: true });
const lines = [
  CSV_COLUMNS.join(','),
  ...csvRows.map(r => CSV_COLUMNS.map(c => escapeCSV(r[c])).join(',')),
];
writeFileSync(OUT_CSV, lines.join('\n') + '\n', 'utf8');

console.log(`Written: ${OUT_CSV}`);
console.log(`\nNext step:`);
console.log(`  PROSPECT_CSV=${OUT_CSV} npx tsx scripts/inventory-audit.ts`);
