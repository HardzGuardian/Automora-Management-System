import type { Actor } from "@/lib/auth/actor";
import type { EmployeeDTO } from "@/modules/employees";
import { can } from "@/lib/permissions";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { deactivateAction, reactivateAction, suspendAction } from "./actions";
import { DeleteEmployee } from "./delete-employee";

export function AccountStatus({ actor, employee }: { actor: Actor; employee: EmployeeDTO }) {
  const { id, fullName, employmentStatus } = employee;
  const other = actor.employeeId !== id;
  const manage = other && can(actor, "employees.deactivate");
  const suspend = other && can(actor, "users.suspend");
  const active = employmentStatus === "Active";
  const reactivate = manage && (employmentStatus === "Inactive" || (employmentStatus === "Suspended" && suspend));

  return (
    <section aria-label="Account status" className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-sm font-semibold">Account status</h2>
        <StatusBadge status={employmentStatus} />
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:gap-1 max-sm:[&_button]:px-2">
        {active && manage && (
          <ConfirmForm action={deactivateAction} label="Deactivate" title={`Deactivate ${fullName}?`}
            description="This ends their sessions and prevents sign-in and new assignments. Existing work and history are kept. You can reactivate them later."
            confirmLabel="Deactivate" askReason>
            <input type="hidden" name="id" value={id} />
          </ConfirmForm>
        )}
        {active && suspend && (
          <ConfirmForm action={suspendAction} label="Suspend" title={`Suspend ${fullName}?`}
            description="This immediately ends their sessions and blocks access. Their work and history are kept. Reactivation requires permission to manage suspensions."
            confirmLabel="Suspend" askReason>
            <input type="hidden" name="id" value={id} />
          </ConfirmForm>
        )}
        {active && manage && actor.roles.includes("Super Admin") && <DeleteEmployee id={id} name={fullName} />}
        {reactivate && (
          <form action={reactivateAction}>
            <input type="hidden" name="id" value={id} />
            <button type="submit" className={buttonClass("secondary")}>Reactivate</button>
          </form>
        )}
      </div>
    </section>
  );
}
