import { it, expect } from "vitest";
import { workWorld } from "@/test/work";
import { storeProvider } from "./mail";
import { readProvider, seal, openProvider } from "@/lib/email/provider";

it("limits provider changes to admins and isolates credentials by company", async () => {
  const { manager } = await workWorld();
  const admin = { ...manager, roles: ["Super Admin"] };
  const config = { provider: "gmail" as const, from: "test@example.com", secret: "fake-test-password" };
  await expect(storeProvider(manager, config)).rejects.toMatchObject({code: "FORBIDDEN"});
  await storeProvider(admin, config);
  expect(await readProvider(admin.companyId)).toEqual(config);
  const encrypted = seal(admin.companyId, config);
  expect(encrypted).not.toContain(config.secret);
  expect(() => openProvider("another", encrypted)).toThrow();
  await storeProvider(admin, null);
  expect(await readProvider(admin.companyId)).toBeNull();
});
