import { prisma } from "@/lib/prisma";
import { logEvent } from "@/lib/logging";

/**
 * The owner's kill switch. One row, read on every /mcp request, so a change in
 * Settings takes effect on the next request with no redeploy or restart.
 *  - accessPaused: every remote request is refused.
 *  - writesPaused: write tools disappear and any write call is refused, while
 *    read tools keep working.
 */
const controlId = "control";

export type RemoteMcpControlState = {
  accessPaused: boolean;
  writesPaused: boolean;
};

export async function readControl(): Promise<RemoteMcpControlState> {
  const row = await prisma.remoteMcpControl.findUnique({
    where: { id: controlId }
  });
  return {
    accessPaused: row?.accessPaused ?? false,
    writesPaused: row?.writesPaused ?? false
  };
}

export async function setControl(change: Partial<RemoteMcpControlState>) {
  await prisma.remoteMcpControl.upsert({
    where: { id: controlId },
    create: { id: controlId, ...change },
    update: change
  });
  logEvent("warn", "remote_mcp_control_changed", { ...change });
}
