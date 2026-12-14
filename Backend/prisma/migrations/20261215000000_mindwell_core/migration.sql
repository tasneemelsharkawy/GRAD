-- MindWell core: patient profiles, therapist-patient links, scenes, therapy sessions,
-- session events, scene commands, notifications and contact messages.
-- Additive only: no existing column or row is changed or removed.

-- CreateEnum
CREATE TYPE "LinkStatus" AS ENUM ('PENDING', 'ACTIVE', 'DECLINED', 'CANCELLED', 'REVOKED');
CREATE TYPE "SessionStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "VrConnectionStatus" AS ENUM ('NOT_CONNECTED', 'WAITING', 'CONNECTED', 'DISCONNECTED');
CREATE TYPE "EventSource" AS ENUM ('THERAPIST', 'VR_CLIENT', 'SYSTEM');
CREATE TYPE "CommandOrigin" AS ENUM ('THERAPIST', 'AI_ASSISTANT');
CREATE TYPE "CommandStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'DELIVERED', 'APPLIED', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "TherapistProfile" ADD COLUMN "gender" TEXT,
ADD COLUMN "dateOfBirth" DATE,
ADD COLUMN "hasVrHeadset" BOOLEAN,
ADD COLUMN "clinicAddress" TEXT;

ALTER TABLE "TherapistDocument" ADD COLUMN "mimeType" TEXT,
ADD COLUMN "sizeBytes" INTEGER;

-- CreateTable
CREATE TABLE "PatientProfile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "patientCode" TEXT NOT NULL,
    "gender" TEXT,
    "dateOfBirth" DATE,
    "supportPreferences" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "shareDataWithTherapist" BOOLEAN NOT NULL DEFAULT false,
    "termsAcceptedAt" TIMESTAMP(3),
    "privacyAcceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PatientProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TherapistPatientLink" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "status" "LinkStatus" NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TherapistPatientLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Scene" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "therapeuticPurpose" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scene_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TherapySession" (
    "id" UUID NOT NULL,
    "therapistId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "sceneId" UUID,
    "status" "SessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "plannedMinutes" INTEGER NOT NULL DEFAULT 20,
    "goal" TEXT,
    "sceneConfig" JSONB,
    "checklist" JSONB,
    "anxietyBefore" INTEGER,
    "anxietyPeak" INTEGER,
    "anxietyAfter" INTEGER,
    "notes" TEXT,
    "nextStep" TEXT,
    "summaryShared" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelledById" UUID,
    "vrStatus" "VrConnectionStatus" NOT NULL DEFAULT 'NOT_CONNECTED',
    "vrPairingCodeHash" TEXT,
    "vrPairingExpiresAt" TIMESTAMP(3),
    "vrConnectedAt" TIMESTAMP(3),
    "vrLastSeenAt" TIMESTAMP(3),
    "vrDeviceName" TEXT,
    "vrClientState" TEXT,
    "vrTokenVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TherapySession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TherapySession_plannedMinutes_check" CHECK ("plannedMinutes" BETWEEN 5 AND 180),
    CONSTRAINT "TherapySession_anxiety_check" CHECK (
      ("anxietyBefore" IS NULL OR "anxietyBefore" BETWEEN 0 AND 10) AND
      ("anxietyPeak" IS NULL OR "anxietyPeak" BETWEEN 0 AND 10) AND
      ("anxietyAfter" IS NULL OR "anxietyAfter" BETWEEN 0 AND 10)
    )
);

CREATE TABLE "SessionEvent" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "source" "EventSource" NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SessionEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SceneCommand" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "createdById" UUID,
    "origin" "CommandOrigin" NOT NULL,
    "instruction" TEXT,
    "changes" JSONB NOT NULL,
    "status" "CommandStatus" NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SceneCommand_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactMessage" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "topic" TEXT,
    "message" TEXT NOT NULL,
    "userId" UUID,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PatientProfile_userId_key" ON "PatientProfile"("userId");
CREATE UNIQUE INDEX "PatientProfile_patientCode_key" ON "PatientProfile"("patientCode");
CREATE UNIQUE INDEX "TherapistPatientLink_therapistId_patientId_key" ON "TherapistPatientLink"("therapistId", "patientId");
CREATE INDEX "TherapistPatientLink_patientId_status_idx" ON "TherapistPatientLink"("patientId", "status");
CREATE UNIQUE INDEX "Scene_slug_key" ON "Scene"("slug");
CREATE UNIQUE INDEX "TherapySession_vrPairingCodeHash_key" ON "TherapySession"("vrPairingCodeHash");
CREATE INDEX "TherapySession_therapistId_scheduledAt_idx" ON "TherapySession"("therapistId", "scheduledAt");
CREATE INDEX "TherapySession_patientId_scheduledAt_idx" ON "TherapySession"("patientId", "scheduledAt");
CREATE INDEX "TherapySession_status_vrStatus_idx" ON "TherapySession"("status", "vrStatus");
CREATE INDEX "SessionEvent_sessionId_createdAt_idx" ON "SessionEvent"("sessionId", "createdAt");
CREATE INDEX "SceneCommand_sessionId_status_idx" ON "SceneCommand"("sessionId", "status");
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "PatientProfile" ADD CONSTRAINT "PatientProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TherapistPatientLink" ADD CONSTRAINT "TherapistPatientLink_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TherapistPatientLink" ADD CONSTRAINT "TherapistPatientLink_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TherapySession" ADD CONSTRAINT "TherapySession_therapistId_fkey" FOREIGN KEY ("therapistId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TherapySession" ADD CONSTRAINT "TherapySession_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TherapySession" ADD CONSTRAINT "TherapySession_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SessionEvent" ADD CONSTRAINT "SessionEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SceneCommand" ADD CONSTRAINT "SceneCommand_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "TherapySession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SceneCommand" ADD CONSTRAINT "SceneCommand_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactMessage" ADD CONSTRAINT "ContactMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
