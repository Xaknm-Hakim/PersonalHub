import Link from "next/link";
import {
  ContextNoteInspector,
  findContextNote
} from "@/components/workbench/context-note-inspector";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Select } from "@/components/ui/select";
import { FilterBar, filterControl } from "@/components/workbench/filter-bar";
import {
  AssignmentInspector,
  NewAssignmentInspector
} from "@/components/workbench/inspector-panels";
import { WorkbenchAssignmentList } from "@/components/workbench/workbench-assignment-list";
import {
  assignmentById,
  assignmentCourses,
  findAssignments
} from "@/features/assignments/service";
import { findTags } from "@/features/tags/service";
import {
  assignmentStatuses,
  assignmentTypes,
  priorities
} from "@/lib/constants";
import { inspectorSelection, workspaceHref } from "@/lib/workbench-inspector";
import { statusLabel } from "@/lib/utils";

type Params = {
  course?: string;
  type?: string;
  status?: string;
  priority?: string;
  edit?: string;
  new?: string;
};

/** The v5 Workbench Assignments workspace: compact filters, list, inspector. */
export async function WorkbenchAssignments({ params }: { params: Params }) {
  const selection = inspectorSelection(params);
  const [courses, assignments, editing, tags] = await Promise.all([
    assignmentCourses(),
    findAssignments(params),
    selection.mode === "edit" ? assignmentById(selection.id) : null,
    findTags()
  ]);
  const contextNote =
    selection.mode === "edit" && !editing
      ? await findContextNote(selection.id)
      : null;
  if (selection.mode === "edit" && !editing && !contextNote) notFound();
  const listParams = {
    course: params.course,
    type: params.type,
    status: params.status,
    priority: params.priority
  };
  const closeHref = workspaceHref("/assignments", listParams, null);
  const activeCount = Object.values(listParams).filter(Boolean).length;
  const open = selection.mode !== "closed";

  return (
    <>
      <PageHeader
        title="Assignments"
        description="Plan coursework, exercises, labs, projects, and deadlines."
      />
      <div
        className={
          open
            ? "grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start"
            : ""
        }
      >
        <section className="min-w-0" aria-label="Assignments workspace">
          <FilterBar
            action="/assignments"
            label="Assignment filters"
            selection={editing?.id}
            resetHref="/assignments"
            activeCount={activeCount}
            extra={
              <Link
                href={workspaceHref("/assignments", listParams, "new")}
                scroll={false}
                className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
              >
                New assignment
              </Link>
            }
          >
            <Select
              name="course"
              aria-label="Course filter"
              defaultValue={params.course ?? ""}
              className={filterControl}
            >
              <option value="">All courses</option>
              {courses.map((course) => (
                <option key={course.courseCode} value={course.courseCode}>
                  {course.courseCode}
                </option>
              ))}
            </Select>
            <Select
              name="type"
              aria-label="Type filter"
              defaultValue={params.type ?? ""}
              className={filterControl}
            >
              <option value="">All types</option>
              {assignmentTypes.map((type) => (
                <option key={type} value={type}>
                  {statusLabel(type)}
                </option>
              ))}
            </Select>
            <Select
              name="status"
              aria-label="Status filter"
              defaultValue={params.status ?? ""}
              className={filterControl}
            >
              <option value="">All statuses</option>
              {assignmentStatuses.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </Select>
            <Select
              name="priority"
              aria-label="Priority filter"
              defaultValue={params.priority ?? ""}
              className={filterControl}
            >
              <option value="">All priorities</option>
              {priorities.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </Select>
          </FilterBar>
          {assignments.length === 0 ? (
            <EmptyState
              title="No assignments found"
              message="Create an assignment or clear your filters."
            />
          ) : (
            <WorkbenchAssignmentList
              assignments={assignments}
              editingId={editing?.id}
              hrefFor={(id) =>
                workspaceHref("/assignments", listParams, { edit: id })
              }
            />
          )}
        </section>
        {editing ? (
          <div className="min-w-0">
            <AssignmentInspector
              assignment={editing}
              tags={tags}
              closeHref={closeHref}
            />
          </div>
        ) : contextNote ? (
          <div className="min-w-0">
            <ContextNoteInspector note={contextNote} closeHref={closeHref} />
          </div>
        ) : selection.mode === "create" ? (
          <div className="min-w-0">
            <NewAssignmentInspector tags={tags} closeHref={closeHref} />
          </div>
        ) : null}
      </div>
    </>
  );
}
