// Modules that vite.config.ts makes at build time.

declare module 'virtual:spark-tokens.css';

declare module 'virtual:spark-errors' {
	// The messages of tools/sparkmoe/errors.json, by Spark Edge error code.
	const errors: Readonly<Record<string, { readonly he: string; readonly en: string }>>;
	export default errors;
}
