// What the model of the chat can take (pictures, sound), its thinking depths and its context size, for the message box.
import { api } from '$lib/api/client';
import { canHear, canSee, runtimeStatus } from '$lib/features/models/model-info';
import type { LiveState } from '$lib/state/live.svelte';
import type { ChatStore } from './chat.svelte';
import * as engine from './engine';
import type { Capability } from './files';
import type { ReasoningProfile } from './reasoning';

// The thinking choices of each model page, kept between visits to the chat.
const profiles = new Map<string, { levels?: ReasoningProfile; saved: string }>();

export class ModelAbilities {
	info = $state<engine.ModelProps | null>(null);
	reasoningProfile = $state<ReasoningProfile>();
	// The thinking depth on the page of the model: "default", "off" or a level. Nothing until it was read.
	reasoningSaved = $state<string>();
	readonly can: Capability = $derived.by(() => {
		const model = this.chat.model;
		const entry = this.live.library?.models.find((item) => item.id === model);
		// Without a model the picture waits in the message box, and the model that is chosen next says what it can take.
		return { vision: this.info?.vision ?? (!model || canSee(entry)), audio: this.info?.audio ?? canHear(entry), video: this.info?.vision ?? false };
	});

	constructor(
		readonly chat: ChatStore,
		readonly live: LiveState
	) {}
}

// Call while a component starts: it follows the model of the chat as long as the component lives.
export function useModelAbilities(chat: ChatStore, live: LiveState): ModelAbilities {
	const abilities = new ModelAbilities(chat, live);
	const model = $derived(chat.model);
	const loaded = $derived(Boolean(model) && runtimeStatus(live.models, model) === 'loaded');

	// A model loaded again is asked again. The last answer stays on the screen until the new one comes, and a question that
	// fails is asked again, so the parts of the message box do not come and go.
	$effect(() => {
		const name = model;
		const ready = loaded;
		abilities.info = name ? engine.lastProps(name) : null;
		if (!name) return;
		if (ready) engine.forgetProps(name);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let current = true;
		const ask = async (pause: number) => {
			const value = await engine.modelProps(name);
			if (!current) return;
			abilities.info = value;
			if (ready && !engine.propsKnown(name)) timer = setTimeout(() => void ask(Math.min(pause * 2, 10_000)), pause);
		};
		void ask(500);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});
	$effect(() => {
		const name = model;
		const show = () => {
			abilities.reasoningProfile = profiles.get(name)?.levels;
			abilities.reasoningSaved = profiles.get(name)?.saved;
		};
		show();
		if (!name) return;
		let current = true;
		void api
			.getModelProfile(name)
			.then((value) => {
				profiles.set(name, { levels: value.profile.chat_reasoning, saved: value.profile.reasoning });
				if (current) show();
			})
			.catch(() => {
				if (current) abilities.reasoningSaved ??= 'default';
			});
		return () => (current = false);
	});
	return abilities;
}
