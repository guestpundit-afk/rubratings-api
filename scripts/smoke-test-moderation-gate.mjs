#!/usr/bin/env node
/**
 * End-to-end smoke test for the review moderation gate.
 *
 *   Phase 1 (automated):  fetch first venue → POST /reviews/submit → 201
 *   Phase 2 (manual):     check Gmail, click verify link
 *   Phase 3 (prompted):   script polls Strapi for verified=true, then prints
 *                         the admin URL to flip status=approved
 *   Phase 4 (automated):  confirms venue.ratingAverage updated after approval
 *
 * Usage:
 *   node scripts/smoke-test-moderation-gate.mjs [email]
 *   node scripts/smoke-test-moderation-gate.mjs guestpundit@gmail.com
 *
 * Prereqs:
 *   - Strapi running on http://localhost:1337
 *   - Public role has `submit` + `find` permissions on review
 *   - At least one venue seeded
 *   - Admin API token in STRAPI_ADMIN_TOKEN env var (Settings → API Tokens → create "smoke-test" read-only)
 */

const STRAPI = process.env.STRAPI_URL ?? 'http://localhost:1337';
const EMAIL  = process.argv[2] ?? 'guestpundit@gmail.com';
const ADMIN_TOKEN = process.env.STRAPI_ADMIN_TOKEN;

const log = (s) => console.log(`\x1b[36m›\x1b[0m ${s}`);
const ok  = (s) => console.log(`\x1b[32m✓\x1b[0m ${s}`);
const err = (s) => console.log(`\x1b[31m✗\x1b[0m ${s}`);

async function main() {
  // ── Phase 1: fetch venue + submit review ─────────────────────────────────
  log(`Fetching a venue from ${STRAPI}/api/venues…`);
  const vRes = await fetch(`${STRAPI}/api/venues?pagination[pageSize]=1`);
  if (!vRes.ok) throw new Error(`GET /api/venues → ${vRes.status}`);
  const vJson = await vRes.json();
  const venue = vJson?.data?.[0];
  if (!venue) throw new Error('No venues seeded. Run scripts/seed-venues.js first.');
  ok(`Venue: ${venue.name} (${venue.documentId})`);

  log('Submitting review…');
  const sRes = await fetch(`${STRAPI}/api/reviews/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      venueDocumentId: venue.documentId,
      title:       'Smoke test — moderation gate',
      content:     'End-to-end test of the review submission pipeline. Expect verification email.',
      rating:      5,
      authorName:  'Smoke Tester',
      authorEmail: EMAIL,
    }),
  });

  const sJson = await sRes.json();
  if (sRes.status !== 201) {
    err(`POST /reviews/submit → ${sRes.status}: ${JSON.stringify(sJson)}`);
    process.exit(1);
  }
  ok(`Review created: ${sJson.reviewId}`);
  log(`→ Check ${EMAIL} for verification email (subject: "Confirm your Rub Ratings review…")`);
  log('→ Click the link. It should redirect to http://localhost:3000/review-confirmed');
  console.log();

  // ── Phase 2: rate-limit check ─────────────────────────────────────────────
  log('Testing rate limit (duplicate submit should 429)…');
  const dRes = await fetch(`${STRAPI}/api/reviews/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      venueDocumentId: venue.documentId,
      title: 'Duplicate', content: 'Should be blocked by rate limit.',
      rating: 1, authorName: 'Smoke', authorEmail: EMAIL,
    }),
  });
  if (dRes.status === 429) ok('Rate limit working (429 on second submit)');
  else err(`Expected 429, got ${dRes.status}`);
  console.log();

  // ── Phase 3: poll for verification (requires admin token to see private fields) ──
  if (!ADMIN_TOKEN) {
    log('STRAPI_ADMIN_TOKEN not set — skipping auto-verify polling.');
    log('Set it and re-run to auto-confirm verification, or check Admin UI manually:');
    log(`  ${STRAPI}/admin/content-manager/collection-types/api::review.review/${sJson.reviewId}`);
    return;
  }

  log('Polling for email verification (click the link in your inbox)…');
  const deadline = Date.now() + 5 * 60 * 1000; // 5 min
  let verified = false;
  while (Date.now() < deadline) {
    const rRes = await fetch(
      `${STRAPI}/api/reviews/${sJson.reviewId}?publicationState=preview`,
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
    );
    if (rRes.ok) {
      const rJson = await rRes.json();
      if (rJson?.data?.verified) { verified = true; break; }
    }
    process.stdout.write('.');
    await new Promise(r => setTimeout(r, 3000));
  }
  console.log();

  if (!verified) {
    err('Timed out waiting for verification (5 min). Check Ethereal/Gmail + SPF/DKIM.');
    process.exit(1);
  }
  ok('Email verified — review now in moderation queue.');
  log(`→ Flip status=approved in admin: ${STRAPI}/admin/content-manager/collection-types/api::review.review/${sJson.reviewId}`);

  // ── Phase 4: poll for approval + venue rating refresh ─────────────────────
  log('Polling for approval (flip status=approved in admin)…');
  const appDeadline = Date.now() + 5 * 60 * 1000;
  let approved = false;
  while (Date.now() < appDeadline) {
    const rRes = await fetch(
      `${STRAPI}/api/reviews/${sJson.reviewId}`,
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
    );
    if (rRes.ok) {
      const rJson = await rRes.json();
      if (rJson?.data?.status === 'approved') { approved = true; break; }
    }
    process.stdout.write('.');
    await new Promise(r => setTimeout(r, 3000));
  }
  console.log();
  if (!approved) { err('Timed out waiting for approval.'); process.exit(1); }
  ok('Review approved.');

  log('Checking venue rating was recalculated…');
  const v2 = await fetch(`${STRAPI}/api/venues/${venue.documentId}`).then(r => r.json());
  if (v2?.data?.ratingCount >= 1 && v2?.data?.ratingAverage > 0) {
    ok(`venue.ratingAverage=${v2.data.ratingAverage}, ratingCount=${v2.data.ratingCount}`);
    ok('Lifecycle hook fired — full pipeline green.');
  } else {
    err(`Expected ratingCount ≥ 1, got ${v2?.data?.ratingCount}. Lifecycle hook may not be firing.`);
    process.exit(1);
  }
}

main().catch(e => { err(e.message); process.exit(1); });
