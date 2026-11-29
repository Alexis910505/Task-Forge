-- CreateEnum
CREATE TYPE "TaskTeamScope" AS ENUM ('ALL', 'PICKED');

-- CreateTable
CREATE TABLE "TaskTeam" (
    "taskId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "scope" "TaskTeamScope" NOT NULL DEFAULT 'ALL',

    CONSTRAINT "TaskTeam_pkey" PRIMARY KEY ("taskId","teamId")
);

-- CreateTable
CREATE TABLE "TaskTeamMember" (
    "taskId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "TaskTeamMember_pkey" PRIMARY KEY ("taskId","teamId","userId")
);

-- CreateIndex
CREATE INDEX "TaskTeam_teamId_idx" ON "TaskTeam"("teamId");

-- CreateIndex
CREATE INDEX "TaskTeamMember_userId_idx" ON "TaskTeamMember"("userId");

-- AddForeignKey
ALTER TABLE "TaskTeam" ADD CONSTRAINT "TaskTeam_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTeam" ADD CONSTRAINT "TaskTeam_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTeamMember" ADD CONSTRAINT "TaskTeamMember_taskId_teamId_fkey" FOREIGN KEY ("taskId", "teamId") REFERENCES "TaskTeam"("taskId", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTeamMember" ADD CONSTRAINT "TaskTeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
