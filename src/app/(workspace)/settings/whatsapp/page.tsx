import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireActor } from "@/lib/auth/require-actor";
import { env } from "@/lib/env";
import { manageWhatsApp, savedWhatsApp } from "@/modules/settings";
import { inputClass, buttonClass } from "@/components/ui/styles";

const path = "/settings/whatsapp";
async function admin() {
  const actor = await requireActor();
  if (!actor.roles.includes("Super Admin")) notFound();
  return actor;
}
async function save(form: FormData) {
  "use server";
  const actor = await admin();
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const result = await manageWhatsApp(actor, text("action") === "remove" ? null : {
    phoneId: text("phoneId"), version: text("version"), token: text("token"),
    webhook: text("webhook"), appSecret: text("appSecret"), verifyToken: text("verifyToken"),
  }).catch(() => "error");
  revalidatePath(path);
  redirect(path + "?result=" + result);
}
const messages = {
  saved: "Phone number ID verified and settings saved.",
  removed: "Company credentials removed. Server defaults apply.",
  invalid: "Check the numeric phone ID, version and credentials. Delivery updates require both webhook fields.",
  failed: "Meta could not verify access to the phone number ID. Your previous settings are unchanged.",
  error: "Unable to save settings. Try again.",
};
export default async function WhatsApp({ searchParams }: { searchParams: Promise<{result?: string}> }) {
  const actor = await admin();
  const current = await savedWhatsApp(actor.companyId).catch(() => undefined);
  const { result } = await searchParams;
  const callback = new URL("/api/webhooks/whatsapp", env.APP_URL);
  callback.searchParams.set("company", actor.companyId);
  const defaults = Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
  return <section className="min-w-0 rounded-2xl border border-border bg-surface p-5 sm:p-7">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>WhatsApp Cloud API</h2>
      <span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-medium text-primary-ink">
        {current ? "Connected" : current === undefined ? "Reconnect required" : defaults ? "Server default" : "Not connected"}
      </span>
    </div>
    <p className="text-sm text-muted">Send quotations from your company WhatsApp number.</p>
    {result && Object.hasOwn(messages,result) && <p role="status" className="mt-4 rounded-lg bg-background p-3">{messages[result as keyof typeof messages]}</p>}
    <form action={save} className="mt-6 grid max-w-2xl gap-4">
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <label>Phone number ID<input className={inputClass} required name="phoneId" inputMode="numeric" defaultValue={current?.phoneId} /></label>
        <label>API version<input className={inputClass} required name="version" defaultValue={current?.version ?? env.WHATSAPP_API_VERSION} /></label>
      </div>
      <label>Access token<input className={inputClass} type="password" required={!current} name="token" autoComplete="new-password" /></label>
      <p className="text-sm text-muted">Credentials are encrypted. Leave secret fields blank to keep saved values for the same phone ID.</p>
      <fieldset className="grid min-w-0 gap-3 rounded-xl border border-border p-4">
        <label className="flex items-center gap-2"><input type="checkbox" name="webhook" defaultChecked={!!current?.appSecret} />Receive delivery and read updates</label>
        <p className="text-sm text-muted">Enable this option and enter both secrets to verify incoming updates from Meta.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>App secret<input type="password" name="appSecret" className={inputClass} autoComplete="new-password" /></label>
          <label>Verify token<input type="password" name="verifyToken" className={inputClass} autoComplete="new-password" /></label>
        </div>
        <label>Webhook callback URL<input readOnly value={callback.href} className={inputClass} /></label>
        {callback.protocol !== "https:" && <p className="text-sm text-muted">Use your public HTTPS domain in place of localhost when setting up Meta callbacks.</p>}
      </fieldset>
      <button className={buttonClass("primary") + " w-fit"}>Verify and save</button>
    </form>
    {(current || current === undefined) && <details className="mt-6 border-t border-border pt-4">
      <summary className="cursor-pointer text-danger">Disconnect WhatsApp</summary>
      <p className="my-3">Remove company credentials and revert to the server default?</p>
      <form action={save}><button name="action" value="remove">Confirm disconnect</button></form>
    </details>}
  </section>;
}
