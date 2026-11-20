-- Публічні дошки Бінго: спільний набір варіантів за коротким токеном.
-- Лише нові таблиці, наявні не змінюються.
-- CreateTable
CREATE TABLE "BingoBoard" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 5,
    "freeCenter" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BingoBoard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BingoItem" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BingoItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BingoBoard_token_key" ON "BingoBoard"("token");

-- CreateIndex
CREATE INDEX "BingoItem_boardId_idx" ON "BingoItem"("boardId");

-- AddForeignKey
ALTER TABLE "BingoItem" ADD CONSTRAINT "BingoItem_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "BingoBoard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
