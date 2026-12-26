/* npm run documents:encrypt: encrypts the uploaded documents that were stored before DOCUMENT_KEY was set. */
import "dotenv/config";
import { encryptStoredDocuments } from "../src/services/documentStore.js";

try {
  const { encrypted, already } = await encryptStoredDocuments();
  console.log(`${encrypted} documents encrypted, ${already} were encrypted already.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
