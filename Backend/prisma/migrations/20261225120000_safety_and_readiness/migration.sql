-- Live-session safety, two-step sign-in, rule versions, safety review, crisis support and feature flags.
-- CreateEnum
CREATE TYPE "SessionEndReason" AS ENUM ('KILL_SWITCH', 'CONSENT_WITHDRAWN');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "totpEnabledAt" TIMESTAMP(3),
ADD COLUMN     "totpLastStep" INTEGER,
ADD COLUMN     "totpSecret" TEXT;

-- AlterTable
ALTER TABLE "TherapySession" ADD COLUMN     "endReason" "SessionEndReason",
ADD COLUMN     "safetyReviewedAt" TIMESTAMP(3),
ADD COLUMN     "therapistAlertedAt" TIMESTAMP(3),
ADD COLUMN     "therapistDisconnectedAt" TIMESTAMP(3),
ADD COLUMN     "therapistSeenAt" TIMESTAMP(3),
ADD COLUMN     "vrRevokedVersion" INTEGER;

-- AlterTable
ALTER TABLE "SceneCommand" ADD COLUMN     "alertedAt" TIMESTAMP(3),
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "unconfirmedAt" TIMESTAMP(3);

-- Existing commands get their own id as key, so the column can be required.
UPDATE "SceneCommand" SET "idempotencyKey" = "id"::text;
ALTER TABLE "SceneCommand" ALTER COLUMN "idempotencyKey" SET NOT NULL;

-- AlterTable
ALTER TABLE "SessionReport" ADD COLUMN     "rulesVersion" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "rulesVersion" TEXT;

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyFlag" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "reasons" JSONB NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SafetyFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrisisNotice" (
    "id" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" UUID NOT NULL,
    "value" INTEGER NOT NULL,
    "threshold" INTEGER NOT NULL,
    "dismissedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrisisNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureFlag" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryCode_userId_codeHash_key" ON "RecoveryCode"("userId", "codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "SafetyFlag_sessionId_key" ON "SafetyFlag"("sessionId");

-- CreateIndex
CREATE INDEX "SafetyFlag_therapistId_patientId_acknowledgedAt_idx" ON "SafetyFlag"("therapistId", "patientId", "acknowledgedAt");

-- CreateIndex
CREATE INDEX "CrisisNotice_patientId_dismissedAt_idx" ON "CrisisNotice"("patientId", "dismissedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CrisisNotice_source_sourceId_key" ON "CrisisNotice"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "SceneCommand_sessionId_idempotencyKey_key" ON "SceneCommand"("sessionId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyFlag" ADD CONSTRAINT "SafetyFlag_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyFlag" ADD CONSTRAINT "SafetyFlag_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyFlag" ADD CONSTRAINT "SafetyFlag_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrisisNotice" ADD CONSTRAINT "CrisisNotice_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

