import { afterEach, expect, it, vi } from "vitest";
import { workWorld } from "@/test/work";
import { manageWhatsApp, savedWhatsApp, whatsAppConfig } from "./whatsapp";
import { sendWhatsAppMessage } from "@/lib/whatsapp/client";
import { GET, POST } from "@/app/api/webhooks/whatsapp/route";
import { createHmac } from "node:crypto";

afterEach(() => vi.unstubAllGlobals());

it("isolates verified credentials, sends with the saved phone ID and authenticates callbacks", async () => {
  const {manager} = await workWorld();
  const other = await workWorld();
  const admin = {...manager, roles:["Super Admin"]};
  const config = { phoneId:"123456789", version:"v22.0", token:"test-only-token", appSecret:"sample-secret", verifyToken:"sample-verify", webhook:"on" };
  const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({id:config.phoneId}))
    .mockResolvedValueOnce(Response.json({messages:[{id:"message"}]}))
    .mockResolvedValueOnce(new Response(null,{status:403}));
  vi.stubGlobal("fetch", fetchMock);
  await expect(manageWhatsApp(manager,config)).rejects.toMatchObject({code:"FORBIDDEN"});
  expect(await manageWhatsApp(admin,config)).toBe("saved");
  expect(await savedWhatsApp(other.manager.companyId)).toBeNull();
  await sendWhatsAppMessage({to:"1234567890", message:"Test"},await whatsAppConfig(admin.companyId));
  expect(fetchMock.mock.calls[1][0]).toBe("https://graph.facebook.com/v22.0/123456789/messages");
  expect(await manageWhatsApp(admin,{...config,token:"wrong-token"})).toBe("failed");
  expect((await savedWhatsApp(admin.companyId))?.token).toBe(config.token);
  const url = "https://example.test/api/webhooks/whatsapp?company=" + admin.companyId;
  expect((await GET(new Request(url + "&hub.mode=subscribe&hub.verify_token=sample-verify&hub.challenge=verified"))).status).toBe(200);
  expect((await POST(new Request(url,{method:"POST",body:"{}"}))).status).toBe(401);
  const sig = "sha256=" + createHmac("sha256",config.appSecret).update("{}").digest("hex");
  expect((await POST(new Request(url,{method:"POST",body:"{}",headers:{"x-hub-signature-256":sig}}))).status).toBe(200);
  await manageWhatsApp(admin,null);
  expect(await savedWhatsApp(admin.companyId)).toBeNull();
});
