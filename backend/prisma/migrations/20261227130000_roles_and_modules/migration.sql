-- Ролі, блокування й доступ до модулів.
-- AlterTable
ALTER TABLE "User" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'user',
ADD COLUMN "blocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "modules" TEXT[] DEFAULT ARRAY['movies']::TEXT[];

-- Наявні юзери зберігають те, що мали до появи доступів: кіно й картки.
-- Субтитри раніше обмежував SUBTITLES_ALLOWED_EMAILS — їх вмикає адмін.
UPDATE "User" SET "modules" = ARRAY['movies', 'cards']::TEXT[];

-- CreateTable
CREATE TABLE "ModuleSetting" (
    "key" TEXT NOT NULL,
    "forAll" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ModuleSetting_pkey" PRIMARY KEY ("key")
);

-- Бінго лишається відкритим для всіх, як і було.
INSERT INTO "ModuleSetting" ("key", "forAll") VALUES ('bingo', true);
