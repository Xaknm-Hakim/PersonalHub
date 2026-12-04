import { apiError, assertValidId, notFound, ok, requireApi } from "@/lib/http";
import { completeTask, taskDto } from "@/features/tasks/service";
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireApi(request, "write");
    const id = (await params).id;
    assertValidId(id);
    const task = await completeTask(id);
    return task ? ok(taskDto(task)) : notFound("Task");
  } catch (error) {
    return apiError(error);
  }
}
