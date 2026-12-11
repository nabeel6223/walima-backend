import { X509Certificate } from 'node:crypto';

export function databaseConnectionOptions(connectionString, certificate) {
  if (!certificate?.trim()) return { connectionString };
  const ca = certificate.trim().replace(/\\n/g, '\n');
  try {
    if (!ca.includes('-----END CERTIFICATE-----')) throw new Error('Incomplete certificate');
    new X509Certificate(ca);
  } catch {
    throw new Error('DATABASE_CA_CERT must contain the complete PEM certificate. In .env, wrap the entire multiline value in double quotes, including BEGIN and END CERTIFICATE.');
  }
  const url = new URL(connectionString);
  if (['sslmode', 'sslrootcert', 'sslcert', 'sslkey'].some(key => url.searchParams.has(key))) {
    throw new Error('Remove sslmode, sslrootcert, sslcert, and sslkey from DATABASE_URL when using DATABASE_CA_CERT; these URL options override the trusted certificate.');
  }
  return { connectionString, ssl: { ca, rejectUnauthorized: true } };
}
