// Replaces the local database's planning rows with one deterministic, realistic
// synthetic dataset for visual evaluation and browser checks. It never reads
// real records, and it refuses to run unless told the target is disposable:
//   PERSONALHUB_SEED_CONFIRM=disposable-visual-dataset npx tsx scripts/seed-visual-dataset.ts
// It keeps the owner, sessions, tokens and integrations untouched.
import { PrismaClient } from "@prisma/client";

if (process.env.PERSONALHUB_SEED_CONFIRM !== "disposable-visual-dataset")
  throw new Error(
    "Refusing to replace planning rows: set PERSONALHUB_SEED_CONFIRM=disposable-visual-dataset on a disposable database."
  );

// Fixed base date so the dataset is identical on every run.
const BASE = Date.UTC(2026, 11, 7); // Mon 7 Dec 2026
const day = (offset: number) => new Date(BASE + offset * 86_400_000);
const at = (offset: number, hour = 12) =>
  new Date(BASE + offset * 86_400_000 + hour * 3_600_000);

const prisma = new PrismaClient();

const tagNames = [
  { name: "school", color: "#3f6b4f" },
  { name: "home", color: "#8a6a3b" },
  { name: "work", color: "#2f5d7c" },
  { name: "errands", color: "#7a4e6b" }
];

const projects = [
  {
    key: "lab",
    title: "Sample: home lab rebuild",
    status: "active",
    type: "software",
    priority: "medium",
    startDate: day(-7),
    targetDate: day(30),
    objective: "Rebuild the home lab on new hardware.",
    currentProgress: "Storage array installed.",
    nextAction: "Migrate the file share."
  },
  {
    key: "v5",
    title: "PersonalHub v5 Workbench",
    status: "developing",
    type: "software",
    priority: "high",
    startDate: day(-30),
    targetDate: day(21),
    objective: "Ship the unified Workbench behind a flag.",
    currentProgress: "Phases A to F merged; parity sprint in progress.",
    nextAction: "Close the planning backlog paging gap."
  },
  {
    key: "kitchen",
    title: "Kitchen renovation",
    status: "planned",
    type: "other",
    priority: "medium",
    startDate: null,
    targetDate: day(60),
    objective: "Replace cabinets and the sink run.",
    currentProgress: null,
    nextAction: "Collect two quotes from local fitters."
  },
  {
    key: "thesis",
    title: "Thesis literature review",
    status: "active",
    type: "other",
    priority: "high",
    startDate: day(-14),
    targetDate: day(40),
    objective: "Summarise 25 sources on planning tools.",
    currentProgress: "14 of 25 sources summarised.",
    nextAction: "Read the methods section of the 2019 survey."
  },
  {
    key: "blog",
    title: "Old blog archive",
    status: "archived",
    type: "other",
    priority: "low",
    startDate: null,
    targetDate: null,
    objective: null,
    currentProgress: null,
    nextAction: null
  }
];

const assignments = [
  [
    "CS301",
    "Software Engineering",
    "Design review write-up",
    "assignment",
    "in_progress",
    "high",
    -2,
    3
  ],
  [
    "CS301",
    "Software Engineering",
    "Sprint retrospective",
    "report",
    "not_started",
    "medium",
    5,
    null
  ],
  [
    "MATH210",
    "Linear Algebra",
    "Problem set 9",
    "homework",
    "not_started",
    "medium",
    1,
    null
  ],
  [
    "MATH210",
    "Linear Algebra",
    "Midterm revision",
    "exam",
    "not_started",
    "high",
    9,
    6
  ],
  [
    "ENG102",
    "Academic Writing",
    "Essay draft",
    "assignment",
    "submitted",
    "medium",
    -6,
    -4
  ],
  [
    "PHY150",
    "Physics Lab",
    "Lab report 4",
    "lab",
    "in_progress",
    "medium",
    14,
    10
  ],
  ["BIO120", "Cell Biology", "Quiz 6", "quiz", "not_started", "low", 27, null],
  [
    "PHY150",
    "Physics Lab",
    "Sample: lab 4 write-up",
    "lab",
    "not_started",
    "medium",
    10,
    null
  ],
  [
    "ENG102",
    "Academic Writing",
    "Peer review",
    "assignment",
    "completed",
    "low",
    -10,
    -8
  ]
] as const;

// Tasks: [title, status, priority, startOffset|null, dueOffset|null, project key|null, tags]
const tasks: [
  string,
  string,
  string,
  number | null,
  number | null,
  string | null,
  string[]
][] = [
  [
    "Email the lab partner about the report",
    "todo",
    "high",
    0,
    null,
    null,
    ["school"]
  ],
  ["Renew library books", "todo", "medium", null, 2, null, ["errands"]],
  ["Draft methods paragraph", "doing", "high", 0, 1, "thesis", ["school"]],
  ["Summarise 2019 survey", "todo", "high", 1, 4, "thesis", ["school"]],
  ["Book plumber for sink", "todo", "medium", null, null, "kitchen", ["home"]],
  ["Compare cabinet quotes", "todo", "medium", 3, null, "kitchen", ["home"]],
  ["Write release notes draft", "todo", "medium", 2, 5, "v5", ["work"]],
  ["Review planning tests", "doing", "high", 0, null, "v5", ["work"]],
  ["Pay council tax", "todo", "high", null, 1, null, ["errands"]],
  ["Buy printer toner", "todo", "low", null, null, null, ["errands"]],
  ["Call dentist to reschedule", "todo", "low", 6, null, null, ["home"]],
  ["Update CV", "todo", "low", null, null, null, ["work"]],
  ["Archive 2023 receipts", "done", "low", null, null, null, ["home"]],
  ["Submit expense claim", "done", "medium", null, -1, null, ["work"]],
  ["Cancel gym trial", "cancelled", "low", null, null, null, []],
  ["Order groceries", "done", "medium", -1, -1, null, ["errands"]]
];

// Sixty-six open undated-start backlog tasks, so the Planning Desk backlog pages.
const backlogTitles = [
  "Read chapter",
  "Check insurance renewal",
  "Clean out garage shelf",
  "Review budget",
  "File scanned invoices",
  "Water balcony plants",
  "Sort photo albums",
  "Update emergency contacts"
];
for (let i = 1; i <= 66; i++) {
  const due = i % 3 === 0 ? (i % 9) - 2 : null;
  tasks.push([
    `${backlogTitles[i % backlogTitles.length]} ${String(i).padStart(2, "0")}`,
    "todo",
    ["low", "medium", "high"][i % 3],
    null,
    due,
    null,
    i % 4 === 0 ? ["errands"] : []
  ]);
}

// Named rows the browser suite (scripts/workbench-browser.mjs) asserts on.
const fixtureTasks: [
  string,
  string,
  string,
  number | null,
  number | null,
  string | null,
  string[]
][] = [
  ["Sample: draft essay", "todo", "high", null, 2, null, ["school"]],
  [
    "Sample: renew passport (deadline only)",
    "todo",
    "medium",
    null,
    5,
    null,
    ["errands"]
  ],
  ["Sample: reply to supervisor", "todo", "medium", null, null, null, ["work"]],
  [
    "Sample: read chapter 5 (start date only)",
    "todo",
    "medium",
    1,
    null,
    null,
    ["school"]
  ],
  ["Sample: draft reading list", "todo", "low", null, null, null, []],
  ["Sample: submit expense form", "todo", "medium", null, 1, null, ["work"]],
  ["Sample: new year planning session", "todo", "medium", null, 25, null, []],
  ["write lab report outline", "todo", "high", 0, 4, null, ["school"]],
  ["submit lab worksheet", "todo", "high", null, 0, null, ["school"]]
];

const notes = [
  {
    title: "Methods section outline",
    body: "Three sections: sampling, coding frame, validity checks. Keep to 800 words.",
    task: "Draft methods paragraph",
    project: "thesis",
    tags: ["school"]
  },
  {
    title: "Kitchen quote checklist",
    body: "Ask about soft-close hinges, sink depth and delivery date. Confirm the electrician is included.",
    task: "Compare cabinet quotes",
    project: "kitchen",
    tags: ["home"]
  },
  {
    title: "Sprint retrospective themes",
    body: "Keep the flag, tighten the palette, record the parity gaps before release.",
    task: null,
    project: "v5",
    tags: ["work"]
  },
  {
    title: "Sample: lab notes",
    body: "Record the sensor calibration steps before the write-up.",
    task: null,
    project: null,
    tags: ["school"]
  },
  {
    title: "Reading list ideas",
    body: "Short papers on calendar-based planning and attention.",
    task: null,
    project: null,
    tags: []
  }
];

async function main() {
  // Planning rows only: owner, sessions, tokens and integrations are not touched.
  await prisma.note.deleteMany();
  await prisma.task.deleteMany();
  await prisma.assignment.deleteMany();
  await prisma.project.deleteMany();
  await prisma.tag.deleteMany();

  const tagIds = new Map<string, string>();
  for (const tag of tagNames) {
    const row = await prisma.tag.create({ data: tag });
    tagIds.set(tag.name, row.id);
  }
  const projectIds = new Map<string, string>();
  for (const { key, ...project } of projects) {
    const row = await prisma.project.create({ data: project });
    projectIds.set(key, row.id);
  }
  for (const [
    courseCode,
    courseName,
    title,
    type,
    status,
    priority,
    deadline,
    start
  ] of assignments) {
    await prisma.assignment.create({
      data: {
        courseCode,
        courseName,
        title,
        type,
        status,
        priority,
        deadline: day(deadline),
        startDate: start === null ? null : day(start),
        completedAt:
          status === "completed" || status === "submitted"
            ? at(deadline - 1)
            : null
      }
    });
  }
  const taskIds = new Map<string, string>();
  for (const [title, status, priority, start, due, projectKey, tags] of tasks) {
    const row = await prisma.task.create({
      data: {
        title,
        status,
        priority,
        startDate: start === null ? null : day(start),
        dueDate: due === null ? null : day(due),
        completedAt: status === "done" ? at(-1) : null,
        projectId: projectKey ? projectIds.get(projectKey) : null,
        tags: { connect: tags.map((t) => ({ id: tagIds.get(t)! })) }
      }
    });
    taskIds.set(title, row.id);
  }
  for (const [
    title,
    status,
    priority,
    start,
    due,
    projectKey,
    tags
  ] of fixtureTasks) {
    const row = await prisma.task.create({
      data: {
        title,
        status,
        priority,
        startDate: start === null ? null : day(start),
        dueDate: due === null ? null : day(due),
        projectId: projectKey ? projectIds.get(projectKey) : null,
        tags: { connect: tags.map((t) => ({ id: tagIds.get(t)! })) }
      }
    });
    taskIds.set(title, row.id);
  }
  for (const note of notes) {
    await prisma.note.create({
      data: {
        title: note.title,
        body: note.body,
        linkedTaskId: note.task ? taskIds.get(note.task) : null,
        projectId: note.project ? projectIds.get(note.project) : null,
        tags: { connect: note.tags.map((t) => ({ id: tagIds.get(t)! })) }
      }
    });
  }
  const counts = {
    tasks: await prisma.task.count(),
    assignments: await prisma.assignment.count(),
    projects: await prisma.project.count(),
    notes: await prisma.note.count(),
    tags: await prisma.tag.count()
  };
  console.log(`Synthetic dataset written: ${JSON.stringify(counts)}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
