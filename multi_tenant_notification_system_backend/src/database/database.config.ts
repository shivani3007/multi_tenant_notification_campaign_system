export interface MongoDatabaseConfig {
  uri: string;
  dbName: string;
  serverSelectionTimeoutMS: number;
  connectTimeoutMS: number;
  socketTimeoutMS: number;
  autoIndex: boolean;
}

export function getMongoDatabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
): MongoDatabaseConfig {
  const uri = env.MONGODB_URI;

  if (!uri) {
    throw new Error(
      'Missing required environment variable: MONGODB_URI. Copy .env.example to .env and configure MongoDB.',
    );
  }

  return {
    uri,
    dbName: env.MONGO_INITDB_DATABASE || 'relay',
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    autoIndex: env.NODE_ENV !== 'production',
  };
}
