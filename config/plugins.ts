import type { Core } from '@strapi/strapi';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
  email: {
    config: {
      provider: env('EMAIL_PROVIDER', 'nodemailer'),
      providerOptions:
        env('EMAIL_PROVIDER', 'nodemailer') === 'sendgrid'
          ? { apiKey: env('SENDGRID_API_KEY') }
          : {
              host: env('SMTP_HOST', 'smtp.ethereal.email'),
              port: env.int('SMTP_PORT', 587),
              // Port 465 = implicit TLS (SSL). Port 587 = STARTTLS (secure:false, upgrades on connect).
              secure: env.int('SMTP_PORT', 587) === 465,
              auth: {
                user: env('SMTP_USER', ''),
                pass: env('SMTP_PASS', ''),
              },
            },
      settings: {
        defaultFrom: env('EMAIL_FROM', 'noreply@rubratings.com.au'),
        defaultReplyTo: env('EMAIL_REPLY_TO', 'hello@rubratings.com.au'),
      },
    },
  },
});

export default config;
