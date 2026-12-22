-- CreateEnum
CREATE TYPE "TherapistObservation" AS ENUM ('CALM', 'COPING', 'AVOIDANT', 'OVERWHELMED');

-- CreateEnum
CREATE TYPE "FeedbackPace" AS ENUM ('SLOWER', 'SAME', 'FASTER');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PENDING', 'APPROVED', 'MODIFIED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "HomeworkCategory" AS ENUM ('REAL_WORLD', 'BREATHING', 'GROUNDING');

-- CreateEnum
CREATE TYPE "HomeworkStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "params" JSONB;

-- AlterTable
ALTER TABLE "PatientProfile" ADD COLUMN     "exposurePreferences" JSONB;

-- AlterTable
ALTER TABLE "SceneCommand" ADD COLUMN     "approvedById" UUID;

-- AlterTable
ALTER TABLE "SessionEvent" ADD COLUMN     "dedupeKey" TEXT;

-- AlterTable
ALTER TABLE "TherapySession" ADD COLUMN     "authorizedLevel" INTEGER,
ADD COLUMN     "exposureSummary" JSONB,
ADD COLUMN     "feedbackAt" TIMESTAMP(3),
ADD COLUMN     "feedbackNote" TEXT,
ADD COLUMN     "feedbackPace" "FeedbackPace",
ADD COLUMN     "observation" "TherapistObservation",
ADD COLUMN     "telemetryPurgedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ExposureRecommendation" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "sceneId" UUID NOT NULL,
    "sourceSessionId" UUID,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PENDING',
    "engine" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "currentLevel" INTEGER NOT NULL,
    "proposedLevel" INTEGER NOT NULL,
    "changes" JSONB NOT NULL,
    "factors" JSONB NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decidedById" UUID,
    "decisionNote" TEXT,
    "overrideReason" TEXT,
    "finalChanges" JSONB,
    "appliedSessionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExposureRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StageGateRule" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "maxEndSuds" INTEGER NOT NULL DEFAULT 30,
    "maxPeakSuds" INTEGER NOT NULL DEFAULT 80,
    "minStageSeconds" INTEGER NOT NULL DEFAULT 180,
    "minSuccessfulVisits" INTEGER NOT NULL DEFAULT 1,
    "maxStopRequests" INTEGER NOT NULL DEFAULT 0,
    "maxLevelJump" INTEGER NOT NULL DEFAULT 1,
    "levelCeiling" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StageGateRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessionReport" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'DRAFT',
    "language" TEXT NOT NULL DEFAULT 'en',
    "engine" TEXT NOT NULL,
    "facts" JSONB NOT NULL,
    "sections" JSONB NOT NULL,
    "editedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HomeworkTask" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "sessionId" UUID,
    "category" "HomeworkCategory" NOT NULL DEFAULT 'REAL_WORLD',
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "status" "HomeworkStatus" NOT NULL DEFAULT 'ASSIGNED',
    "expectation" TEXT,
    "preSuds" INTEGER,
    "startedAt" TIMESTAMP(3),
    "actualOutcome" TEXT,
    "postSuds" INTEGER,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HomeworkTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "patientId" UUID,
    "reason" TEXT,
    "metadata" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetentionRun" (
    "id" UUID NOT NULL,
    "policy" JSONB NOT NULL,
    "deleted" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetentionRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExposureRecommendation_therapistId_status_idx" ON "ExposureRecommendation"("therapistId", "status");

-- CreateIndex
CREATE INDEX "ExposureRecommendation_patientId_createdAt_idx" ON "ExposureRecommendation"("patientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StageGateRule_therapistId_patientId_key" ON "StageGateRule"("therapistId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "SessionReport_sessionId_key" ON "SessionReport"("sessionId");

-- CreateIndex
CREATE INDEX "HomeworkTask_patientId_status_idx" ON "HomeworkTask"("patientId", "status");

-- CreateIndex
CREATE INDEX "HomeworkTask_therapistId_status_idx" ON "HomeworkTask"("therapistId", "status");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_patientId_createdAt_idx" ON "AuditLog"("patientId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "SessionEvent_createdAt_idx" ON "SessionEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SessionEvent_sessionId_dedupeKey_key" ON "SessionEvent"("sessionId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_sourceSessionId_fkey" FOREIGN KEY ("sourceSessionId") REFERENCES "TherapySession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_appliedSessionId_fkey" FOREIGN KEY ("appliedSessionId") REFERENCES "TherapySession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageGateRule" ADD CONSTRAINT "StageGateRule_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageGateRule" ADD CONSTRAINT "StageGateRule_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessionReport" ADD CONSTRAINT "SessionReport_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkTask" ADD CONSTRAINT "HomeworkTask_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkTask" ADD CONSTRAINT "HomeworkTask_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkTask" ADD CONSTRAINT "HomeworkTask_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- An AI proposal can never be sent to a headset without the therapist who approved it.
-- NOT VALID: applies to every new or changed row without re-checking old ones.
ALTER TABLE "SceneCommand" ADD CONSTRAINT "SceneCommand_ai_needs_approval"
  CHECK ("origin" <> 'AI_ASSISTANT' OR "status" IN ('PROPOSED', 'REJECTED', 'EXPIRED') OR "approvedById" IS NOT NULL) NOT VALID;

-- The same guarantee for recommendations: a decision always names who made it.
ALTER TABLE "ExposureRecommendation" ADD CONSTRAINT "ExposureRecommendation_decision_needs_therapist"
  CHECK ("status" IN ('PENDING', 'SUPERSEDED') OR "decidedById" IS NOT NULL);

-- SUDS ratings are 0 to 100.
ALTER TABLE "HomeworkTask" ADD CONSTRAINT "HomeworkTask_suds_range"
  CHECK (("preSuds" IS NULL OR "preSuds" BETWEEN 0 AND 100) AND ("postSuds" IS NULL OR "postSuds" BETWEEN 0 AND 100));

-- The audit trail is append-only. Only the retention job, which sets mindwell.audit_retention for its own
-- transaction, may delete entries that are past their retention period.
CREATE FUNCTION "mindwell_audit_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('mindwell.audit_retention', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'The audit log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_append_only" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "mindwell_audit_append_only"();
