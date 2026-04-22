/**
 * inventory-audit.ts
 *
 * Audits the suburb × serviceType coverage in live Strapi and prints an S17.2 gate decision.
 * Queries Strapi REST API — does NOT load the Strapi instance.
 *
 *   npx tsx scripts/inventory-audit.ts
 *
 * Env:
 *   STRAPI_URL      default: http://localhost:1337
 *   STRAPI_TOKEN    optional read-only API token
 *   PROSPECT_CSV    optional CSV path; falls back to ../../seed-sources/prospects.json
 *
 * Outputs (./audit-output/):
 *   audit-YYYY-MM-DD.csv            one row per suburb × serviceType combo
 *   ingest-candidates-YYYY-MM-DD.csv borderline combos' prospects ranked for targeted ingest
 *   audit-run-YYYY-MM-DD.jsonl      structured run log
 */

import 'dotenv/config';
import {
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  createReadStream,
  existsSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

// ── Constants ────────────────────────────────────────────────────────────────

const STRAPI_BASE = process.env.STRAPI_URL ?? 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN;
const PROSPECT_CSV = process.env.PROSPECT_CSV;
const TODAY = new Date().toISOString().slice(0, 10);
const OUTPUT_DIR = resolve(__dirname, '..', 'audit-output');
const AUDIT_CSV = resolve(OUTPUT_DIR, `audit-${TODAY}.csv`);
const INGEST_CSV = resolve(OUTPUT_DIR, `ingest-candidates-${TODAY}.csv`);
const AUDIT_JSONL = resolve(OUTPUT_DIR, `audit-run-${TODAY}.jsonl`);
const PROSPECT_JSON_FALLBACK = resolve(__dirname, '..', '..', '..', 'seed-sources', 'prospects.json');
const QUALIFY_THRESHOLD = 3;
const TARGET_QUALIFYING = 45;

// Matches slugs from seed-service-types.js (live Strapi truth).
// Handles both short form (prospects.json) and full names (XLSX / CSV export).
const SERVICE_TYPE_RAW_MAP: Record<string, string> = {
  // Short form — prospects.json
  'Thai': 'thai-massage',
  'Remedial': 'remedial-massage',
  'Chinese': 'chinese-massage',
  'Swedish': 'swedish-massage',
  'Sports': 'sports-massage',
  'Pregnancy': 'pregnancy-massage',
  'Deep Tissue': 'deep-tissue',
  'Hot Stone': 'hot-stone',
  'Lymphatic': 'lymphatic-drainage',
  'Shiatsu': 'shiatsu-massage',
  // Full names — XLSX v2 / sydmelb-prospects.csv
  'Thai Massage': 'thai-massage',
  'Remedial Massage': 'remedial-massage',
  'Chinese Massage': 'chinese-massage',
  'Swedish Massage': 'swedish-massage',
  'Sports Massage': 'sports-massage',
  'Pregnancy Massage': 'pregnancy-massage',
  'Deep Tissue Massage': 'deep-tissue',
  'Hot Stone Massage': 'hot-stone',
  'Lymphatic Drainage Massage': 'lymphatic-drainage',
  'Shiatsu Massage': 'shiatsu-massage',
};

// ── Types ────────────────────────────────────────────────────────────────────

interface StrapiVenue {
  documentId: string;
  name: string;
  googlePlaceId: string | null;
  tier: string;
  suburb: { name: string; slug: string } | null;
  serviceTypes: Array<{ name: string; slug: string }>;
}

interface StrapiPage {
  data: StrapiVenue[];
  meta: { pagination: { page: number; pageSize: number; pageCount: number; total: number } };
}

interface Prospect {
  placeId: string;
  city: string;
  suburb: string;
  serviceTypeRaw: string;
  name: string;
  tier: string;
  rating: number;
  reviewCount: number;
  classification: string;
}

interface ComboEntry {
  suburbSlug: string;
  suburbName: string;
  serviceTypeSlug: string;
  serviceTypeName: string;
  city: string;
  venues: StrapiVenue[];
}

type ComboStatus = 'qualifying' | 'borderline' | 'empty';
type ProjectedStatus = 'projected-qualifying' | 'still-borderline' | 'still-empty';

interface ComboReport extends ComboEntry {
  venueCount: number;
  status: ComboStatus;
  missingToQualify: number;
  unseededProspects: number;
  projectedCount: number;
  projectedStatus: ProjectedStatus;
}

interface IngestCandidate {
  [key: string]: unknown;
  placeId: string;
  name: string;
  city: string;
  suburb: string;
  serviceType: string;
  tier: string;
  rating: number;
  reviewCount: number;
  comboCurrentCount: number;
  comboMissingToQualify: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function kebab(s: string): string {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function suburbSlug(city: string, suburb: string): string {
  return `${kebab(city)}-${kebab(suburb)}`;
}

function mapServiceTypeRaw(raw: string): string | null {
  return SERVICE_TYPE_RAW_MAP[raw] ?? null;
}

function cityFromSuburbSlug(slug: string): string {
  if (slug.startsWith('sydney-')) return 'Sydney';
  if (slug.startsWith('melbourne-')) return 'Melbourne';
  return 'Unknown';
}

function classifyStatus(count: number): ComboStatus {
  if (count >= QUALIFY_THRESHOLD) return 'qualifying';
  if (count > 0) return 'borderline';
  return 'empty';
}

function classifyProjected(current: number, unseeded: number): ProjectedStatus {
  if (current + unseeded >= QUALIFY_THRESHOLD) return 'projected-qualifying';
  return current + unseeded > 0 ? 'still-borderline' : 'still-empty';
}

function strapiHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) h['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return h;
}

function auditLog(entry: Record<string, unknown>): void {
  appendFileSync(AUDIT_JSONL, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

// ── CSV writer ───────────────────────────────────────────────────────────────

function escapeCSV(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function writeCSV(filePath: string, rows: Record<string, unknown>[], columns: string[]): void {
  const lines = [
    columns.join(','),
    ...rows.map(r => columns.map(c => escapeCSV(r[c])).join(',')),
  ];
  writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

// ── CSV parser ───────────────────────────────────────────────────────────────

function parseCSVRow(line: string): string[] {
  const result: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { result.push(field); field = ''; }
      else field += c;
    }
  }
  result.push(field);
  return result;
}

async function loadProspectsFromCSV(csvPath: string): Promise<Prospect[]> {
  const rl = createInterface({ input: createReadStream(csvPath), crlfDelay: Infinity });
  const lines: string[] = [];
  for await (const line of rl) if (line.trim()) lines.push(line);
  if (lines.length < 2) return [];
  const headers = parseCSVRow(lines[0]);
  return lines.slice(1).map(l => {
    const vals = parseCSVRow(l);
    const obj: Record<string, string> = Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
    return {
      placeId: obj.placeId ?? '',
      city: obj.city ?? '',
      suburb: obj.suburb ?? '',
      serviceTypeRaw: obj.serviceTypeRaw ?? '',
      name: obj.name ?? '',
      tier: obj.tier ?? '',
      rating: parseFloat(obj.rating) || 0,
      reviewCount: parseInt(obj.reviewCount) || 0,
      classification: obj.classification ?? 'keep-curated',
    };
  }).filter(p => p.classification !== 'skip');
}

function loadProspectsFromJSON(jsonPath: string): Prospect[] {
  if (!existsSync(jsonPath)) {
    console.warn(`[warn] Prospect JSON not found: ${jsonPath} — running without projection data`);
    return [];
  }
  const file = JSON.parse(readFileSync(jsonPath, 'utf8'));
  return (file.prospects as Prospect[]).filter(p => p.classification !== 'skip');
}

async function loadProspects(): Promise<Prospect[]> {
  if (PROSPECT_CSV) {
    console.log(`  Loading prospects from CSV: ${PROSPECT_CSV}`);
    return loadProspectsFromCSV(PROSPECT_CSV);
  }
  console.log(`  Loading prospects from JSON: ${PROSPECT_JSON_FALLBACK}`);
  return loadProspectsFromJSON(PROSPECT_JSON_FALLBACK);
}

// ── Strapi fetch ─────────────────────────────────────────────────────────────

async function fetchVenuePage(page: number): Promise<StrapiPage> {
  const params = new URLSearchParams({
    'populate[suburb][fields][0]': 'name',
    'populate[suburb][fields][1]': 'slug',
    'populate[serviceTypes][fields][0]': 'name',
    'populate[serviceTypes][fields][1]': 'slug',
    'pagination[page]': String(page),
    'pagination[pageSize]': '100',
    'publicationState': 'live',
  });
  const url = `${STRAPI_BASE}/api/venues?${params}`;
  const res = await fetch(url, { headers: strapiHeaders() });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Strapi fetch failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return res.json() as Promise<StrapiPage>;
}

async function fetchAllVenues(): Promise<StrapiVenue[]> {
  const all: StrapiVenue[] = [];
  let page = 1;
  let pageCount = 1;
  do {
    const resp = await fetchVenuePage(page);
    all.push(...resp.data);
    pageCount = resp.meta.pagination.pageCount;
    console.log(`  Fetched page ${page}/${pageCount} (${resp.data.length} venues)`);
    page++;
  } while (page <= pageCount);
  console.log(`  Total: ${all.length} published venues`);
  return all;
}

// ── Core audit ───────────────────────────────────────────────────────────────

function buildComboMatrix(venues: StrapiVenue[]): Map<string, ComboEntry> {
  const matrix = new Map<string, ComboEntry>();
  let skipped = 0;
  for (const venue of venues) {
    if (!venue.suburb) {
      auditLog({ event: 'venue-skipped-no-suburb', name: venue.name, documentId: venue.documentId });
      skipped++;
      continue;
    }
    if (!venue.serviceTypes?.length) {
      auditLog({ event: 'venue-skipped-no-service-types', name: venue.name, documentId: venue.documentId });
      skipped++;
      continue;
    }
    for (const st of venue.serviceTypes) {
      const key = `${venue.suburb.slug}|${st.slug}`;
      const existing = matrix.get(key);
      if (existing) {
        existing.venues.push(venue);
      } else {
        matrix.set(key, {
          suburbSlug: venue.suburb.slug,
          suburbName: venue.suburb.name,
          serviceTypeSlug: st.slug,
          serviceTypeName: st.name,
          city: cityFromSuburbSlug(venue.suburb.slug),
          venues: [venue],
        });
      }
    }
  }
  if (skipped) console.log(`  Skipped ${skipped} venues (no suburb or no service types)`);
  return matrix;
}

function buildReport(
  comboMatrix: Map<string, ComboEntry>,
  prospects: Prospect[],
  seededPlaceIds: Set<string>,
): { rows: ComboReport[]; candidates: IngestCandidate[] } {
  const rows: ComboReport[] = [];
  const candidates: IngestCandidate[] = [];

  const tierOrder: Record<string, number> = { A: 1, B: 2, C: 3 };

  for (const combo of comboMatrix.values()) {
    const venueCount = combo.venues.length;
    const status = classifyStatus(venueCount);
    const missingToQualify = Math.max(0, QUALIFY_THRESHOLD - venueCount);

    // Find unseeded prospects for this combo
    const comboProspects = prospects.filter(p => {
      const pSlug = suburbSlug(p.city, p.suburb);
      const pServiceSlug = mapServiceTypeRaw(p.serviceTypeRaw);
      return pSlug === combo.suburbSlug && pServiceSlug === combo.serviceTypeSlug;
    });
    const unseeded = comboProspects.filter(p => !seededPlaceIds.has(p.placeId));
    const unseededProspects = unseeded.length;
    const projectedCount = venueCount + unseededProspects;
    const projectedStatus = classifyProjected(venueCount, unseededProspects);

    rows.push({
      ...combo,
      venueCount,
      status,
      missingToQualify,
      unseededProspects,
      projectedCount,
      projectedStatus,
    });

    // Collect ingest candidates from non-qualifying combos
    if (status !== 'qualifying') {
      for (const p of unseeded) {
        candidates.push({
          placeId: p.placeId,
          name: p.name,
          city: p.city,
          suburb: p.suburb,
          serviceType: combo.serviceTypeSlug,
          tier: p.tier,
          rating: p.rating,
          reviewCount: p.reviewCount,
          comboCurrentCount: venueCount,
          comboMissingToQualify: missingToQualify,
        });
      }
    }
  }

  // Sort candidates: closest to threshold first, then tier asc, then rating desc
  candidates.sort((a, b) => {
    if (a.comboMissingToQualify !== b.comboMissingToQualify)
      return a.comboMissingToQualify - b.comboMissingToQualify;
    const ta = tierOrder[a.tier] ?? 4;
    const tb = tierOrder[b.tier] ?? 4;
    if (ta !== tb) return ta - tb;
    return b.rating - a.rating;
  });

  return { rows, candidates };
}

function printGate(qualifying: number, projected: number, topSuburbs: string[]): void {
  console.log(`\n=== INVENTORY AUDIT ${TODAY} ===`);
  console.log(`Qualifying now:    ${String(qualifying).padStart(3)}  (target ≥${TARGET_QUALIFYING}, stretch 90)`);
  console.log(`Projected:         ${String(projected).padStart(3)}  (if all candidates ingested)`);
  console.log();

  let gate: string;
  if (qualifying >= TARGET_QUALIFYING) {
    gate = 'qualifying — skip S17.2, proceed to S17.3';
  } else if (projected >= TARGET_QUALIFYING) {
    gate = 'run-s17.2 — ingest top candidates (budget 1.5 hr)';
  } else {
    gate = 'escalate — see options in S17-1_COMPLETION_NOTES.md';
  }
  console.log(`GATE: ${gate}`);
  console.log();
  if (topSuburbs.length) console.log(`Top ingest suburbs: ${topSuburbs.join(', ')}`);
  console.log(`Outputs: ${AUDIT_CSV}`);
  console.log(`         ${INGEST_CSV}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  mkdirSync(OUTPUT_DIR, { recursive: true });

  if (!STRAPI_TOKEN) {
    console.warn('[warn] STRAPI_TOKEN not set — assuming venue endpoint is public-read');
  }

  console.log('Fetching venues from Strapi...');
  const venues = await fetchAllVenues();

  const seededPlaceIds = new Set(
    venues.map(v => v.googlePlaceId).filter((id): id is string => !!id),
  );

  console.log('Building suburb × serviceType matrix...');
  const comboMatrix = buildComboMatrix(venues);
  console.log(`  ${comboMatrix.size} combos found`);

  console.log('Loading prospect pool...');
  const prospects = await loadProspects();
  console.log(`  ${prospects.length} prospects loaded`);

  console.log('Building report...');
  const { rows, candidates } = buildReport(comboMatrix, prospects, seededPlaceIds);

  const qualifyingCount = rows.filter(r => r.status === 'qualifying').length;
  const projectedCount = rows.filter(
    r => r.status === 'qualifying' || r.projectedStatus === 'projected-qualifying',
  ).length;

  // Top 5 ingest suburbs by unseeded prospect count
  const suburbUnseeded = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== 'qualifying' && r.unseededProspects > 0) {
      const key = `${r.suburbName} (+${r.unseededProspects})`;
      suburbUnseeded.set(key, (suburbUnseeded.get(key) ?? 0) + r.unseededProspects);
    }
  }
  const topSuburbs = [...suburbUnseeded.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([k]) => k);

  // Write audit CSV
  const auditColumns = [
    'city', 'suburb', 'serviceType', 'venueNames', 'venueCount',
    'status', 'missingToQualify', 'unseededProspects', 'projectedCount', 'projectedStatus',
  ];
  const auditRows = rows.map(r => ({
    city: r.city,
    suburb: r.suburbName,
    serviceType: r.serviceTypeSlug,
    venueNames: r.venues.map(v => v.name).join('|'),
    venueCount: r.venueCount,
    status: r.status,
    missingToQualify: r.missingToQualify,
    unseededProspects: r.unseededProspects,
    projectedCount: r.projectedCount,
    projectedStatus: r.projectedStatus,
  }));
  writeCSV(AUDIT_CSV, auditRows, auditColumns);

  // Write ingest candidates CSV
  const ingestColumns = [
    'placeId', 'name', 'city', 'suburb', 'serviceType',
    'tier', 'rating', 'reviewCount', 'comboCurrentCount', 'comboMissingToQualify',
  ];
  writeCSV(INGEST_CSV, candidates, ingestColumns);

  auditLog({
    event: 'audit-complete',
    totalVenues: venues.length,
    totalCombos: comboMatrix.size,
    qualifyingCount,
    projectedCount,
    totalProspects: prospects.length,
    candidateCount: candidates.length,
  });

  printGate(qualifyingCount, projectedCount, topSuburbs);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
