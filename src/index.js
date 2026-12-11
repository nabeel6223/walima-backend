import { app, pool, port, host, bucketName } from './runtime.js';

const server = app.listen(port, host, () => {
  console.log(
    `Walima API listening on http://${host}:${port}`,
  );
  if (!bucketName)
    console.log(
      "Set GCS_BUCKET and Google Application Default Credentials to enable uploads.",
    );
  if (!pool)
    console.log(
      "Set DATABASE_URL and run npm run db:migrate to save guest forms.",
    );
});
server.requestTimeout = 30 * 60 * 1000;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.close(() => {
      pool?.end().catch(() => {
        process.exitCode = 1;
      });
    });
    server.closeAllConnections();
  });
