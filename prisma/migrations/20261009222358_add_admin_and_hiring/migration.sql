-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'ADMIN';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "bio" TEXT,
ADD COLUMN     "hiredAt" TIMESTAMP(3),
ADD COLUMN     "hiredById" TEXT,
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "skills" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_hiredById_fkey" FOREIGN KEY ("hiredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
