-- Пісні: тексти з перекладом і слова, прив'язані до карток. Лише нові таблиці.
-- CreateTable
CREATE TABLE "Song" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT,
    "lines" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Song_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SongMark" (
    "id" TEXT NOT NULL,
    "songId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "start" INTEGER NOT NULL,
    "end" INTEGER NOT NULL,

    CONSTRAINT "SongMark_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Song_userId_createdAt_idx" ON "Song"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "SongMark_songId_idx" ON "SongMark"("songId");

-- CreateIndex
CREATE INDEX "SongMark_cardId_idx" ON "SongMark"("cardId");

-- AddForeignKey
ALTER TABLE "Song" ADD CONSTRAINT "Song_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SongMark" ADD CONSTRAINT "SongMark_songId_fkey" FOREIGN KEY ("songId") REFERENCES "Song"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SongMark" ADD CONSTRAINT "SongMark_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Card"("id") ON DELETE CASCADE ON UPDATE CASCADE;
