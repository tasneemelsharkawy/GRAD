-- A therapist sends a photo of the national ID with the certificate when signing up, for the review.
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'NATIONAL_ID' BEFORE 'OTHER';
