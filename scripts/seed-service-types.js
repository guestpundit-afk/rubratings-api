#!/usr/bin/env node
/**
 * seed-service-types.js
 *
 * Seeds the 10 ServiceType taxonomy rows and links existing venues to them
 * based on prospects.json `serviceTypeRaw`. Idempotent on slug.
 *
 *   node scripts/seed-service-types.js --dry-run
 *   node scripts/seed-service-types.js --apply
 *
 * Safe to run while `strapi develop` is live.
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
const AUDIT = resolve(__dirname, '..', 'audit', `seed-service-types_${RUN}.jsonl`);
mkdirSync(dirname(AUDIT), { recursive: true });

function audit(entry) {
  appendFileSync(AUDIT, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

// 10 service types. Slugs used in /[city]/[suburb]/[type] URLs.
const SERVICE_TYPES = [
  {
    name: 'Thai Massage',
    slug: 'thai-massage',
    shortDescription: 'Traditional Thai massage — rhythmic compression, acupressure, and assisted stretching on a floor mat, fully clothed.',
    targetKeywords: ['thai massage', 'traditional thai', 'thai yoga massage'],
    metaTitle: 'Thai Massage in {{suburb}} — Rub Ratings',
    metaDescription: 'Traditional Thai massage venues in {{suburb}}. Reviewed, ranked, and priced transparently.',
  },
  {
    name: 'Remedial Massage',
    slug: 'remedial-massage',
    shortDescription: 'Clinical massage targeting muscular injuries and chronic pain, often eligible for private health fund rebates.',
    targetKeywords: ['remedial massage', 'health fund massage', 'injury massage'],
    metaTitle: 'Remedial Massage in {{suburb}} — Rub Ratings',
    metaDescription: 'Health-fund-eligible remedial therapists in {{suburb}}. Consumer-first reviews and verified pricing.',
  },
  {
    name: 'Deep Tissue Massage',
    slug: 'deep-tissue',
    shortDescription: 'Firm-pressure massage reaching deeper muscle layers and fascia to release chronic tension.',
    targetKeywords: ['deep tissue', 'deep tissue massage', 'firm pressure'],
  },
  {
    name: 'Chinese Massage',
    slug: 'chinese-massage',
    shortDescription: 'Tui Na, acupressure and Chinese therapeutic techniques focused on meridians and acupoints.',
    targetKeywords: ['chinese massage', 'tui na', 'chinese remedial'],
  },
  {
    name: 'Swedish Massage',
    slug: 'swedish-massage',
    shortDescription: 'Classic relaxation massage — long gliding strokes, kneading, and circular motion at light to medium pressure.',
    targetKeywords: ['swedish massage', 'relaxation massage'],
  },
  {
    name: 'Sports Massage',
    slug: 'sports-massage',
    shortDescription: 'Targeted recovery and pre/post-event massage for athletes and active people.',
    targetKeywords: ['sports massage', 'sports recovery'],
  },
  {
    name: 'Hot Stone Massage',
    slug: 'hot-stone',
    shortDescription: 'Warm basalt stones placed on, and glided over, the body for deep-heat muscle release.',
    targetKeywords: ['hot stone massage', 'stone massage'],
  },
  {
    name: 'Pregnancy Massage',
    slug: 'pregnancy-massage',
    shortDescription: 'Side-lying massage designed for the second and third trimesters, delivered by qualified prenatal therapists.',
    targetKeywords: ['pregnancy massage', 'prenatal massage'],
  },
  {
    name: 'Lymphatic Drainage',
    slug: 'lymphatic-drainage',
    shortDescription: 'Very light, rhythmic strokes that encourage lymph flow — often sought post-surgery or for swelling.',
    targetKeywords: ['lymphatic drainage', 'manual lymphatic drainage', 'brazilian lymphatic'],
  },
  {
    name: 'Reflexology',
    slug: 'reflexology',
    shortDescription: 'Pressure-point work on the feet, hands, and ears mapped to organ and system zones.',
    targetKeywords: ['reflexology', 'foot reflexology'],
  },
];

// Map serviceTypeRaw → primary slug
const RAW_MAP = {
  Thai: 'thai-massage',
  Remedial: 'remedial-massage',
  Chinese: 'chinese-massage',
};

// Secondary hints from venue.services string (substring match, case-insensitive)
const KEYWORD_MAP = [
  { needle: 'thai', slug: 'thai-massage' },
  { needle: 'remedial', slug: 'remedial-massage' },
  { needle: 'deep tissue', slug: 'deep-tissue' },
  { needle: 'chinese', slug: 'chinese-massage' },
  { needle: 'swedish', slug: 'swedish-massage' },
  { needle: 'sports', slug: 'sports-massage' },
  { needle: 'hot stone', slug: 'hot-stone' },
  { needle: 'pregnancy', slug: 'pregnancy-massage' },
  { needle: 'prenatal', slug: 'pregnancy-massage' },
  { needle: 'lymphatic', slug: 'lymphatic-drainage' },
  { needle: 'reflexology', slug: 'reflexology' },
];

function serviceSlugsFor(prospect) {
  const slugs = new Set();
  const primary = RAW_MAP[prospect.serviceTypeRaw];
  if (primary) slugs.add(primary);
  const services = (prospect.services || '').toLowerCase();
  for (const { needle, slug } of KEYWORD_MAP) {
    if (services.includes(needle)) slugs.add(slug);
  }
  return [...slugs];
}

(async () => {
  const { compileStrapi, createStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  const instance = await createStrapi(appContext).load();

  let exitCode = 0;
  try {
    // ---------- ServiceTypes ----------
    const slugToDocId = {};
    let stCreated = 0, stExists = 0;
    for (const st of SERVICE_TYPES) {
      const existing = await instance.documents('api::service-type.service-type').findMany({
        filters: { slug: { $eq: st.slug } },
        pagination: { pageSize: 1 },
      });
      if (existing.length) {
        slugToDocId[st.slug] = existing[0].documentId;
        stExists++;
        audit({ event: 'service-type-exists', slug: st.slug });
        continue;
      }
      if (DRY) {
        slugToDocId[st.slug] = `DRY-${st.slug}`;
        audit({ event: 'dry-service-type-create', slug: st.slug });
        continue;
      }
      const created = await instance.documents('api::service-type.service-type').create({
        data: {
          name: st.name,
          slug: st.slug,
          shortDescription: st.shortDescription,
          targetKeywords: st.targetKeywords,
          metaTitle: st.metaTitle,
          metaDescription: st.metaDescription,
        },
      });
      slugToDocId[st.slug] = created.documentId;
      stCreated++;
      audit({ event: 'service-type-created', slug: st.slug, documentId: created.documentId });
    }

    // ---------- Link venues ----------
    const file = JSON.parse(readFileSync(PROSPECTS, 'utf8'));
    const prospects = file.prospects.filter((p) => p.classification !== 'skip');

    let linked = 0, skipped = 0, failed = 0;
    for (const p of prospects) {
      const slugs = serviceSlugsFor(p);
      if (!slugs.length) { skipped++; continue; }

      // Find the venue (published variant) by googlePlaceId
      const venues = await instance.documents('api::venue.venue').findMany({
        filters: { googlePlaceId: { $eq: p.placeId } },
        populate: { serviceTypes: true },
        pagination: { pageSize: 1 },
        status: 'published',
      });
      if (!venues.length) { skipped++; audit({ event: 'venue-not-found', placeId: p.placeId }); continue; }
      const venue = venues[0];

      const existingSlugs = new Set((venue.serviceTypes || []).map((s) => s.slug));
      const toAdd = slugs.filter((s) => !existingSlugs.has(s));
      if (!toAdd.length) { skipped++; continue; }

      const connect = toAdd.map((s) => slugToDocId[s]).filter(Boolean);
      if (!connect.length) { skipped++; continue; }

      if (DRY) {
        audit({ event: 'dry-link', venue: venue.name, connect: toAdd });
        linked++;
        continue;
      }
      try {
        await instance.documents('api::venue.venue').update({
          documentId: venue.documentId,
          data: { serviceTypes: { connect } },
        });
        // Re-publish so the link is visible on the published variant
        await instance.documents('api::venue.venue').publish({ documentId: venue.documentId });
        linked++;
        audit({ event: 'venue-linked', venue: venue.name, added: toAdd });
      } catch (e) {
        failed++;
        audit({ event: 'venue-link-error', venue: venue.name, error: e.message });
      }
    }

    console.log(
      `[${DRY ? 'DRY-RUN' : 'APPLY'}] ServiceTypes: created=${stCreated} existing=${stExists} | ` +
      `Links: added=${linked} skipped=${skipped} failed=${failed}`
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
