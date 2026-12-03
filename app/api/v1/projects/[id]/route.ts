import { apiError, assertValidId, notFound, ok, requireApi } from "@/lib/http";
import {
  projectDetailDto,
  projectProgress,
  projectRecord
} from "@/features/projects/service";

/** One project with descriptive fields and task progress. Tasks: /api/v1/tasks?projectId=. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireApi(request, "read");
    const id = (await params).id;
    assertValidId(id);
    const project = await projectRecord(id);
    if (!project) return notFound("Project");
    const progress = await projectProgress([project.id]);
    return ok(projectDetailDto(project, progress.get(project.id)!));
  } catch (error) {
    return apiError(error);
  }
}
