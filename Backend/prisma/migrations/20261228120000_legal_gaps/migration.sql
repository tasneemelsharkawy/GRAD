-- A session can also end because the therapist's access ended: they removed the patient, or were suspended.
ALTER TYPE "SessionEndReason" ADD VALUE 'ACCESS_ENDED';

-- The licence: until when it is valid, when an administrator compared it with the document, and who supervises the
-- therapist. Without a date the licence shows none, or nobody has looked at it yet (licenseCheckedAt is empty then).
ALTER TABLE "TherapistProfile"
  ADD COLUMN "licenseExpiresAt" DATE,
  ADD COLUMN "licenseCheckedAt" TIMESTAMP(3),
  ADD COLUMN "licenseRemindedAt" TIMESTAMP(3),
  ADD COLUMN "supervisorName" TEXT,
  ADD COLUMN "supervisorLicenseNumber" TEXT;

-- The register of what patients asked for about their data. It outlives the account: after a deletion only the patient
-- code, the kind of request, the dates and the answer remain.
CREATE TYPE "DataRequestKind" AS ENUM ('COPY', 'CORRECTION', 'DELETION', 'RESTRICTION');
CREATE TYPE "DataRequestStatus" AS ENUM ('OPEN', 'COMPLETED', 'REFUSED', 'CANCELLED');

CREATE TABLE "DataRequest" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "patientCode" TEXT NOT NULL,
    "kind" "DataRequestKind" NOT NULL,
    "status" "DataRequestStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "receivedById" UUID,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "answer" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" UUID,
    -- The patient and the kind while the request is open, so that there is never a second one, also when somebody clicks twice.
    "openKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DataRequest_status_dueAt_idx" ON "DataRequest"("status", "dueAt");
CREATE INDEX "DataRequest_userId_createdAt_idx" ON "DataRequest"("userId", "createdAt");
CREATE UNIQUE INDEX "DataRequest_openKey_key" ON "DataRequest"("openKey");

ALTER TABLE "DataRequest" ADD CONSTRAINT "DataRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
