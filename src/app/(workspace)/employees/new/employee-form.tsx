"use client";

import { useActionState, useState } from "react";
import { MoreOptions } from "@/components/forms/more-options";
import { Alert } from "@/components/ui/alert";
import { Field, fieldAria } from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { formClass, inputClass } from "@/components/ui/styles";
import { createEmployeeAction, type EmployeeFormState } from "../actions";

const initial: EmployeeFormState = {};

const FIELDS: { name: string; label: string; type?: string; required?: boolean; hint?: string }[] = [
  { name: "fullName", label: "Full name", required: true },
  { name: "workEmail", label: "Work email", type: "email", required: true, hint: "Used to invite them to sign in later." },
  { name: "designation", label: "Designation" },
  { name: "joiningDate", label: "Joining date / internship start", type: "date" },
];
const MORE: typeof FIELDS = [
  { name: "phone", label: "Phone" },
  { name: "department", label: "Department", hint: "Normally comes from the person's team." },
];

export function EmployeeForm() {
  const [state, action, pending] = useActionState(createEmployeeAction, initial);
  const [employmentType, setEmploymentType] = useState<"Employee" | "Internship">("Employee");
  const renderField = (f: (typeof FIELDS)[number]) => {
    const error = state.fieldErrors?.[f.name]?.[0];
    const required = f.required || (f.name === "joiningDate" && employmentType === "Internship");
    return (
      <Field key={f.name} id={f.name} label={f.label} required={required} error={error} hint={f.hint}>
        <input
          id={f.name}
          name={f.name}
          type={f.type ?? "text"}
          required={required}
          className={inputClass}
          {...fieldAria(f.name, { error, hint: f.hint })}
        />
      </Field>
    );
  };
  return (
    <form action={action} className={formClass}>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {FIELDS.map(renderField)}
      <Field id="employmentType" label="Employment type" required>
        <select id="employmentType" name="employmentType" value={employmentType} onChange={(e) => setEmploymentType(e.target.value as "Employee" | "Internship")} className={inputClass}>
          <option value="Employee">Employee</option><option value="Internship">Internship</option>
        </select>
      </Field>
      {employmentType === "Internship" ? <>
        <Field id="internshipEndDate" label="Internship end date" required error={state.fieldErrors?.internshipEndDate?.[0]}><input id="internshipEndDate" name="internshipEndDate" type="date" required className={inputClass} /></Field>
        <Field id="internshipMentor" label="Mentor" error={state.fieldErrors?.internshipMentor?.[0]}><input id="internshipMentor" name="internshipMentor" maxLength={120} className={inputClass} /></Field>
      </> : null}
      <MoreOptions>{MORE.map(renderField)}</MoreOptions>
      <FormActions label="Create employee" pending={pending} cancelHref="/employees" />
    </form>
  );
}
