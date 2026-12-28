import "server-only";
import nodemailer from "nodemailer";
import { env } from "@/lib/env";

export type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

export type Email = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
};

export type SendEmailResult = {
  messageId: string;
};

/** SMTP delivery (Mailpit in dev). Throws on failure; callers decide whether that is fatal. */
export async function sendEmail(mail: Email): Promise<SendEmailResult> {
  const transport = nodemailer.createTransport(env.SMTP_URL);
  const info = await transport.sendMail({
    from: env.EMAIL_FROM,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    ...(mail.html ? { html: mail.html } : {}),
    ...(mail.attachments ? { attachments: mail.attachments } : {}),
  });
  if (info.accepted.length === 0) throw new Error("SMTP server did not accept the recipient");
  return { messageId: info.messageId || `smtp-${Date.now()}` };
}

export async function verifySmtp(): Promise<void> {
  const transport = nodemailer.createTransport(env.SMTP_URL);
  await transport.verify();
}
