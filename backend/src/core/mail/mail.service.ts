import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { asRecord } from '../security/org-policy';
import { openSecret } from '../../modules/integrations/secret-box';

export type MailMessage = { to: string; toName?: string; subject: string; html: string; text: string };

type PlatformAccount = { apiKey: string; fromEmail: string; fromName: string };

type CompanyAccount = {
  host: string;
  port: number;
  user: string;
  password: string;
  fromEmail: string;
  fromName: string;
};

/**
 * Dos buzones.
 * El del servidor (Brevo) solo crea la cuenta de informática: Render gratis bloquea SMTP.
 * El de la empresa es el correo que ya usan, por SMTP, y manda el resto.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  get platformEnabled(): boolean {
    return this.platformAccount() != null;
  }

  companyReady(settings: unknown): boolean {
    const mail = asRecord(asRecord(settings).mail);
    const host = typeof mail.host === 'string' ? mail.host.trim() : '';
    const fromEmail = typeof mail.fromEmail === 'string' ? mail.fromEmail.trim() : '';
    const sealed = typeof mail.passwordSealed === 'string' ? mail.passwordSealed : '';
    return Boolean(host && fromEmail.includes('@') && sealed);
  }

  async sendPlatform(msg: MailMessage): Promise<boolean> {
    const account = this.platformAccount();
    if (!account) return false;
    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': account.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: account.fromEmail, name: account.fromName },
          to: [{ email: msg.to, ...(msg.toName ? { name: msg.toName } : {}) }],
          subject: msg.subject,
          htmlContent: msg.html,
          textContent: msg.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        this.logger.warn(`Brevo rechazó el correo (${res.status}): ${(await res.text()).slice(0, 300)}`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.warn(`No se pudo enviar el correo de Task Forge: ${String(e)}`);
      return false;
    }
  }

  async sendCompany(settings: unknown, msg: MailMessage): Promise<boolean> {
    const account = this.companyAccount(settings);
    if (!account) return false;
    try {
      const transport = nodemailer.createTransport({
        host: account.host,
        port: account.port,
        secure: account.port === 465,
        auth: { user: account.user, pass: account.password },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 15_000,
      });
      await transport.sendMail({
        from: { name: account.fromName, address: account.fromEmail },
        to: msg.toName ? { name: msg.toName, address: msg.to } : msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
      });
      return true;
    } catch (e) {
      this.logger.warn(`No se pudo enviar el correo de la empresa: ${String(e)}`);
      return false;
    }
  }

  private platformAccount(): PlatformAccount | null {
    const apiKey = this.config.get<string>('BREVO_API_KEY')?.trim();
    const fromEmail = this.config.get<string>('MAIL_FROM_EMAIL')?.trim();
    if (!apiKey || !fromEmail) return null;
    return {
      apiKey,
      fromEmail,
      fromName: this.config.get<string>('MAIL_FROM_NAME')?.trim() || 'Task Forge',
    };
  }

  private companyAccount(settings: unknown): CompanyAccount | null {
    const mail = asRecord(asRecord(settings).mail);
    const host = typeof mail.host === 'string' ? mail.host.trim() : '';
    const fromEmail = typeof mail.fromEmail === 'string' ? mail.fromEmail.trim() : '';
    const sealed = typeof mail.passwordSealed === 'string' ? mail.passwordSealed : '';
    const port = typeof mail.port === 'number' ? mail.port : 587;
    const user = typeof mail.user === 'string' && mail.user.trim() ? mail.user.trim() : fromEmail;
    if (!host || !fromEmail || !sealed) return null;
    try {
      const password = openSecret(sealed);
      if (!password) return null;
      const fromName = typeof mail.fromName === 'string' && mail.fromName.trim() ? mail.fromName.trim() : 'Task Forge';
      return { host, port, user, password, fromEmail, fromName };
    } catch {
      return null;
    }
  }
}
