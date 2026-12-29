"use client";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEffect, useRef, useState, useTransition } from "react";
import { buttonClass } from "@/components/ui/styles";
import { bulkTasksAction } from "../actions";

export function BulkBar({ returnTo, people, statuses, canDelete }: {
  returnTo: string;
  people: { value: string; label: string }[];
  statuses: Record<string, string>;
  canDelete: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [op, setOp] = useState("");
  const [count, setCount] = useState(0);
  useEffect(() => {
    const list = form.current?.parentElement;
    if (!list) return;
    const sync = () => {
      const boxes = list.querySelectorAll<HTMLInputElement>('input[form="bulk-form"][name="taskId"]');
      const checked = Array.from(boxes).filter(box => box.checked).length;
      const master = list.querySelector<HTMLInputElement>('thead input[type="checkbox"]');
      if (master) {
        master.checked = checked > 0 && checked === boxes.length;
        master.indeterminate = checked > 0 && checked < boxes.length;
      }
      setCount(checked);
      if (!checked) setOp("");
    };
    sync();
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, [returnTo, people]);
  const select = "min-h-10 max-w-full rounded-lg border border-field bg-surface px-3 text-sm";
  return (
    <form ref={form} id="bulk-form" action={bulkTasksAction} aria-label="Bulk actions"
      onReset={() => setOp("")}
      className="hidden flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3 group-has-[input[name=taskId]:checked]/list:flex">
      <input type="hidden" name="returnTo" value={returnTo} />
      <span className="mr-2 text-sm font-medium">{count} selected</span>
      <select name="op" aria-label="Bulk action" value={op} onChange={e => setOp(e.target.value)} className={select} required>
        <option value="">Choose action</option>
        <option value="status">Change status</option>
        {people.length > 0 && <option value="assign">Add assignee</option>}
      </select>
      {op === "status" && <select required name="status" aria-label="New status" defaultValue="" className={select}>
        <option value="" disabled>Choose status</option>
        {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>}
      {op === "assign" && <select required name="employeeId" aria-label="Person to add" defaultValue="" className={select}>
        <option value="" disabled>Choose person</option>
        {people.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
      </select>}
      {op && <button className={buttonClass("primary")} type="submit">Apply</button>}
      {canDelete && <ConfirmDialog trigger="Delete" title={`Delete ${count} selected task${count === 1 ? "" : "s"}?`} confirmLabel="Delete tasks"
        description="Move all selected tasks to the recycle bin. Their files and history will be kept."
        triggerClassName="ml-auto text-danger! border-danger/30! hover:bg-danger/10!"
        onConfirm={() => {
          if (!form.current || pending) return;
          const data = new FormData(form.current);
          data.set("op", "archive");
          start(async () => { await bulkTasksAction(data); });
        }} />}
    </form>
  );
}
