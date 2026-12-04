// Synthetic data only.
export const token = `phv1.${"A".repeat(16)}.${"b".repeat(43)}`;

export const planning = {
  id: "task-1",
  entity: "task",
  event: "due",
  title: "Synthetic task",
  date: "2026-12-03",
  startDate: null,
  status: "todo",
  priority: "medium",
  group: "Tasks",
  href: "/tasks?edit=task-1",
  closed: false,
  overdue: false,
  category: null
};

export const task = {
  id: "task-1",
  title: "Synthetic task",
  description: "Synthetic description",
  status: "todo",
  priority: "high",
  startDate: null,
  dueDate: "2026-12-04",
  completedAt: null,
  projectId: "project-1",
  tags: [{ id: "tag-1", name: "demo", color: "#000000" }]
};

export const project = {
  id: "project-1",
  title: "Synthetic project",
  status: "active",
  type: "software",
  priority: "medium",
  closed: false,
  startDate: "2026-11-01",
  targetDate: null,
  completedAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  progress: {
    totalTasks: 2,
    openTasks: 1,
    doneTasks: 1,
    cancelledTasks: 0,
    overdueTasks: 0,
    percentComplete: 50
  }
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}
