export const LOCAL_FLOW_DATABASE_NAME = 'money-flow';

export function deleteLocalFlowDatabase() {
  try {
    const request = indexedDB.deleteDatabase(LOCAL_FLOW_DATABASE_NAME);
    // A blocked request can finish when other tabs close their connections.
    request.onerror = (event) => event.preventDefault();
  } catch {
    // Storage may be unavailable. Keep startup independent and retry next load.
  }
}
