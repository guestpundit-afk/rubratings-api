import { reviewApprovedEmail } from '../../../../email-templates/review-approved';

const REVIEW_UID = 'api::review.review' as const;
const VENUE_UID  = 'api::venue.venue'   as const;

async function refreshVenueRating(venueDocumentId: string) {
  const reviews = await strapi.documents(REVIEW_UID).findMany({
    filters: {
      venue:    { documentId: { $eq: venueDocumentId } },
      status:   { $eq: 'approved' },
      verified: { $eq: true },
    },
    fields: ['rating'],
  });

  const count = reviews.length;
  const avg   = count > 0
    ? parseFloat((reviews.reduce((s: number, r: any) => s + r.rating, 0) / count).toFixed(2))
    : 0;

  await strapi.documents(VENUE_UID).update({
    documentId: venueDocumentId,
    data: { ratingAverage: avg, ratingCount: count } as any,
  });
}

export default {
  async afterUpdate(event: any) {
    const { result } = event;

    if (result?.status !== 'approved' || !result?.verified) return;

    const venueDocumentId = result?.venue?.documentId;
    if (venueDocumentId) {
      await refreshVenueRating(venueDocumentId);
    }

    try {
      const venue = venueDocumentId
        ? await strapi.documents(VENUE_UID).findOne({
            documentId: venueDocumentId,
            fields: ['name', 'slug'],
            populate: {
              suburb: { fields: ['slug'] },
              city:   { fields: ['slug'] },
            },
          })
        : null;

      if (result?.authorEmail && venue) {
        const reviewUrl = `${process.env.PUBLIC_URL}/venue/${venue.slug}`;
        const tpl = reviewApprovedEmail({
          authorName: result.authorName ?? 'there',
          venueName:  venue.name,
          reviewUrl,
        });
        await strapi.plugin('email').service('email').send({
          to: result.authorEmail,
          ...tpl,
        });
      }
    } catch (err) {
      strapi.log.warn('[review lifecycle] approval email failed:', err);
    }
  },
};
