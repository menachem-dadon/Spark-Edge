// Which artifact of the open conversation shows beside it.
import { artifactReader, type Artifact, type ArtifactPlace, type Artifacts } from './artifacts';
import type { ChatMessage } from './types';

export class ArtifactView {
	readonly #path: () => ChatMessage[];
	readonly #read = artifactReader();
	#open = $state.raw<ArtifactPlace | null>(null);
	readonly #found = $derived.by((): Artifacts => this.#read(this.#path()));

	constructor(path: () => ChatMessage[]) {
		this.#path = path;
	}

	get found(): Artifacts {
		return this.#found;
	}

	// The open one, while the shown path of the conversation still has it.
	get shown(): { artifact: Artifact; version: number } | null {
		const artifact = this.#open && this.#found.all.get(this.#open.key);
		return artifact ? { artifact, version: Math.min(this.#open!.version, artifact.versions.length - 1) } : null;
	}

	show({ key, version }: ArtifactPlace): void {
		this.#open = { key, version };
	}

	close(): void {
		this.#open = null;
	}
}
