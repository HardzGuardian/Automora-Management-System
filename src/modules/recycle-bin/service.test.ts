import { describe, expect, it } from "vitest";
import { archiveClient } from "@/modules/clients";
import { archiveTask, createTask, getTask } from "@/modules/tasks";
import { addComment, deleteComment, listComments } from "@/modules/tasks";
import { archiveDepartment, archiveTeam, createDepartment, createTeam } from "@/modules/teams";
import { MANAGER_KEYS, workWorld } from "@/test/work";
import { listRecycleBin, restoreRecycleItem } from "./service";

describe("admin recycle bin", () => {
  it("keeps archived records, isolates companies, and restores them only for admins", async () => {
    const keys = [...MANAGER_KEYS, "clients.archive", "teams.manage", "teams.read"] as const;
    const w = await workWorld([...keys]);
    const other = await workWorld([...keys]);
    const admin = { ...w.manager, roles: ["Super Admin"] };
    const foreignAdmin = { ...other.manager, roles: ["Super Admin"] };
    const client = await w.client();
    const task = await createTask(w.manager, { title: "Archived work" });
    const comment = await addComment(w.manager, task.id, "Recoverable task note");
    const department = await createDepartment(w.manager, { name: "Operations" });
    const team = await createTeam(w.manager, { departmentId: department.id, name: "Team One" });

    await archiveClient(w.manager, client.id);
    await archiveTask(w.manager, task.id);
    await deleteComment(w.manager, comment.id);
    await archiveTeam(w.manager, team.id);
    await archiveDepartment(w.manager, department.id);

    await expect(listRecycleBin(w.manager)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(restoreRecycleItem(w.manager, "task", task.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await listRecycleBin(foreignAdmin)).toEqual([]);
    expect((await listRecycleBin(admin)).map((r) => r.type).sort()).toEqual(["client", "department", "task", "task_comment", "team"]);

    await restoreRecycleItem(admin, "client", client.id);
    await restoreRecycleItem(admin, "department", department.id);
    await restoreRecycleItem(admin, "team", team.id);
    await restoreRecycleItem(admin, "task", task.id);
    await restoreRecycleItem(admin, "task_comment", comment.id);
    expect(await listRecycleBin(admin)).toEqual([]);
    expect((await getTask(w.manager, task.id)).archived).toBe(false);
    expect((await listComments(w.manager, task.id)).map((c) => c.body)).toEqual(["Recoverable task note"]);
  });
});
