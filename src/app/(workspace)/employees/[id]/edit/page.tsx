import { AccountStatus } from "../../account-status";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ControlPanel, sheetClass } from "@/components/ui/odoo";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getEmployee } from "@/modules/employees";
import { EditEmployeeForm } from "./edit-employee-form";

export const metadata = { title: "Edit employee" };

export default async function EditEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  if (!can(actor, "employees.update")) {
    return <p role="alert" className="rounded-lg bg-warning-soft px-5 py-4 font-medium text-warning">Only admins can edit employees.</p>;
  }
  let e;
  try {
    e = await getEmployee(actor, id);
  } catch (err) {
    if (err instanceof DomainError && err.code === "NOT_FOUND") notFound();
    throw err;
  }
  return (
    <div className="flex flex-col gap-4">
      <ControlPanel crumbs={[{ label: e.fullName, href: `/employees/${id}` }, { label: "Edit employee" }]} description={<>{e.employeeCode}. Teams are changed from the Team tab.</>} />
      <div data-sheet className={`${sheetClass} max-w-[720px] flex flex-col gap-5`}>
      <EditEmployeeForm id={id} fullName={e.fullName} workEmail={e.workEmail} phone={e.phone} designation={e.designation} department={e.department} joiningDate={e.joiningDate} employmentType={e.employmentType} internshipEndDate={e.internshipEndDate} internshipMentor={e.internshipMentor} />
      <div className="border-t border-border pt-4">
        <AccountStatus actor={actor} employee={e} />
      </div>
      </div>
    </div>
  );
}
