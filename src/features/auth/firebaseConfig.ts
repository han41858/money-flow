const apiKey = (
  import.meta.env.VITE_FIREBASE_API_KEY as string | undefined
)?.trim();
const authDomain = (
  import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined
)?.trim();
const projectId = (
  import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined
)?.trim();
const appId = (
  import.meta.env.VITE_FIREBASE_APP_ID as string | undefined
)?.trim();

export const firebaseConfigured = Boolean(
  apiKey && authDomain && projectId && appId,
);

export const cloudSyncEnabled =
  firebaseConfigured && import.meta.env.VITE_FIREBASE_CLOUD_ENABLED === 'true';

export const firebaseConfig = { apiKey, authDomain, projectId, appId };
