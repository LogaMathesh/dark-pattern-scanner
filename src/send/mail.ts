import nodemailer from 'nodemailer';

/** Listed under "Email ID" on https://consumerhelpline.gov.in/public/contact, read on 23 December 2026. The page does not say it takes complaints. */
export const HELPLINE_EMAIL = 'nch-ca@gov.in';

export interface Mail { user: string; password: string; name: string; subject: string; text: string; pdf: Buffer; filename: string; /** Goes to the sender instead of the helpline. */ test: boolean }

/** An error whose text is safe and useful to show. "unsure" means the mail may have gone out. */
export class MailError extends Error { constructor(message: string, readonly unsure = false) { super(message); } }

// Only the automated tests may replace Gmail, and only with a server on this computer.
const testPort = () => process.env.DPS_TEST_MODE === '1' ? Number(process.env.DPS_TEST_SMTP_PORT) || 1 : 0;

/** Sends from the person's own Gmail. The recipient is not a parameter on purpose. */
export async function sendMail(m: Mail): Promise<{ to: string; messageId: string }> {
  const user = m.user.trim(), pass = m.password.replace(/\s/g, '');
  if (!/^[^\s@<>",;:]+@[^\s@<>",;:]+\.[a-z]{2,}$/i.test(user)) throw new MailError('Enter your full Gmail address.');
  if (!/^[a-z]{16}$/i.test(pass)) throw new MailError('An app password has 16 letters. Your normal Gmail password will not work here.');
  const to = m.test ? user : HELPLINE_EMAIL, port = testPort();
  const transport = nodemailer.createTransport({
    ...(port ? { host: '127.0.0.1', port, secure: false, ignoreTLS: true } : { host: 'smtp.gmail.com', port: 465, secure: true }),
    auth: { user, pass }, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000, disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    // Signing in first, on its own, separates "nothing was sent" from "it may have been sent".
    try { await transport.verify(); } catch (e) {
      if ((e as { code?: string }).code === 'EAUTH') throw new MailError('Gmail did not accept that address and app password. Nothing was sent. Check both, or create a new app password.');
      throw new MailError('Gmail could not be reached. Nothing was sent. Check your internet connection and try again.');
    }
    try {
      const r = await transport.sendMail({
        from: { name: m.name.replace(/[\r\n]/g, ' '), address: user }, to, subject: `${m.test ? 'TEST, not sent to the helpline: ' : ''}${m.subject}`,
        text: m.text, attachments: [{ filename: m.filename, content: m.pdf, contentType: 'application/pdf' }],
      });
      return { to, messageId: r.messageId };
    } catch (e) {
      const { code = '', responseCode = 0 } = e as { code?: string; responseCode?: number };
      if (responseCode >= 400 && /^(EENVELOPE|EMESSAGE|EAUTH)$/.test(code)) throw new MailError('Gmail refused the message. Nothing was sent. Try again later, or use WhatsApp or the portal.');
      throw new MailError('The connection to Gmail broke off, so it is not certain whether the email went out. Look in your Gmail "Sent" folder before you try again.', true);
    }
  } finally { transport.close(); }
}
