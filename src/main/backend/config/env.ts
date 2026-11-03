export const config = {
  port: parseInt(process.env.ECHO_PORT || process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: '*'
};
