-- Режим дошки Бінго: своя табличка в кожного або одна спільна на всіх.
-- Наявні дошки лишаються в режимі personal — як працювали досі.
-- AlterTable
ALTER TABLE "BingoBoard" ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'personal',
ADD COLUMN     "sharedCard" JSONB;
