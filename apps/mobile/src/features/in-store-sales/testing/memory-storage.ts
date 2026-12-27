/** SecureStore in memory, which refuses a value over its limit as the phone does. */
export function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      if (new TextEncoder().encode(value).length > 2048) throw new Error("Value too large");
      values.set(key, value);
    },
    deleteItemAsync: async (key: string) => { values.delete(key); },
  };
}
