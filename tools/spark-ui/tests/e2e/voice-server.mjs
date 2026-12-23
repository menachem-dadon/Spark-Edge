// Test stand-in for speech to text in the manager (/api/voice): the speech models, their download, and words for a recording.
const MB = 1024 * 1024;
const row = (id, name, languages, size, credit, license) => ({ id, name, languages, size_bytes: size * MB, installed: false, downloading: false, downloaded_bytes: 0, error: '', credit, license, page: `https://huggingface.co/${id}` });

export function createVoice({ publish }) {
	let state;
	let script;
	let requests;

	function reset() {
		state = {
			available: true,
			loaded: '',
			models: [
				row('ivrit-zipformer', 'ivrit.ai Zipformer', ['he'], 69, 'ivrit.ai', 'CC-BY-4.0'),
				row('whisper-tiny', 'Whisper tiny', [], 99, 'OpenAI', 'MIT'),
				row('whisper-base', 'Whisper base', [], 154, 'OpenAI', 'MIT'),
				row('whisper-small', 'Whisper small', [], 358, 'OpenAI', 'MIT'),
				row('whisper-turbo', 'Whisper large v3 turbo', [], 989, 'OpenAI', 'MIT')
			]
		};
		// refuse: the code of the next answers. hold: a download waits in the middle.
		script = { text: 'שלום מהמיקרופון', delayMs: 20, refuse: null, refusePrepare: null, hold: false };
		requests = [];
	}

	const refused = (code) => [{ 'voice-memory': 503, 'voice-missing': 409, 'voice-offline': 403 }[code] ?? 500, { error: 'Refused by the test.', code }];

	async function handle(method, url, body) {
		const route = `${method} ${url.pathname}`;
		if (route === 'GET /api/voice') return [200, state];
		if (route === 'GET /api/test/voice') return [200, { state, requests }];
		if (route === 'POST /api/test/voice') {
			const { installed, available, ...rest } = body ?? {};
			if (available !== undefined) state.available = available;
			script = { ...script, ...rest };
			if (installed) for (const model of state.models) model.installed = installed.includes(model.id);
			publish();
			return [200, { state, requests }];
		}
		if (route === 'POST /api/voice/transcribe') {
			// The header of a WAV file: one channel of 16 bits at 16000 Hz.
			requests.push({ kind: 'transcribe', model: url.searchParams.get('model'), language: url.searchParams.get('language'), channels: body.readUInt16LE(22), rate: body.readUInt32LE(24), bits: body.readUInt16LE(34), seconds: (body.length - 44) / 32000 });
			await new Promise((done) => setTimeout(done, script.delayMs));
			return script.refuse ? refused(script.refuse) : [200, { text: script.text, language: 'he', model: url.searchParams.get('model'), ms: 100 }];
		}
		const model = state.models.find((item) => item.id === body?.model);
		if (!model) return [404, { error: 'There is no speech model with this name.', code: 'voice-unknown' }];
		if (route === 'POST /api/voice/prepare') {
			requests.push({ kind: 'prepare', model: model.id });
			if (script.refusePrepare) return refused(script.refusePrepare);
			state.loaded = model.id;
			return [200, { ok: true }];
		}
		if (route === 'POST /api/voice/models/download') {
			if (script.refuse) return refused(script.refuse);
			Object.assign(model, { downloading: true, downloaded_bytes: Math.round(model.size_bytes / 2), error: '' });
			if (!script.hold) setTimeout(() => {
				if (!model.downloading) return;
				Object.assign(model, { downloading: false, installed: true, downloaded_bytes: model.size_bytes });
				publish();
			}, 150);
		} else if (route === 'POST /api/voice/models/cancel') Object.assign(model, { downloading: false, downloaded_bytes: 0 });
		else if (route === 'POST /api/voice/models/remove') Object.assign(model, { installed: false, downloaded_bytes: 0 });
		else return null;
		publish();
		return [200, state];
	}

	return { reset, handle, state: () => state };
}
