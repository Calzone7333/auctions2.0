import nodemailer from 'nodemailer';

/** True when every SMTP setting registration needs is present. Says nothing about whether the server accepts them. */
export const smtpConfigured = (smtp) => Boolean(smtp?.host && smtp.user && smtp.password && smtp.from);

/**
 * Registration verification email over SMTP, the delivery method the other application uses (Spring JavaMail,
 * STARTTLS). Plain text, like the other application. The code is shown on its own line, and the link only fills
 * the code in on the "Verify your email" page; the user can also type it.
 *
 * nodemailer is configured not to read local files or fetch URLs, and to require TLS (STARTTLS on 587, or TLS on 465).
 */
export function createSmtpMailer(cfg, { createTransport = nodemailer.createTransport } = {}) {
  let transport;
  const getTransport = () => (transport ??= createTransport({
    host: cfg.smtp.host,
    port: cfg.smtp.port,
    secure: cfg.smtp.secure,
    requireTLS: !cfg.smtp.secure,
    auth: { user: cfg.smtp.user, pass: cfg.smtp.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  }));

  return {
    async sendVerificationEmail({ to, fullName, code }) {
      const link = `${cfg.appBaseUrl}/verify-email?email=${encodeURIComponent(to)}&code=${code}`;
      await getTransport().sendMail({
        from: cfg.smtp.from,
        to,
        subject: 'Verify your email - Madras Auction',
        text: [
          `Hello${fullName ? ` ${fullName}` : ''},`,
          '',
          'Welcome to Madras Auction. Your email verification code is:',
          '',
          `    ${code}`,
          '',
          'Enter it on the "Verify your email" page, or open this link:',
          link,
          '',
          'If you did not create an account, please ignore this email.',
        ].join('\n'),
      });
    },
  };
}
