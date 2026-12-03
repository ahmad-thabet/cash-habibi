/**
 * #436: one small key-value abstraction over the OS credential store (iOS Keychain,
 * Android Keystore-backed EncryptedSharedPreferences). Tokens and the saved-server list
 * live here, never in AsyncStorage. Tests use createMemoryStore, so nothing about this
 * file requires a device.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** SecureStore keys allow only letters, digits and ".-_"; encode anything else as _xx. */
export function storeKey(raw: string): string {
  return [...raw]
    .map((c) => (/[A-Za-z0-9._-]/.test(c) ? c : `_${c.charCodeAt(0).toString(16)}`))
    .join('');
}

export function createMemoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: async (key) => map.get(key) ?? null,
    setItem: async (key, value) => void map.set(key, value),
    deleteItem: async (key) => void map.delete(key),
  };
}
