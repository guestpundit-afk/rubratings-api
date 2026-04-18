// import type { Core } from '@strapi/strapi';

const PUBLIC_READ_ACTIONS: Record<string, string[]> = {
  'api::city.city': ['find', 'findOne'],
  'api::suburb.suburb': ['find', 'findOne'],
  'api::service-type.service-type': ['find', 'findOne'],
  'api::condition.condition': ['find', 'findOne'],
  'api::cluster.cluster': ['find', 'findOne'],
  'api::therapist.therapist': ['find', 'findOne'],
  'api::venue.venue': ['find', 'findOne'],
  'api::venue-photo.venue-photo': ['find', 'findOne'],
  'api::review.review': ['find', 'findOne'],
};

export default {
  register(/* { strapi } */) {},

  async bootstrap({ strapi }: { strapi: any }) {
    const publicRole = await strapi.db
      .query('plugin::users-permissions.role')
      .findOne({ where: { type: 'public' } });
    if (!publicRole) {
      strapi.log.warn('[bootstrap] Public role not found — skipping permission grants');
      return;
    }

    let granted = 0;
    for (const [uid, actions] of Object.entries(PUBLIC_READ_ACTIONS)) {
      for (const action of actions) {
        const actionId = `${uid}.${action}`;
        const existing = await strapi.db
          .query('plugin::users-permissions.permission')
          .findOne({ where: { action: actionId, role: publicRole.id } });
        if (existing) continue;
        await strapi.db.query('plugin::users-permissions.permission').create({
          data: { action: actionId, role: publicRole.id },
        });
        granted++;
      }
    }
    if (granted) strapi.log.info(`[bootstrap] Granted ${granted} public read permissions`);
  },
};
