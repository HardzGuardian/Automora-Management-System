import { redirect, notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/require-actor";
import { getSession } from "@/lib/auth/session";
import { storeProvider } from "@/modules/settings";
import { mailTransport, providerSchema, readProvider } from "@/lib/email/provider";
import { sendEmail } from "@/lib/email/send";
import { inputClass } from "@/components/ui/styles";

const path = "/settings/integrations";
async function admin() {
  const actor = await requireActor();
  if (!actor.roles.includes("Super Admin")) notFound();
  return actor;
}
const messages = {
  saved: "Connection verified and saved.",
  removed: "Company credentials removed. The server default will be used.",
  tested: "Your provider accepted the test message. Check your inbox.",
  failed: "Connection failed. Check your sender address and credentials. Existing settings were kept.",
  invalid: "Enter a valid email address and an app password or API key.",
  error: "Could not update settings. Try again.",
  rejected: "Test failed. Check sender verification and provider permissions.",
};
async function update(form: FormData) {
  "use server";
  const actor = await admin();
  const companyId = actor.companyId;
  const action = form.get("action");
  if (action === "test") {
    const to = (await getSession())?.user.email;
    try {
      if (!to || !(await readProvider(companyId))) throw new Error();
      await sendEmail({ companyId, to, subject: "Automora email test", text: "Your company email provider is connected." });
    } catch { redirect(path + "?result=rejected"); }
    redirect(path + "?result=tested");
  }
  const remove = action === "remove";
  const parsed = providerSchema.safeParse(Object.fromEntries(form));
  if (!remove && (!parsed.success || action !== "save")) redirect(path + "?result=invalid");
  const config = remove ? null : parsed.data;
  if (config) {
    try { await mailTransport(config).verify(); }
    catch { redirect(path + "?result=failed"); }
  }
  try {
    await storeProvider(actor, config ?? null);
  } catch { redirect(path + "?result=error"); }
  revalidatePath(path);
  redirect(path + (remove ? "?result=removed" : "?result=saved"));
}

export default async function Integrations({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const actor = await admin();
  const { result } = await searchParams;
  const current = await readProvider(actor.companyId).catch(() => undefined);
  const failed = current === undefined;
  const names = { gmail: "Gmail SMTP", resend: "Resend", sendgrid: "SendGrid" };
  return <section className="rounded-2xl border border-border bg-surface p-5 sm:p-7">
    <h2>Email providers</h2>
    <p className="text-muted">Company mail for invitations, password resets, notifications and quotations.</p>
    <div className="my-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-background p-4">
      <strong>{current ? names[current.provider] + " · " + current.from : failed ? "Unable to read credentials. Reconnect below." : "Using server default"}</strong>
      {current && <form action={update}><button name="action" value="test" className="rounded-lg border border-field bg-surface px-3 py-2">Send test to my email</button></form>}
    </div>
    {result && Object.hasOwn(messages, result) && <p role="status" className="mb-4 font-medium">{messages[result as keyof typeof messages]}</p>}
    <form action={update} className="grid max-w-xl gap-4">
      <label>Provider<select className={inputClass} name="provider" defaultValue={current?.provider ?? "gmail"}>
        {Object.entries(names).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Sender email<input className={inputClass} required type="email" name="from" defaultValue={current?.from} /></label>
      <label>App password or API key<input className={inputClass} required name="secret" type="password" autoComplete="new-password" /></label>
      <p className="text-sm text-muted">For Gmail, use your Google app password. For Resend or SendGrid, use a sending API key and a verified sender. Saved credentials are encrypted and never shown here.</p>
      <button className="w-fit rounded-lg bg-primary px-4 py-2.5 font-medium text-white" name="action" value="save">Verify and save</button>
    </form>
    {(current || failed) && <details className="mt-6 border-t border-border pt-4">
      <summary className="cursor-pointer text-danger">Disconnect provider</summary>
      <p className="my-3">Remove the saved credentials and return to the server default?</p>
      <form action={update}><button name="action" value="remove">Confirm disconnect</button></form>
    </details>}
  </section>;
}
