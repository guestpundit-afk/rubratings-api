export const reviewApprovedEmail = (opts: {
  authorName: string;
  venueName: string;
  reviewUrl: string;
}) => ({
  subject: `Your Rub Ratings review of ${opts.venueName} is live`,
  text: `
Hi ${opts.authorName},

Your review of ${opts.venueName} has been approved and is now live on Rub Ratings:
${opts.reviewUrl}

Thanks for helping the community find great massage.

— Rub Ratings
`.trim(),
  html: `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: Inter, sans-serif; color: #1A1A1A; background: #F5EDD6; margin: 0; padding: 0; }
    .wrap { max-width: 520px; margin: 40px auto; background: #fff; border-radius: 8px; overflow: hidden; }
    .header { background: #C4513A; padding: 28px 32px; }
    .header h1 { font-family: 'Playfair Display', Georgia, serif; color: #F5EDD6; font-size: 22px; margin: 0; }
    .body { padding: 32px; }
    .body p { font-size: 15px; line-height: 1.6; margin: 0 0 16px; }
    .btn { display: inline-block; background: #7A9E7E; color: #fff !important; text-decoration: none;
           padding: 14px 28px; border-radius: 6px; font-weight: 600; font-size: 15px; margin: 8px 0 20px; }
    .footer { font-size: 12px; color: #888; padding: 0 32px 24px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header"><h1>Rub · Ratings</h1></div>
    <div class="body">
      <p>Hi ${opts.authorName},</p>
      <p>Great news — your review of <strong>${opts.venueName}</strong> has been approved and is now live.</p>
      <a class="btn" href="${opts.reviewUrl}">See your review</a>
      <p>Thanks for helping the community find great massage in Australia.</p>
    </div>
    <div class="footer">© Rub Ratings</div>
  </div>
</body>
</html>
`.trim(),
});
