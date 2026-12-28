// Modules that vite.config.ts makes at build time.

declare module 'virtual:spark-tokens.css';

declare module 'virtual:spark-errors' {
	// The messages of tools/sparkmoe/errors.json, by Spark Edge error code.
	const errors: Readonly<Record<string, { readonly he: string; readonly en: string }>>;
	export default errors;
}

declare module 'virtual:spark-vendors' {
	// The folder of the logos of the model makers (src/lib/assets/vendors), and the endings of the files that are not svg.
	export const folder: string;
	export const endings: Record<string, string>;
}
