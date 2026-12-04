-- Alcohol as a label says it, in % vol, on the base's products and on products of one's own, and the grams of it an
-- entry of the diary holds. Nothing held says it yet: unknown, never none.
ALTER TABLE "DiaryEntry" ADD COLUMN     "alcohol" DOUBLE PRECISION;

ALTER TABLE "OwnProduct" ADD COLUMN     "alcoholByVolume" DOUBLE PRECISION;

ALTER TABLE "Product" ADD COLUMN     "alcoholByVolume" DOUBLE PRECISION;
