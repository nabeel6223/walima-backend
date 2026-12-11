import { Storage } from "@google-cloud/storage";
import { JWT } from "google-auth-library";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const legacyKeyPath = fileURLToPath(
  new URL("../wedding-gcp.json", import.meta.url),
);

export async function createStorageClient({
  projectId,
  credentialsJson,
  credentialsPath,
  fallbackPath = legacyKeyPath,
} = {}) {
  let credentials;
  if (credentialsJson) {
    try {
      credentials = JSON.parse(credentialsJson);
    } catch {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS_JSON must contain the complete service-account JSON object, not a file path.');
    }
  } else {
    const keyPath = credentialsPath || (fallbackPath && existsSync(fallbackPath) ? fallbackPath : null);
    if (!keyPath) return new Storage({ projectId }); // ADC: local gcloud login or attached identity.
    try {
      credentials = JSON.parse(await readFile(keyPath, "utf8"));
    } catch {
      throw new Error('Could not read the GCP service-account JSON file. Check its path and format.');
    }
  }
  if (
    !credentials ||
    credentials.type !== "service_account" ||
    typeof credentials.client_email !== "string" ||
    !credentials.client_email ||
    typeof credentials.private_key !== "string" ||
    !credentials.private_key
  ) {
    throw new Error(
      "GCP credentials must contain a service_account JSON object with client_email and private_key. For gcloud user credentials, leave GOOGLE_APPLICATION_CREDENTIALS_JSON and GOOGLE_APPLICATION_CREDENTIALS unset and use ADC.",
    );
  }
  const authClient = new JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    keyId: credentials.private_key_id,
    scopes: ["https://www.googleapis.com/auth/devstorage.read_write"],
  });
  return new Storage({
    projectId: projectId || credentials.project_id,
    authClient,
  });
}
