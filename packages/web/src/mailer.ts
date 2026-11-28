import nodemailer from "nodemailer";
import type { SmtpConfig } from "./config.js";

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

/** Codes go to the server log. Only for a development machine: nobody receives an email. */
export class ConsoleMailer implements Mailer {
  constructor(private readonly log: (m: string) => void = console.log) {}
  async send(to: string, subject: string, text: string): Promise<void> {
    this.log(`[mail to ${to}] ${subject}\n${text}`);
  }
}

type Transport = Pick<ReturnType<typeof nodemailer.createTransport>, "sendMail" | "verify">;

/** Real email over SMTP (any provider: Gmail app password, Brevo, Mailgun, SES, your own server). */
export class SmtpMailer implements Mailer {
  private readonly transport: Transport;
  constructor(private readonly cfg: SmtpConfig, transport?: Transport) {
    this.transport =
      transport ??
      nodemailer.createTransport(
        cfg.url
          ? cfg.url
          : {
              host: cfg.host,
              port: cfg.port,
              secure: cfg.secure,
              ...(cfg.user ? { auth: { user: cfg.user, pass: cfg.pass ?? "" } } : {}),
              connectionTimeout: 10_000,
              greetingTimeout: 10_000,
              socketTimeout: 20_000,
            },
      );
  }

  /** Checks the login and the connection once at start so a wrong password shows up in the log at once. */
  async verify(): Promise<void> {
    await this.transport.verify();
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    // Header injection: a recipient or subject must be one line.
    if (/[\r\n]/.test(to) || /[\r\n]/.test(subject)) throw new Error("invalid mail header");
    await this.transport.sendMail({ from: this.cfg.from, to, subject, text });
  }
}

export class MailerConfigError extends Error {}

/** SMTP when configured. Without it, production refuses to start: codes in a log help nobody sign up. */
export function chooseMailer(opts: { smtp?: SmtpConfig; production: boolean; allowConsoleMail: boolean; log: (m: string) => void }): Mailer {
  if (opts.smtp) return new SmtpMailer(opts.smtp);
  if (opts.production && !opts.allowConsoleMail) {
    throw new MailerConfigError(
      "No email transport is set. Verification and password-reset codes would only be written to the log, so nobody could sign up. " +
        "Set WEB_SMTP_HOST (and WEB_SMTP_PORT, WEB_SMTP_USER, WEB_SMTP_PASS, WEB_MAIL_FROM) or WEB_SMTP_URL.",
    );
  }
  opts.log("web: no SMTP configured; verification codes are written to this log (development only)");
  return new ConsoleMailer(opts.log);
}
