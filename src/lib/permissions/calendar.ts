import type { Actor } from "@/lib/auth/actor";

// Administrators see scoped company work. Plain employees see their assignments.
export function canUseCalendar(actor: Pick<Actor, "employeeId" | "roles">) {
  return actor.roles.includes("Super Admin") || (Boolean(actor.employeeId) && actor.roles.length === 1 && actor.roles[0] === "Employee");
}
