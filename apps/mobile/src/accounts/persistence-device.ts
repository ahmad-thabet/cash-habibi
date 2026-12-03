import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';

import { MOBILE_CACHE_PERSIST_KEY } from './query-client';

/**
 * Device-only wiring for the persisted query cache (#438): AsyncStorage imports break the
 * RN-free unit tests, so the storage persister lives here, away from query-client.ts.
 */
export function mobileCachePersister() {
  return createAsyncStoragePersister({ storage: AsyncStorage, key: MOBILE_CACHE_PERSIST_KEY });
}

export async function clearPersistedCache(): Promise<void> {
  await AsyncStorage.removeItem(MOBILE_CACHE_PERSIST_KEY);
}
