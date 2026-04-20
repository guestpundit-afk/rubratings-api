export default {
  routes: [
    // Public custom routes (no auth required)
    {
      method: 'POST',
      path: '/reviews/submit',
      handler: 'review.submit',
      config: { auth: false, middlewares: [] },
    },
    {
      method: 'GET',
      path: '/reviews/verify',
      handler: 'review.verify',
      config: { auth: false, middlewares: [] },
    },
    // Public read
    {
      method: 'GET',
      path: '/reviews',
      handler: 'review.find',
      config: { auth: false, policies: [] },
    },
    {
      method: 'GET',
      path: '/reviews/:id',
      handler: 'review.findOne',
      config: { auth: false, policies: [] },
    },
    {
      method: 'PATCH',
      path: '/reviews/:id/helpful',
      handler: 'review.markHelpful',
      config: { auth: false },
    },
  ],
};
