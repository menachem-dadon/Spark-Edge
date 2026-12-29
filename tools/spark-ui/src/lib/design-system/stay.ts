// A way out that never ends. Svelte stops all the effects of a block that leaves, and keeps the block in the page until its way out
// ends. So a block with out:stay sleeps when its {#if} turns false: nothing in it follows the data or changes the page. When the
// {#if} turns true again it goes on from there, and what changed meanwhile is drawn once.
export function stay(node: HTMLElement): { duration: number } {
	const never = { cancel() {}, onfinish: null, effect: null, currentTime: 0 } as unknown as Animation;
	node.animate = () => never;
	return { duration: 1 };
}
