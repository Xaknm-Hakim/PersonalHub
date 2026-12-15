-- Remote MCP Phase 3 (write access). Additive only: two new tables and nothing
-- else. RemoteMcpControl is the owner's kill switch (a single row, read on every
-- remote request). AgentWrite journals every change a remote agent makes, with
-- before and after snapshots, so the owner can review and undo it. No existing
-- table, column, row or constraint is changed.

-- CreateTable
CREATE TABLE "RemoteMcpControl" (
    "id" TEXT NOT NULL,
    "accessPaused" BOOLEAN NOT NULL DEFAULT false,
    "writesPaused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RemoteMcpControl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentWrite" (
    "id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "AgentWrite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentWrite_createdAt_idx" ON "AgentWrite"("createdAt");
