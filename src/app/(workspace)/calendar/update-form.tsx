"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { addCommentAction, uploadAttachmentAction } from "../tasks/collab-actions";
import { postCustomCalendarUpdateAction } from "./actions";

export function UpdateForm({ tasks, initialTask, comment, attach, today }: {
  tasks: { id: string; label: string }[];
  initialTask?: string;
  comment: boolean;
  attach: boolean;
  today: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [lastSelection, setLastSelection] = useState(initialTask);
  const [task, setTask] = useState(initialTask ?? "");
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [postedMode, setPostedMode] = useState<"custom" | "task" | null>(null);
  const [pending, start] = useTransition();
  // Preserve a draft while changing dates. Never silently move it to another task.
  if (initialTask !== lastSelection) {
    setLastSelection(initialTask);
    if (initialTask && initialTask !== task) {
      if (body.trim() || file) setError("You have a draft. Choose a different task below to move it.");
      else {
        setTask(initialTask);
        setPostedMode(null);
        setError("");
      }
    }
  }
  function clearFile() {
    setFile(undefined);
    if (input.current) input.current.value = "";
  }
  function post() {
    setError("");
    setPostedMode(null);
    if (!body.trim() && !file) return;
    if (file && (!file.size || file.size > 10 * 1024 * 1024)) {
      setError("Choose a non-empty file up to 10 MB.");
      return;
    }
    start(async () => {
      if (!task) {
        const data = new FormData();
        if (body.trim()) data.set("body", body);
        if (file) data.set("file", file);
        const result = await postCustomCalendarUpdateAction({}, data);
        if (!result.ok) return setError(result.error ?? "Update failed.");
        clearFile();
        setBody("");
        setPostedMode("custom");
        return;
      }
      const data = new FormData();
      data.set("taskId", task);
      if (file) {
        data.set("file", file);
        const upload = await uploadAttachmentAction({}, data);
        if (!upload.ok) return setError(upload.error ?? "Upload failed.");
        clearFile();
        data.delete("file");
      }
      if (body.trim()) {
        data.set("body", body);
        const result = await addCommentAction({}, data);
        if (!result.ok) return setError((file ? "File uploaded. " : "") + (result.error ?? "Comment failed."));
        setBody("");
      }
      setPostedMode("task");
    });
  }
  return (
    <form className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); post(); }}
      onChange={() => { setPostedMode(null); setError(""); }}>
      <label className="grid min-w-0 gap-1.5 text-sm">Task (optional)
      <select disabled={pending} aria-label="Task for update" className={inputClass + " min-w-0"} value={task} onChange={e => setTask(e.target.value)}>
        <option value="">Custom update (no task / project)</option>
        {tasks.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      </label>
      {comment && <label className="grid gap-1.5 text-sm">Work report or comment
        <textarea rows={4} disabled={pending} className={inputClass + " resize-y font-normal"} maxLength={4000}
          placeholder={task ? "What did you finish? What’s next?" : "Share a daily or custom update without picking a project"} value={body} onChange={e => setBody(e.target.value)} />
      </label>}
      {file && <div className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-2 text-sm">
        <span className="min-w-0 truncate">{file.name}</span>
        <button type="button" disabled={pending} className="text-danger" onClick={clearFile}>Remove</button>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {attach && <>
          <input hidden ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.pptx,.csv,.txt"
            onChange={e => setFile(e.target.files?.[0])} />
          <button type="button" className={buttonClass("secondary","px-3!")} disabled={pending} onClick={() => input.current?.click()}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="m20 11-8 8a6 6 0 0 1-8.5-8.5l8-8a4 4 0 0 1 5.7 5.7l-8 8a2 2 0 0 1-2.8-2.8L14 6"/>
            </svg>
            {file ? "Replace file" : "Attach file"}
          </button>
        </>}
        <button type="submit" disabled={pending || (!body.trim() && !file)} className={buttonClass("primary","ml-auto px-3!")}>
          {pending ? "Posting…" : "Post update"}
        </button>
      </div>
      <p className="text-xs text-muted">{attach && "Files up to 10 MB. "}{task ? "Visible to everyone with task access." : "Custom updates are visible to you and administrators."}</p>
      {error && <p role="alert">{error}</p>}
      {postedMode && <p role="status" className="text-sm text-primary-ink">{postedMode === "custom" ? "Custom update posted." : "Update posted to the task."} <Link className="underline" href={"/calendar?date=" + today + "#updates"}>View today’s updates</Link></p>}
    </form>
  );
}
