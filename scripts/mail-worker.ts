import { config } from "dotenv";

config({ quiet: true });

async function main() {
  const { processPendingNotificationEmails } = await import("../src/modules/notifications/email");
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await processPendingNotificationEmails();
      if (result.sent || result.failures.length) {
        process.stdout.write(`Notification email: ${result.sent} sent, ${result.failures.length} failed.\n`);
      }
    } catch (error) {
      process.stderr.write(`Notification email worker failed: ${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      running = false;
    }
  };
  await run();
  setInterval(() => void run(), 60_000);
  process.stdout.write("Notification email worker running every minute.\n");
}

main().catch((error: unknown) => {
  process.stderr.write(`Notification email worker could not start: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
