-- AlterTable
ALTER TABLE "comments" ADD COLUMN     "blockId" TEXT,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "quote" TEXT,
ADD COLUMN     "resolved" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "synced_blocks" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "synced_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "synced_blocks_workspaceId_idx" ON "synced_blocks"("workspaceId");
