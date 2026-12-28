"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef } from "react";
import { MoreOptions } from "@/components/forms/more-options";
import { Alert } from "@/components/ui/alert";
import { Field, fieldAria } from "@/components/ui/field";
import { FormActions } from "@/components/ui/form-actions";
import { formClass, inputClass } from "@/components/ui/styles";
import type { ClientDTO } from "@/modules/clients";
import { createClientAction, updateClientAction, type ClientFormState } from "./actions";

const initial: ClientFormState = {};
const MAIN = [
  { name: "name", label: "Client name", required: true },
  { name: "phone", label: "Phone", type: "tel", required: true },
] as const;
const MORE = [
  { name: "email", label: "Email", type: "email" },
  { name: "contactPerson", label: "Contact person" },
  { name: "address", label: "Address" },
  { name: "serviceType", label: "Service type", hint: "For example: web design, bookkeeping, support retainer." },
] as const;
type FieldDef = (typeof MAIN)[number] | (typeof MORE)[number];

export function ClientForm({ client }: { client?: ClientDTO }) {
  const [state, action, pending] = useActionState(client ? updateClientAction : createClientAction, initial);
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();

  // Inside the edit modal, saving closes it; on the standalone edit page it returns to the client.
  useEffect(() => {
    if (!client || !state.saved) return;
    const dialog = ref.current?.closest("dialog");
    if (dialog) dialog.close();
    else router.push(`/clients/${client.id}`);
  }, [client, state.saved, router]);

  const prefix = client ? "edit-" : "";
  const renderField = (f: FieldDef) => {
    const id = `${prefix}${f.name}`;
    const error = state.fieldErrors?.[f.name]?.[0];
    const hint = "hint" in f ? f.hint : undefined;
    return (
      <Field key={f.name} id={id} label={f.label} required={"required" in f} error={error} hint={hint}>
        <input
          id={id}
          name={f.name}
          type={"type" in f ? f.type : "text"}
          required={"required" in f}
          defaultValue={client ? (client[f.name] ?? "") : ""}
          className={inputClass}
          {...fieldAria(id, { error, hint })}
        />
      </Field>
    );
  };
  return (
    <form ref={ref} action={action} className={formClass}>
      {client ? <input type="hidden" name="id" value={client.id} /> : null}
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">Saved.</Alert> : null}
      {MAIN.map(renderField)}
      {client ? (
        <Field id="edit-status" label="Status" hint="Inactive clients stay on record but are hidden from new work.">
          <select id="edit-status" name="status" defaultValue={client.status} className={inputClass}>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </select>
        </Field>
      ) : null}
      <MoreOptions defaultOpen={MORE.some((f) => Boolean(client?.[f.name]))}>{MORE.map(renderField)}</MoreOptions>
      <FormActions
        label={client ? "Save changes" : "Create client"}
        pending={pending}
        cancelHref={client ? `/clients/${client.id}` : "/clients"}
      />
    </form>
  );
}
