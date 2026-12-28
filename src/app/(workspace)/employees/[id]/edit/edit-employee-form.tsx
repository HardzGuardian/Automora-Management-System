"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Field, fieldAria } from "@/components/ui/field";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { updateEmployeeAction, type EditEmployeeState } from "../../actions";

const initial: EditEmployeeState = {};

type Props = {
  id: string;
  fullName: string;
  workEmail: string;
  phone: string | null;
  designation: string | null;
  department: string | null;
  joiningDate: string | null;
  employmentType: "Employee" | "Internship";
  internshipEndDate: string | null;
  internshipMentor: string | null;
};

const FIELDS = [
  { name: "fullName", label: "Full name", type: "text", required: true },
  { name: "workEmail", label: "Work email", type: "email", required: true },
  { name: "designation", label: "Designation", type: "text", required: false },
  { name: "department", label: "Department", type: "text", required: false },
  { name: "phone", label: "Phone", type: "tel", required: false },
  { name: "joiningDate", label: "Joining date", type: "date", required: false },
] as const;

/** Edit a person's details. Inside the modal, saving closes it; on the full page it shows "Saved" and returns to the profile. */
export function EditEmployeeForm(p: Props) {
  const [state, action, pending] = useActionState(updateEmployeeAction, initial);
  const [employmentType, setEmploymentType] = useState(p.employmentType);
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (!state.saved) return;
    const dialog = ref.current?.closest("dialog");
    if (dialog) dialog.close();
    else router.push(`/employees/${p.id}`);
  }, [state.saved, p.id, router]);

  return (
    <form ref={ref} action={action} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={p.id} />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => {
          const error = state.fieldErrors?.[f.name]?.[0];
          const id = `ee-${f.name}`;
          const required = f.required || (f.name === "joiningDate" && employmentType === "Internship");
          return (
            <Field key={f.name} id={id} label={f.name === "joiningDate" && employmentType === "Internship" ? "Internship start date" : f.label} required={required} error={error}>
              <input
                id={id}
                name={f.name}
                type={f.type}
                required={required}
                defaultValue={p[f.name] ?? ""}
                maxLength={f.name === "workEmail" ? 254 : 120}
                className={inputClass}
                {...fieldAria(id, { error })}
              />
            </Field>
          );
        })}
      </div>
      <Field id="ee-employmentType" label="Employment type" required>
        <select id="ee-employmentType" name="employmentType" value={employmentType} onChange={(e) => setEmploymentType(e.target.value as "Employee" | "Internship")} className={inputClass}>
          <option value="Employee">Employee</option><option value="Internship">Internship</option>
        </select>
      </Field>
      {employmentType === "Internship" ? <div className="grid gap-4 sm:grid-cols-2">
        <Field id="ee-internshipEndDate" label="Internship end date" required error={state.fieldErrors?.internshipEndDate?.[0]}><input id="ee-internshipEndDate" name="internshipEndDate" type="date" defaultValue={p.internshipEndDate ?? ""} required className={inputClass} /></Field>
        <Field id="ee-internshipMentor" label="Mentor" error={state.fieldErrors?.internshipMentor?.[0]}><input id="ee-internshipMentor" name="internshipMentor" defaultValue={p.internshipMentor ?? ""} maxLength={120} className={inputClass} /></Field>
      </div> : null}
      <div>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Saving…" : "Save employee"}
        </button>
      </div>
    </form>
  );
}
