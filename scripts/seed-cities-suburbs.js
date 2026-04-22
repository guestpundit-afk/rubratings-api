#!/usr/bin/env node
/**
 * seed-cities-suburbs.js
 *
 * Pre-seed for Venue import: creates the 2 Cities + ~95 Suburbs referenced by
 * seed-sources/prospects.json. Runs against the local Strapi app via the
 * Document Service API (no HTTP / admin token needed).
 *
 * Idempotent — looks up by slug before inserting.
 *
 *   node scripts/seed-cities-suburbs.js --dry-run
 *   node scripts/seed-cities-suburbs.js --apply
 *
 * Safe to run while `strapi develop` is live; script only loads the app, it
 * does not start the HTTP server. Postgres handles concurrent connections.
 */
'use strict';

const { readFileSync, appendFileSync, mkdirSync } = require('node:fs');
const { dirname, resolve } = require('node:path');

const DRY = process.argv.includes('--dry-run');
const APPLY = process.argv.includes('--apply');
if (!DRY && !APPLY) {
  console.error('Pass --dry-run or --apply');
  process.exit(1);
}

const PROSPECTS = resolve(__dirname, '..', '..', 'seed-sources', 'prospects.json');
const RUN = new Date().toISOString().replace(/[:.]/g, '-');
const AUDIT = resolve(__dirname, '..', 'audit', `seed-taxonomy_${RUN}.jsonl`);
mkdirSync(dirname(AUDIT), { recursive: true });

function audit(entry) {
  appendFileSync(AUDIT, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

function kebab(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const CITY_META = {
  Sydney:    { state: 'NSW', timezone: 'Australia/Sydney',    centroidLat: -33.8688, centroidLng: 151.2093 },
  Melbourne: { state: 'VIC', timezone: 'Australia/Melbourne', centroidLat: -37.8136, centroidLng: 144.9631 },
  Brisbane:  { state: 'QLD', timezone: 'Australia/Brisbane',  centroidLat: -27.4698, centroidLng: 153.0251 },
};

(async () => {
  const { compileStrapi, createStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  const instance = await createStrapi(appContext).load();

  let exitCode = 0;
  try {
    const file = JSON.parse(readFileSync(PROSPECTS, 'utf8'));
    const prospects = file.prospects.filter((p) => p.classification !== 'skip');

    // ---------- Cities ----------
    const cityDocIds = {};
    let cityCreated = 0, cityExists = 0;
    for (const [name, meta] of Object.entries(CITY_META)) {
      const slug = kebab(name);
      const existing = await instance.documents('api::city.city').findMany({
        filters: { slug: { $eq: slug } },
        pagination: { pageSize: 1 },
      });
      if (existing.length) {
        cityDocIds[name] = existing[0].documentId;
        cityExists++;
        audit({ event: 'city-exists', name, slug, documentId: existing[0].documentId });
        continue;
      }
      if (DRY) {
        cityDocIds[name] = `DRY-${slug}`;
        audit({ event: 'dry-city-create', name, slug, meta });
        continue;
      }
      const created = await instance.documents('api::city.city').create({
        data: { name, slug, ...meta },
      });
      cityDocIds[name] = created.documentId;
      cityCreated++;
      audit({ event: 'city-created', name, slug, documentId: created.documentId });
    }

    // ---------- Suburbs ----------
    const pairs = new Map();
    for (const p of prospects) {
      const key = `${p.city}|${p.suburb}`;
      if (!pairs.has(key)) pairs.set(key, p);
    }

    let subCreated = 0, subExists = 0, subFailed = 0;
    for (const [, p] of pairs) {
      const slug = `${kebab(p.city)}-${kebab(p.suburb)}`;
      const cityDocId = cityDocIds[p.city];
      if (!cityDocId) {
        subFailed++;
        audit({ event: 'suburb-no-city', city: p.city, suburb: p.suburb });
        continue;
      }
      const existing = await instance.documents('api::suburb.suburb').findMany({
        filters: { slug: { $eq: slug } },
        pagination: { pageSize: 1 },
      });
      if (existing.length) {
        subExists++;
        audit({ event: 'suburb-exists', slug });
        continue;
      }
      if (DRY) {
        audit({ event: 'dry-suburb-create', slug, name: p.suburb, city: p.city });
        continue;
      }
      try {
        await instance.documents('api::suburb.suburb').create({
          data: { name: p.suburb, slug, city: cityDocId },
        });
        subCreated++;
        audit({ event: 'suburb-created', slug });
      } catch (e) {
        subFailed++;
        audit({ event: 'suburb-error', slug, error: e.message });
      }
    }

    console.log(
      `[${DRY ? 'DRY-RUN' : 'APPLY'}] Cities: created=${cityCreated} existing=${cityExists} | ` +
      `Suburbs: created=${subCreated} existing=${subExists} failed=${subFailed}`
    );
    console.log(`Audit: ${AUDIT}`);
  } catch (e) {
    console.error(e);
    exitCode = 1;
  } finally {
    await instance.destroy();
  }
  process.exit(exitCode);
})();
