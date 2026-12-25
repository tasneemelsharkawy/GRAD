-- What the patient fears, as recorded by one therapist, and what that therapist did with the scene suggestions.
CREATE TABLE "FearProfile" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "fears" JSONB NOT NULL,
    "triggers" TEXT[],
    "motionSickness" TEXT NOT NULL DEFAULT 'NONE',
    "goal" TEXT,
    "goalNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FearProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FearProfile_therapistId_patientId_key" ON "FearProfile"("therapistId", "patientId");
ALTER TABLE "FearProfile" ADD CONSTRAINT "FearProfile_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FearProfile" ADD CONSTRAINT "FearProfile_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SceneSuggestionDecision" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "sceneId" UUID NOT NULL,
    "sessionId" UUID,
    "decision" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "suggested" JSONB NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SceneSuggestionDecision_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SceneSuggestionDecision_therapistId_patientId_createdAt_idx" ON "SceneSuggestionDecision"("therapistId", "patientId", "createdAt");
ALTER TABLE "SceneSuggestionDecision" ADD CONSTRAINT "SceneSuggestionDecision_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SceneSuggestionDecision" ADD CONSTRAINT "SceneSuggestionDecision_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SceneSuggestionDecision" ADD CONSTRAINT "SceneSuggestionDecision_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SceneSuggestionDecision" ADD CONSTRAINT "SceneSuggestionDecision_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
