import { config } from "dotenv";

config({ quiet: true });

async function main() {
  const { env } = await import("../src/lib/env");
  const { sendEmail, verifySmtp } = await import("../src/lib/email/send");
  const to = process.argv[2] ?? "smtp-check@automora.local";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("Pass a valid recipient email address");
  if (!process.argv[2] && !/^smtps?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(env.SMTP_URL)) {
    throw new Error("Pass an explicit recipient when checking a non-local SMTP server");
  }
  await verifySmtp();
  await sendEmail({ to, subject: "Automora SMTP check", text: `Automora SMTP is working. Sent at ${new Date().toISOString()}.` });
  process.stdout.write(`SMTP accepted a check message for ${to}.\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`SMTP check failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
