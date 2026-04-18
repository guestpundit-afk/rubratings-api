'use strict';

// Composite indexes from Build package/SCHEMA_SPEC.md §4.13.
// Strapi v5 stores city/suburb as link tables, so the spec's logical
// (city, suburb) / (city, brandArchetype, fitScore DESC) / (tier, outreachStage)
// become the physical indexes below.

const INDEXES = [
  {
    name: 'venues_suburb_lnk_suburb_venue_idx',
    table: 'venues_suburb_lnk',
    sql: 'CREATE INDEX IF NOT EXISTS venues_suburb_lnk_suburb_venue_idx ON venues_suburb_lnk (suburb_id, venue_id)',
  },
  {
    name: 'suburbs_city_lnk_city_suburb_idx',
    table: 'suburbs_city_lnk',
    sql: 'CREATE INDEX IF NOT EXISTS suburbs_city_lnk_city_suburb_idx ON suburbs_city_lnk (city_id, suburb_id)',
  },
  {
    name: 'venues_archetype_score_idx',
    table: 'venues',
    sql: 'CREATE INDEX IF NOT EXISTS venues_archetype_score_idx ON venues (brand_archetype, fit_score DESC)',
  },
  {
    name: 'venues_tier_outreach_idx',
    table: 'venues',
    sql: 'CREATE INDEX IF NOT EXISTS venues_tier_outreach_idx ON venues (tier, outreach_stage)',
  },
];

async function up(knex) {
  const client = knex.client.config.client;
  if (client !== 'postgres') {
    return;
  }
  for (const { sql } of INDEXES) {
    await knex.raw(sql);
  }
}

async function down(knex) {
  const client = knex.client.config.client;
  if (client !== 'postgres') {
    return;
  }
  for (const { name } of INDEXES) {
    await knex.raw(`DROP INDEX IF EXISTS ${name}`);
  }
}

module.exports = { up, down };
