"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireActor } from "@/lib/auth/require-actor";
import { toActionResult } from "@/lib/errors";
import { flashed } from "@/lib/flash";
import {
  addClientItem,
  addMember,
  changeOwner,
  deleteMilestone,
  listMembers,
  setMemberRole,
  setProjectOwners,
  updateProject,
  addProjectComment,
  assignProjectToTeam,
  unassignProjectFromTeam,
  changeProjectStatus,
  createMilestone,
  createProject,
  removeMember,
  setClientItemReceived,
  updateMilestone,
} from "@/modules/projects";
import { addProjectDocument, removeProjectDocument } from "@/modules/documents";
import { listTeamCards } from "@/modules/teams";
import { changeTaskStatus, createTask, getTask, setTaskAssignee } from "@/modules/tasks";

const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");
const nullable = (v: FormDataEntryValue | null) => (str(v).trim() === "" ? null : str(v).trim());
const uuid = z.string().uuid();

export async function changeStatusAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const to = z.enum(["Planning", "Active", "On Hold", "Completed", "Cancelled", "Archived"]).parse(fd.get("to"));
  await flashed(() => changeProjectStatus(actor, id, to));
  revalidatePath(`/projects/${id}`);
}

export async function addMemberAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  await flashed(() => addMember(actor, id, uuid.parse(fd.get("employeeId")), fd.get("role") === "viewer" ? "viewer" : "member"));
  revalidatePath(`/projects/${id}`);
}

export async function removeMemberAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  await flashed(() => removeMember(actor, id, uuid.parse(fd.get("employeeId"))));
  revalidatePath(`/projects/${id}`);
}

export async function addMilestoneAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  await flashed(() => createMilestone(actor, id, { name: str(fd.get("name")), dueDate: nullable(fd.get("dueDate")) }));
  revalidatePath(`/projects/${id}`);
}

export async function milestoneStatusAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const status = z.enum(["Pending", "In Progress", "Completed"]).parse(fd.get("status"));
  await flashed(() => updateMilestone(actor, id, uuid.parse(fd.get("milestoneId")), { status }));
  revalidatePath(`/projects/${id}`);
}

export async function assignProjectTeamAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const r = await toActionResult(() => assignProjectToTeam(actor, id, uuid.parse(fd.get("teamId"))));
  revalidatePath(`/projects/${id}`);
  if (!r.ok) redirect(`/projects/${id}?error=${encodeURIComponent(r.error.message)}`);
}

export async function unassignProjectTeamAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const r = await toActionResult(() => unassignProjectFromTeam(actor, id, uuid.parse(fd.get("teamId"))));
  revalidatePath(`/projects/${id}`);
  if (!r.ok) redirect(`/projects/${id}?error=${encodeURIComponent(r.error.message)}`);
}

export type SetupInput = {
  name: string;
  clientId: string;
  dueDate: string;
  description: string;
  teamId?: string;
  memberIds?: string[];
  ownerIds?: string[];
  startDate?: string;
  budgetAmount?: string;
  ownerEmployeeId?: string;
};
export type SetupResult =
  | { ok: true; id: string; teamLabel: string | null; people: string[]; teamError?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * Step one of the New project page: the details and optional people/team assignment. Documents follow one by one through
 * uploadProjectDocumentAction, because a Server Action request is limited to one upload's size.
 */
export async function createProjectSetupAction(input: SetupInput): Promise<SetupResult> {
  const actor = await requireActor();
  if (!input.name.trim()) return { ok: false, error: "Enter a project name.", fieldErrors: { name: ["Enter a project name."] } };
  const rawOwners =
    input.ownerIds && input.ownerIds.length > 0
      ? input.ownerIds
      : input.ownerEmployeeId?.trim()
        ? [input.ownerEmployeeId.trim()]
        : actor.employeeId
          ? [actor.employeeId]
          : [];
  const requestedOwners = [...new Set(rawOwners.map((id) => id.trim()).filter((id) => uuid.safeParse(id).success))];
  const ownerEmployeeId = requestedOwners[0];
  if (!ownerEmployeeId) {
    return {
      ok: false,
      error: "Choose at least one project owner.",
      fieldErrors: { ownerEmployeeId: ["Choose at least one active employee as a project owner."] },
    };
  }

  const requestedTeamId = input.teamId?.trim() || "";
  let selectedTeam: Awaited<ReturnType<typeof listTeamCards>>[number] | null = null;
  if (requestedTeamId) {
    const cards = await listTeamCards(actor, "projects.members.manage");
    selectedTeam = cards.find((t) => t.id === requestedTeamId) ?? null;
    if (!selectedTeam) return { ok: false, error: "That team is not available. Choose another." };
  }

  const ownerSet = new Set(requestedOwners);
  const requestedMembers = [...new Set((input.memberIds ?? []).map((id) => id.trim()).filter((id) => uuid.safeParse(id).success && !ownerSet.has(id)))];

  const clientId = input.clientId.trim() || null;
  const r = await toActionResult(() =>
    createProject(actor, {
      name: input.name,
      description: input.description.trim() || null,
      type: clientId ? "Client" : "Internal",
      clientId,
      ownerEmployeeId,
      startDate: input.startDate?.trim() || null,
      dueDate: input.dueDate.trim() || null,
      budgetAmount: input.budgetAmount?.trim() || null,
    }),
  );
  if (!r.ok) {
    const firstFieldError = r.error.fieldErrors ? Object.values(r.error.fieldErrors).flat()[0] : undefined;
    return { ok: false, error: firstFieldError ?? r.error.message, fieldErrors: r.error.fieldErrors };
  }

  const warnings: string[] = [];
  if (requestedOwners.length > 1) {
    const ownersRes = await toActionResult(() => setProjectOwners(actor, r.data.id, requestedOwners));
    if (!ownersRes.ok) warnings.push(ownersRes.error.message);
  }
  if (selectedTeam) {
    const assigned = await toActionResult(() => assignProjectToTeam(actor, r.data.id, selectedTeam.id));
    if (!assigned.ok) warnings.push(assigned.error.message);
  }

  if (requestedMembers.length > 0) {
    const existing = await listMembers(actor, r.data.id).catch(() => []);
    const existingIds = new Set(existing.map((m) => m.employeeId));
    for (const empId of requestedMembers) {
      if (existingIds.has(empId)) continue;
      const added = await toActionResult(() => addMember(actor, r.data.id, empId, "member"));
      if (!added.ok && added.error.code !== "CONFLICT") {
        warnings.push(added.error.message);
      }
    }
  }

  const members = await listMembers(actor, r.data.id).catch(() => []);
  const people = members.length > 0 ? members.filter((m) => m.employeeId !== ownerEmployeeId).map((m) => m.fullName) : (selectedTeam?.people ?? []);

  revalidatePath("/projects");
  revalidatePath("/teams");
  return {
    ok: true,
    id: r.data.id,
    teamLabel: selectedTeam ? `${selectedTeam.department}, ${selectedTeam.name}` : null,
    people,
    teamError: warnings.length > 0 ? warnings.join("; ") : undefined,
  };
}

export type UploadResult = { ok: true } | { ok: false; error: string };

export async function uploadProjectDocumentAction(fd: FormData): Promise<UploadResult> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file to upload." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const r = await toActionResult(() => addProjectDocument(actor, projectId, { name: file.name, mime: file.type, bytes }));
  if (!r.ok) return { ok: false, error: r.error.message };
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/documents");
  return { ok: true };
}

export async function removeProjectDocumentAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  await flashed(() => removeProjectDocument(actor, projectId, uuid.parse(fd.get("documentId"))));
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/documents");
}

const back = (projectId: string, tab: string, error?: string) =>
  `/projects/${projectId}?tab=${tab}${error ? `&error=${encodeURIComponent(error.slice(0, 300))}` : ""}`;

/**
 * Task rows appear on the project page and on the Tasks page; the form says where it came from
 * (`returnTo`, a path in this app) so errors and refreshes land back on the same screen.
 */
function origin(fd: FormData): { projectId: string | null; returnTo: string | null } {
  const raw = str(fd.get("projectId"));
  const rt = str(fd.get("returnTo"));
  return {
    projectId: uuid.safeParse(raw).success ? raw : null,
    returnTo: rt.startsWith("/") && !rt.startsWith("//") ? rt : null,
  };
}

function taskBack(o: { projectId: string | null; returnTo: string | null }, error?: string): string {
  if (o.returnTo) {
    const sep = o.returnTo.includes("?") ? "&" : "?";
    return error ? `${o.returnTo}${sep}error=${encodeURIComponent(error.slice(0, 300))}` : o.returnTo;
  }
  return o.projectId ? back(o.projectId, "tasks", error) : "/tasks";
}

function refreshTasks(o: { projectId: string | null }) {
  revalidatePath("/projects");
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  if (o.projectId) revalidatePath(`/projects/${o.projectId}`);
}

/** The "Add a task to this project" row: a title and one person. */
export async function addProjectTaskAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  const title = str(fd.get("title")).trim();
  const assigneeId = str(fd.get("assigneeId"));
  if (!title) redirect(back(projectId, "tasks", "Enter a task title."));
  if (!assigneeId) redirect(back(projectId, "tasks", "Choose who this task is assigned to."));
  const r = await toActionResult(() => createTask(actor, { title, priority: "Medium", projectId, assigneeIds: [assigneeId] }));
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/tasks");
  redirect(back(projectId, "tasks", r.ok ? undefined : r.error.message));
}

export async function projectTaskAssigneeAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const o = origin(fd);
  const r = await toActionResult(() => setTaskAssignee(actor, uuid.parse(fd.get("taskId")), uuid.parse(fd.get("employeeId"))));
  refreshTasks(o);
  if (!r.ok) redirect(taskBack(o, r.error.message));
}

export async function projectTaskStatusAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const o = origin(fd);
  const r = await toActionResult(() => changeTaskStatus(actor, uuid.parse(fd.get("taskId")), str(fd.get("status"))));
  refreshTasks(o);
  if (!r.ok) redirect(taskBack(o, r.error.message));
}

const PATH_TO_DONE = ["Pending", "In Progress", "In Review", "Completed"] as const;

/** The round "done" button: completes a task by walking it through the review steps, or reopens a finished one. */
export async function toggleTaskDoneAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const o = origin(fd);
  const taskId = uuid.parse(fd.get("taskId"));
  const r = await toActionResult(async () => {
    const task = await getTask(actor, taskId);
    if (task.status === "Completed") {
      await changeTaskStatus(actor, taskId, "In Progress");
      return;
    }
    for (const step of PATH_TO_DONE.slice(PATH_TO_DONE.indexOf(task.status as (typeof PATH_TO_DONE)[number]) + 1)) {
      await changeTaskStatus(actor, taskId, step);
    }
  });
  refreshTasks(o);
  if (!r.ok) redirect(taskBack(o, r.error.message));
}

export async function postProjectCommentAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  const r = await toActionResult(() => addProjectComment(actor, projectId, str(fd.get("body"))));
  revalidatePath(`/projects/${projectId}`);
  redirect(back(projectId, "comments", r.ok ? undefined : r.error.message));
}

export async function addClientItemAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  const r = await toActionResult(() => addClientItem(actor, projectId, { title: str(fd.get("title")), detail: nullable(fd.get("detail")) }));
  revalidatePath(`/projects/${projectId}`);
  redirect(back(projectId, "client", r.ok ? undefined : r.error.message));
}

export async function toggleClientItemAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const projectId = uuid.parse(fd.get("projectId"));
  const r = await toActionResult(() => setClientItemReceived(actor, projectId, uuid.parse(fd.get("itemId")), fd.get("to") === "received"));
  revalidatePath(`/projects/${projectId}`);
  redirect(back(projectId, "client", r.ok ? undefined : r.error.message));
}

export type EditProjectState = { error?: string; fieldErrors?: Record<string, string[]>; saved?: boolean };

/** Edit page: name, description, dates and budget. */
export async function updateProjectAction(_prev: EditProjectState, fd: FormData): Promise<EditProjectState> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const r = await toActionResult(() =>
    updateProject(actor, id, {
      name: str(fd.get("name")),
      description: nullable(fd.get("description")),
      startDate: nullable(fd.get("startDate")),
      dueDate: nullable(fd.get("dueDate")),
      budgetAmount: nullable(fd.get("budgetAmount")),
    }),
  );
  if (!r.ok) return { error: r.error.message, fieldErrors: r.error.fieldErrors };
  revalidatePath(`/projects/${id}`);
  revalidatePath("/projects");
  redirect("/projects");
}

export async function changeOwnerAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const r = await flashed(() => changeOwner(actor, id, uuid.parse(fd.get("employeeId"))), "Project owner changed.");
  revalidatePath(`/projects/${id}`);
  revalidatePath("/projects");
  if (r.ok) redirect(`/projects/${id}`);
  redirect(`/projects/${id}/edit`);
}

export async function updateProjectOwnersAction(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const ownerIds = [...new Set(fd.getAll("ownerIds").map((v) => String(v).trim()).filter((v) => uuid.safeParse(v).success))];
  const r = await flashed(() => setProjectOwners(actor, id, ownerIds), "Project owners updated.");
  if (!r.ok) return { error: r.error.message };
  revalidatePath(`/projects/${id}`);
  revalidatePath(`/projects/${id}/edit`);
  revalidatePath("/projects");
  redirect(`/projects/${id}`);
}

export async function setMemberRoleAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const role = z.enum(["member", "viewer"]).parse(fd.get("role"));
  await flashed(() => setMemberRole(actor, id, uuid.parse(fd.get("employeeId")), role));
  revalidatePath(`/projects/${id}`);
}

export async function editMilestoneAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  const status = z.enum(["Pending", "In Progress", "Completed"]).parse(fd.get("status"));
  await flashed(
    () => updateMilestone(actor, id, uuid.parse(fd.get("milestoneId")), { name: str(fd.get("name")), dueDate: nullable(fd.get("dueDate")), status }),
    "Milestone saved.",
  );
  revalidatePath(`/projects/${id}`);
}

export async function deleteMilestoneAction(fd: FormData): Promise<void> {
  const actor = await requireActor();
  const id = uuid.parse(fd.get("id"));
  await flashed(() => deleteMilestone(actor, id, uuid.parse(fd.get("milestoneId"))), "Milestone deleted.");
  revalidatePath(`/projects/${id}`);
}
