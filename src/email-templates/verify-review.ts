export const verifyReviewEmail = (opts: {
  authorName: string;
  venueName: string;
  verifyUrl: string;
}) => ({
  subject: `Confirm your Rub Ratings review of ${opts.venueName}`,
  text: `
Hi ${opts.authorName},

Thanks for reviewing ${opts.venueName} on Rub Ratings.

Please confirm your email to submit your review:
${opts.verifyUrl}

This link expires in 24 hours. If you didn't submit a review, ignore this email.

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
    .btn { display: inline-block; background: #C4513A; color: #F5EDD6 !important; text-decoration: none;
           padding: 14px 28px; border-radius: 6px; font-weight: 600; font-size: 15px; margin: 8px 0 20px; }
    .footer { font-size: 12px; color: #888; padding: 0 32px 24px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header"><h1>Rub · Ratings</h1></div>
    <div class="body">
      <p>Hi ${opts.authorName},</p>
      <p>Thanks for reviewing <strong>${opts.venueName}</strong>. One click to confirm your email and your review enters our moderation queue.</p>
      <a class="btn" href="${opts.verifyUrl}">Confirm my review</a>
      <p>This link expires in 24 hours.</p>
    </div>
    <div class="footer">If you didn't submit a review, ignore this email. © Rub Ratings</div>
  </div>
</body>
</html>
`.trim(),
});
