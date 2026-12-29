import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { archiveEmployeeAction } from "./actions";

export function DeleteEmployee({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmForm action={archiveEmployeeAction} label="Delete"
      triggerClassName="text-danger! border-danger/30! hover:bg-danger/10!"
      title={`Delete ${name}?`}
      description="Move this employee to the recycle bin and block sign-in. Work and payment history stay intact. Restoring the profile leaves the account inactive."
      confirmLabel="Delete employee">
      <input type="hidden" name="id" value={id} />
    </ConfirmForm>
  );
}
