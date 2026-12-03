import * as SecureStore from 'expo-secure-store';

import type { KeyValueStore } from './secure-store';

/**
 * #436: the device-backed store (iOS Keychain, Android Keystore-backed
 * EncryptedSharedPreferences). Kept in its own module because importing expo-secure-store
 * pulls in the Expo runtime, which only exists on a device; tests import secure-store.ts
 * (types + memory store) instead.
 */
export function createSecureStore(): KeyValueStore {
  return {
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    deleteItem: (key) => SecureStore.deleteItemAsync(key),
  };
}
