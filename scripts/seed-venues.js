#!/usr/bin/env node
/**
 * seed-venues.js
 *
 * Seeds the Venue collection (and linked VenuePhoto rows) from
 * seed-sources/prospects.json. Uses the Strapi 5 Document Service API — no
 * admin token / HTTP hop needed. Runs Places Details calls inline, 1 req per
 * non-skipped prospect (~196 calls vs 1000/month quota cap). Idempotent on
 * googlePlaceId — safe to re-run.
 *
 *   node scripts/seed-venues.js --dry-run
 *   node scripts/seed-venues.js --apply
 *   node scripts/seed-venues.js --dry-run --no-places   # skip API entirely
 *
 * Env:
 *   GOOGLE_PLACES_API_KEY   restricted key, Places API (New) enabled
 *
 * Prereqs:
 *   1. Cities + Suburbs seeded (scripts/seed-cities-suburbs.js)
 *   2. Strapi dev server run at least once so tables exist in Postgres
 *
 * Field-merge policy: see seed-sources/MERGE_POLICY.md. This script covers the
 * initial `places` + `curated` writes only; re-sync of `places`/`fill-if-empty`
 * fields on existing rows preserves `curated` values.
 */
'use strict';

require('dotenv').config();

const { readFileSync, appendFileSync, mkdirSync } = require('node:fs');
const { dirname, resolve } = require('node:path');

const DRY = process.argv.includes('--dry-run');
const APPLY = process.argv.includes('--apply');
const NO_PLACES = process.argv.includes('--no-places');
if (!DRY && !APPLY) {
  console.error('Pass --dry-run or --apply');
  process.exit(1);
}

const PLACES_KEY = process.env.GOOGLE_PLACES_API_KEY;
if (!PLACES_KEY && !NO_PLACES) {
  console.error('Missing GOOGLE_PLACES_API_KEY. Pass --no-places to skip geo refresh (address/coords will be null).');
  if (APPLY) process.exit(1);
}

const PROSPECTS = resolve(__dirname, '..', '..', 'seed-sources', 'prospects.json');
const FIELD_MASK = 'id,location,formattedAddress,photos';
const RUN = new Date().toISOString().replace(/[:.]/g, '-');
const AUDIT = resolve(__dirname, '..', 'audit', `seed-venues_${RUN}.jsonl`);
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

function isSyntheticPlaceId(placeId) {
  return !placeId || placeId.startsWith('bri-') || placeId.startsWith('syn-');
}

async function placeDetails(placeId) {
  if (NO_PLACES || isSyntheticPlaceId(placeId)) return null;
  const res = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
    headers: { 'X-Goog-Api-Key': PLACES_KEY, 'X-Goog-FieldMask': FIELD_MASK },
  });
  if (!res.ok) {
    audit({ event: 'details-error', placeId, status: res.status, body: await res.text() });
    return null;
  }
  return await res.json();
}

function buildVenueData(p, details, cityId, suburbId) {
  const tier = /^[ABC]$/.test(p.tier) ? p.tier : 'coverage-only';
  const source = p.source === 'places-coverage-fill' ? 'google-maps' : 'brand-alignment-2026';
  const timezoneMap = { Sydney: 'Australia/Sydney', Melbourne: 'Australia/Melbourne', Brisbane: 'Australia/Brisbane' };
  const timezone = timezoneMap[p.city] ?? 'Australia/Sydney';
  const descriptionParts = [];
  if (p.services) descriptionParts.push(`**Services:** ${p.services}`);
  if (p.brandProfile) descriptionParts.push(p.brandProfile);
  // Document Service API does not auto-fill uid targetField — build explicitly.
  // `{name}-{suburb}` is readable and collision-free for this dataset (196 venues,
  // same-name-same-suburb would already be a dedup hit via googlePlaceId).
  const slug = `${kebab(p.name)}-${kebab(p.suburb)}`;

  return {
    name: p.name,
    slug,
    address: details?.formattedAddress || p.streetAddress,
    streetAddress: p.streetAddress,
    suburb: suburbId,
    city: cityId,
    latitude: details?.location?.latitude ?? null,
    longitude: details?.location?.longitude ?? null,
    googlePlaceId: isSyntheticPlaceId(p.placeId) ? undefined : p.placeId,
    phone: p.phone || undefined,
    hours: { hoursText: p.hoursRaw, timezone },
    tier,
    healthFundStatus: 'no',
    bookingPlatform: 'phone-only',
    source,
    description: descriptionParts.length ? descriptionParts.join('\n\n') : undefined,
    outreachNotes: p.outreachPriority || undefined,
    outreachStage: 'not-contacted',
    verificationStatus: 'unverified',
  };
}

function buildPhotoData(venueDocId, photo, index) {
  const author = photo.authorAttributions?.[0];
  return {
    venue: venueDocId,
    googlePhotoReference: photo.name,
    width: photo.widthPx,
    height: photo.heightPx,
    alt: author?.displayName ? `Photo by ${author.displayName}` : null,
    isPrimary: index === 0,
    sortOrder: index,
    source: 'google_places',
    fetchedAt: new Date().toISOString(),
  };
}

(async () => {
  const { compileStrapi, createStrapi } = require('@strapi/strapi');
  const appContext = await compileStrapi();
  const instance = await createStrapi(appContext).load();

  let exitCode = 0;
  try {
    const file = JSON.parse(readFileSync(PROSPECTS, 'utf8'));
    const prospects = file.prospects.filter((p) => p.classification !== 'skip');

    // Preload relation maps
    const cities = await instance.documents('api::city.city').findMany({
      fields: ['name', 'slug'],
      pagination: { pageSize: 50 },
    });
    const suburbs = await instance.documents('api::suburb.suburb').findMany({
      fields: ['name', 'slug'],
      pagination: { pageSize: 500 },
    });
    const cityBySlug = Object.fromEntries(cities.map((c) => [c.slug, c.documentId]));
    const suburbBySlug = Object.fromEntries(suburbs.map((s) => [s.slug, s.documentId]));

    if (!cityBySlug.sydney || !cityBySlug.melbourne) {
      throw new Error('Cities not seeded. Run scripts/seed-cities-suburbs.js first.');
    }

    let created = 0, updated = 0, failed = 0, photosCreated = 0, photosReplaced = 0;

    for (const p of prospects) {
      const citySlug = kebab(p.city);
      const suburbSlug = `${citySlug}-${kebab(p.suburb)}`;
      const cityId = cityBySlug[citySlug];
      const suburbId = suburbBySlug[suburbSlug];
      if (!cityId || !suburbId) {
        audit({ event: 'missing-relation', placeId: p.placeId, name: p.name, city: p.city, suburb: p.suburb, hasCity: !!cityId, hasSuburb: !!suburbId });
        failed++;
        continue;
      }

      const details = await placeDetails(p.placeId);
      const data = buildVenueData(p, details, cityId, suburbId);

      // Idempotency: match on googlePlaceId for real IDs; name+suburb for synthetic
      const existing = await instance.documents('api::venue.venue').findMany({
        filters: isSyntheticPlaceId(p.placeId)
          ? { name: { $eq: p.name }, suburb: { slug: { $eq: `${kebab(p.city)}-${kebab(p.suburb)}` } } }
          : { googlePlaceId: { $eq: p.placeId } },
        pagination: { pageSize: 1 },
        status: 'published',
      });

      if (DRY) {
        audit({ event: existing.length ? 'dry-update' : 'dry-create', placeId: p.placeId, name: p.name, hasDetails: !!details, photos: details?.photos?.length || 0, data });
        existing.length ? updated++ : created++;
        continue;
      }

      let venueDocId;
      try {
        if (existing.length) {
          await instance.documents('api::venue.venue').update({
            documentId: existing[0].documentId,
            data,
            status: 'published',
          });
          venueDocId = existing[0].documentId;
          updated++;
          audit({ event: 'updated', placeId: p.placeId, documentId: venueDocId, name: p.name });
        } else {
          const v = await instance.documents('api::venue.venue').create({
            data,
            status: 'published',
          });
          venueDocId = v.documentId;
          created++;
          audit({ event: 'created', placeId: p.placeId, documentId: venueDocId, name: p.name });
        }
      } catch (e) {
        failed++;
        audit({ event: 'venue-error', placeId: p.placeId, name: p.name, error: e.message });
        continue;
      }

      // VenuePhoto — replace-all per MERGE_POLICY.md photoAttributions: places
      if (venueDocId && details?.photos?.length) {
        try {
          const existingPhotos = await instance.documents('api::venue-photo.venue-photo').findMany({
            filters: { venue: { documentId: { $eq: venueDocId } }, source: { $eq: 'google_places' } },
            pagination: { pageSize: 50 },
          });
          for (const ph of existingPhotos) {
            await instance.documents('api::venue-photo.venue-photo').delete({ documentId: ph.documentId });
            photosReplaced++;
          }
          const take = details.photos.slice(0, 10);
          for (let i = 0; i < take.length; i++) {
            await instance.documents('api::venue-photo.venue-photo').create({
              data: buildPhotoData(venueDocId, take[i], i),
            });
            photosCreated++;
          }
        } catch (e) {
          audit({ event: 'photo-error', venueDocId, error: e.message });
        }
      }

      // Gentle pacing vs Places quota (~8 req/sec max)
      if (!NO_PLACES) await new Promise((r) => setTimeout(r, 120));
    }

    console.log(
      `[${DRY ? 'DRY-RUN' : 'APPLY'}] Venues: created=${created} updated=${updated} failed=${failed} | ` +
      `Photos: created=${photosCreated} replaced=${photosReplaced}`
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
