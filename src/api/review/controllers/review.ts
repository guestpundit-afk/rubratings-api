import { randomBytes } from 'crypto';
import { verifyReviewEmail } from '../../../email-templates/verify-review';

const REVIEW_UID = 'api::review.review' as const;
const VENUE_UID  = 'api::venue.venue'   as const;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export default {

  async submit(ctx: any) {
    const { title, content, rating, authorName, authorEmail,
            venueDocumentId, therapistDocumentId, serviceTypeDocumentId,
            visitDate, pricePaidAud } = ctx.request.body as Record<string, any>;

    const missing = (['title','content','rating','authorName','authorEmail','venueDocumentId'] as const)
      .filter(k => !ctx.request.body[k]);
    if (missing.length) return ctx.badRequest(`Missing: ${missing.join(', ')}`);

    if (rating < 1 || rating > 5)      return ctx.badRequest('rating must be 1–5');
    if (content.length < 20)           return ctx.badRequest('content must be ≥ 20 characters');
    if (content.length > 2000)         return ctx.badRequest('content must be ≤ 2000 characters');
    if (title.length > 100)            return ctx.badRequest('title must be ≤ 100 characters');
    if (authorName.length > 50)        return ctx.badRequest('authorName must be ≤ 50 characters');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail))
      return ctx.badRequest('authorEmail is invalid');

    const venue = await strapi.documents(VENUE_UID).findOne({
      documentId: venueDocumentId,
      fields: ['name', 'slug'],
      populate: { suburb: { fields: ['slug'] }, city: { fields: ['slug'] } },
    });
    if (!venue) return ctx.notFound('Venue not found');

    const windowStart = new Date(Date.now() - TOKEN_TTL_MS).toISOString();
    const recent = await strapi.documents(REVIEW_UID).findMany({
      filters: {
        authorEmail: { $eq: authorEmail },
        venue:  { documentId: { $eq: venueDocumentId } },
        createdAt: { $gt: windowStart },
      },
      fields: ['documentId'],
    });
    if (recent.length > 0) {
      return ctx.tooManyRequests(
        'You have already submitted a review for this venue in the last 24 hours.'
      );
    }

    const emailToken       = randomBytes(32).toString('hex');
    const emailTokenExpiry = new Date(Date.now() + TOKEN_TTL_MS).toISOString();

    const review = await strapi.documents(REVIEW_UID).create({
      data: {
        title,
        content,
        rating: parseInt(rating, 10),
        authorName,
        authorEmail,
        venue:       venueDocumentId,
        therapist:   therapistDocumentId   ?? null,
        serviceType: serviceTypeDocumentId ?? null,
        visitDate:   visitDate   ?? null,
        pricePaidAud: pricePaidAud ? parseInt(pricePaidAud, 10) : null,
        status:           'pending',
        verified:         false,
        emailToken,
        emailTokenExpiry,
      } as any,
    });

    const verifyUrl = `${process.env.STRAPI_URL}/api/reviews/verify?token=${emailToken}`;
    const tpl = verifyReviewEmail({ authorName, venueName: venue.name, verifyUrl });

    try {
      await strapi
        .plugin('email')
        .service('email')
        .send({ to: authorEmail, ...tpl });
    } catch (err) {
      strapi.log.error('[review.submit] email send failed:', err);
      return ctx.internalServerError('Could not send verification email. Please try again.');
    }

    ctx.status = 201;
    return ctx.send({
      message: 'Review submitted. Check your email to confirm.',
      reviewId: review.documentId,
    });
  },

  async verify(ctx: any) {
    const { token } = ctx.query as { token?: string };
    if (!token) return ctx.badRequest('token is required');

    const [review] = await strapi.documents(REVIEW_UID).findMany({
      filters: { emailToken: { $eq: token } } as any,
      fields: ['documentId', 'emailTokenExpiry', 'verified', 'authorEmail'] as any,
      populate: { venue: { fields: ['documentId'] } },
    });

    if (!review) return ctx.notFound('Token not found or already used.');
    if ((review as any).verified) return ctx.send({ message: 'Already verified.' });

    if (new Date() > new Date((review as any).emailTokenExpiry)) {
      await strapi.documents(REVIEW_UID).update({
        documentId: review.documentId,
        data: { emailToken: null, emailTokenExpiry: null } as any,
      });
      return ctx.gone('Verification link has expired. Please submit your review again.');
    }

    await strapi.documents(REVIEW_UID).update({
      documentId: review.documentId,
      data: {
        verified:         true,
        emailVerifiedAt:  new Date().toISOString(),
        emailToken:       null,
        emailTokenExpiry: null,
      } as any,
    });

    return ctx.redirect(`${process.env.PUBLIC_URL}/review-confirmed`);
  },

  async find(ctx: any) {
    const { venueDocumentId, page = 1, pageSize = 10 } = ctx.query as Record<string, any>;

    const filters: Record<string, any> = {
      status:   { $eq: 'approved' },
      verified: { $eq: true },
    };
    if (venueDocumentId) filters.venue = { documentId: { $eq: venueDocumentId } };

    const [reviews, total] = await Promise.all([
      strapi.documents(REVIEW_UID).findMany({
        filters,
        sort: 'createdAt:desc',
        fields: ['title','content','rating','authorName','visitDate','pricePaidAud','helpful','unhelpful','createdAt'],
        populate: { serviceType: { fields: ['name'] } },
        start: (parseInt(page, 10) - 1) * parseInt(pageSize, 10),
        limit: parseInt(pageSize, 10),
      }),
      strapi.documents(REVIEW_UID).count({ filters }),
    ]);

    return ctx.send({
      data: reviews,
      pagination: {
        page: parseInt(page, 10),
        pageSize: parseInt(pageSize, 10),
        pageCount: Math.ceil(total / parseInt(pageSize, 10)),
        total,
      },
    });
  },

  async findOne(ctx: any) {
    const { id } = ctx.params;
    const review = await strapi.documents(REVIEW_UID).findOne({
      documentId: id,
      filters: { status: { $eq: 'approved' }, verified: { $eq: true } } as any,
      fields: ['title','content','rating','authorName','visitDate','pricePaidAud','helpful','unhelpful','createdAt'],
      populate: { serviceType: { fields: ['name'] }, venue: { fields: ['name','slug'] } },
    });
    if (!review) return ctx.notFound();
    return ctx.send({ data: review });
  },

  async markHelpful(ctx: any) {
    const { id }     = ctx.params;
    const { helpful = true } = ctx.request.body as { helpful?: boolean };

    const review = await strapi.documents(REVIEW_UID).findOne({
      documentId: id, fields: ['helpful','unhelpful'],
    });
    if (!review) return ctx.notFound();

    const updated = await strapi.documents(REVIEW_UID).update({
      documentId: id,
      data: helpful
        ? { helpful:   ((review as any).helpful   ?? 0) + 1 }
        : { unhelpful: ((review as any).unhelpful ?? 0) + 1 },
    });

    return ctx.send(updated);
  },
};
