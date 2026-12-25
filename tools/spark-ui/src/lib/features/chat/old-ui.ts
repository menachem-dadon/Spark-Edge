// What the old UI left in this browser. import.ts reads it, and loads only when there is something to read.
export const OLD_DATABASE = 'LlamaUi';
export const OLD_SETTINGS_KEY = 'LlamaUi.config';

// False when this browser never had the old UI. A browser that cannot tell answers true.
export async function hasOldDatabase(factory: IDBFactory = indexedDB): Promise<boolean> {
	if (typeof factory.databases !== 'function') return true;
	return (await factory.databases()).some((item) => item.name === OLD_DATABASE);
}
