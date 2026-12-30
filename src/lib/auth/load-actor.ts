import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  companies,
  employees,
  permissions,
  rolePermissions,
  roles,
  user,
  userRoles,
} from "@/db/schema";
import { DomainError } from "@/lib/errors";
import type { PermissionKey } from "@/lib/permissions/catalog";
import type { Actor } from "./actor";

/** Builds an Actor from the database. Rejects unknown and suspended users. */
export async function loadActor(userId: string): Promise<Actor> {
  const [u] = await db.select({
    id: user.id, companyId: user.companyId, banned: user.banned, banExpires: user.banExpires,
    timezone: companies.timezone, employeeId: employees.id,
  }).from(user)
    .innerJoin(companies, eq(companies.id, user.companyId))
    .leftJoin(employees, and(eq(employees.userId, user.id), eq(employees.companyId, user.companyId)))
    .where(eq(user.id, userId)).limit(1);
  if (!u) throw new DomainError("UNAUTHENTICATED", "Not signed in");

  const banActive = u.banned === true && (!u.banExpires || u.banExpires > new Date());
  if (banActive) throw new DomainError("FORBIDDEN", "This account is suspended");

  const rows = await db
    .select({ role: roles.name, key: permissions.key })
    .from(userRoles)
    .innerJoin(roles, and(eq(roles.id, userRoles.roleId), eq(roles.companyId, userRoles.companyId)))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .leftJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(eq(userRoles.userId, u.id), eq(roles.companyId, u.companyId)));

  return {
    userId: u.id,
    companyId: u.companyId,
    employeeId: u.employeeId,
    roles: [...new Set(rows.map((r) => r.role))],
    permissions: new Set(rows.flatMap((r) => (r.key ? [r.key as PermissionKey] : []))),
    timezone: u.timezone,
  };
}
