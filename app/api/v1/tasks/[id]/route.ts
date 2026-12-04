import {
  apiError,
  assertValidId,
  jsonBody,
  notFound,
  ok,
  requireApi
} from "@/lib/http";
import {
  taskDetailById,
  taskDetailDto,
  taskDto,
  updateTask
} from "@/features/tasks/service";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireApi(request, "read");
    const id = (await params).id;
    assertValidId(id);
    const task = await taskDetailById(id);
    return task ? ok(taskDetailDto(task)) : notFound("Task");
  } catch (error) {
    return apiError(error);
  }
}
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireApi(request, "write");
    const id = (await params).id;
    assertValidId(id);
    const task = await updateTask(id, await jsonBody(request));
    return task ? ok(taskDto(task)) : notFound("Task");
  } catch (error) {
    return apiError(error);
  }
}
