-- Фонові завдання перекладу субтитрів. Лише нова таблиця.
-- CreateTable
CREATE TABLE "SubtitleJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "presetName" TEXT,
    "prompt" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "total" INTEGER NOT NULL,
    "done" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "translations" JSONB NOT NULL DEFAULT '{}',
    "failedIds" JSONB NOT NULL DEFAULT '[]',
    "message" TEXT,
    "waitUntil" TIMESTAMP(3),
    "waitKind" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SubtitleJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubtitleJob_userId_createdAt_idx" ON "SubtitleJob"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SubtitleJob_status_createdAt_idx" ON "SubtitleJob"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "SubtitleJob" ADD CONSTRAINT "SubtitleJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
