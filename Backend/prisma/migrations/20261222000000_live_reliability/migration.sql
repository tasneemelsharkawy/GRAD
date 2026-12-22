-- A command the headset fetched but never answered. The therapist sees it and can send it again.
ALTER TYPE "CommandStatus" ADD VALUE 'UNCONFIRMED' BEFORE 'EXPIRED';

ALTER TABLE "SceneCommand" ADD COLUMN "deliveries" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "SceneCommand_status_deliveredAt_idx" ON "SceneCommand"("status", "deliveredAt");

-- Set when a session was never closed; cleared when its headset comes back.
ALTER TABLE "TherapySession" ADD COLUMN "needsReviewAt" TIMESTAMP(3);

-- False for scenes the website describes but the headset application does not contain yet.
ALTER TABLE "Scene" ADD COLUMN "headsetAvailable" BOOLEAN NOT NULL DEFAULT true;
