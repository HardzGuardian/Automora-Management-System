"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Icon } from "@/components/ui/icons";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { updateProjectOwnersAction } from "../../actions";

type Person = { id: string; name: string; designation?: string | null; code?: string };

export function ProjectOwnersForm({
  projectId,
  people,
  initialOwnerIds,
}: {
  projectId: string;
  people: Person[];
  initialOwnerIds: string[];
}) {
  const [selected, setSelected] = useState<string[]>(initialOwnerIds);
  const [query, setQuery] = useState("");
  const [state, action, pending] = useActionState(updateProjectOwnersAction, {});

  const q = query.trim().toLowerCase();
  const filtered = q
    ? people.filter((p) => [p.name, p.designation, p.code].some((v) => v?.toLowerCase().includes(q)))
    : people;
  const selectedSet = new Set(selected);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={projectId} />
      {selected.map((id) => (
        <input key={id} type="hidden" name="ownerIds" value={id} />
      ))}
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <div className="overflow-hidden rounded-lg border border-field bg-surface">
        <div className="relative flex items-center border-b border-border bg-background/40 px-3 py-2">
          <Icon name="search" size={16} className="pointer-events-none absolute left-6 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people by name, role or code"
            aria-label="Search project owners"
            className={cn(inputClass, "pl-9")}
          />
        </div>
        <div role="group" aria-label="Project owners" className="h-44 divide-y divide-border overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="m-0 px-3 py-6 text-center text-sm text-muted">
              No people match &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            filtered.map((p) => {
              const checked = selectedSet.has(p.id);
              return (
                <label
                  key={p.id}
                  className={cn(
                    "flex h-11 cursor-pointer items-center gap-3 px-3 text-sm transition-colors",
                    checked ? "bg-primary-soft/55" : "hover:bg-background",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelected((cur) => (cur.includes(p.id) ? cur.filter((id) => id !== p.id) : [...cur, p.id]))
                    }
                    className="size-4 shrink-0 accent-[var(--primary)]"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">{p.name}</span>
                  {p.designation || p.code ? (
                    <span className="hidden shrink-0 text-xs text-muted sm:inline">
                      {[p.designation, p.code].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                </label>
              );
            })
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted">
          {selected.length} {selected.length === 1 ? "owner" : "owners"} selected
        </span>
        <button type="submit" disabled={pending || selected.length === 0} className={buttonClass("primary")}>
          {pending ? "Saving…" : "Save owners"}
        </button>
      </div>
    </form>
  );
}
