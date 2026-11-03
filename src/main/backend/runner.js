const { startBackendServer } = require('../../../out/backend/server.js');

startBackendServer(5000).then(() => {
  console.log('[EchoBackend Runner] Ready and listening on port 5000');
}).catch((err) => {
  console.error('[EchoBackend Runner] Error starting server:', err);
});
