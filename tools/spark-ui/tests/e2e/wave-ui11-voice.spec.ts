// Wave UI-11, part 5: speech in the message box (13.1 to 13.4, 15.22). Edge plays a tone in place of the microphone.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { axe, go, moreSettings, openApp, pick, pushLive, said } from './helpers';
import { composer, loaded, open, script, state, toast } from './ui11-helpers';

test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['microphone'] });

const HEBREW = 'ivrit-zipformer';
const sendButton = (page: Page) => page.locator('.send-btn');
const smallMic = (page: Page) => page.locator('[data-mic]');
const bar = (page: Page) => page.locator('.rec');
const files = (page: Page) => page.locator('.composer .files');

async function speech(page: Page, values: Record<string, unknown> = {}): Promise<void> {
	await page.request.post('/api/test/voice', { data: values });
}

async function heard(page: Page) {
	const { requests } = (await (await page.request.get('/api/test/voice')).json()) as { requests: { kind: string; model: string; language?: string; rate?: number; channels?: number; bits?: number; seconds?: number }[] };
	return requests;
}

// "beside" puts the microphone next to the send button, so it is there with text in the box too.
async function openVoice(page: Page, { installed = [HEBREW], hears = false, beside = false, ...options }: { installed?: string[]; hears?: boolean; beside?: boolean } & Parameters<typeof open>[1] = {}): Promise<void> {
	await open(page, options);
	// A model that hears gets the recording itself only when the user chose that.
	if (beside || hears) await page.request.post('/api/ui-preferences', { data: { values: { voice: { ...(beside && { micButton: false }), ...(hears && { mode: 'auto' }) } } } });
	if (beside) await expect(smallMic(page)).toBeVisible();
	if (hears) {
		await script(page, { audio: true });
		// The model is asked again when it loads.
		await pushLive(page, { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'unloaded' } }], stale: false } });
		await pushLive(page, loaded);
	}
	await speech(page, { installed });
}

async function recording(page: Page): Promise<void> {
	await expect(bar(page)).toHaveAttribute('data-voice', 'recording');
	await expect(page.locator('.rec .time')).not.toHaveText('0:00', { timeout: 5000 });
}

async function record(page: Page, button = sendButton(page)): Promise<void> {
	await button.click();
	await recording(page);
}

// A microphone that gives nothing, or that does not open.
async function microphone(page: Page, kind: 'silent' | 'NotAllowedError' | 'NotFoundError' | 'NotReadableError'): Promise<void> {
	await page.evaluate((value) => {
		navigator.mediaDevices.getUserMedia = async () => {
			if (value !== 'silent') throw new DOMException('test', value);
			const context = new AudioContext();
			const target = context.createMediaStreamDestination();
			(window as unknown as { micTrack: MediaStreamTrack }).micTrack = target.stream.getAudioTracks()[0]!;
			return target.stream;
		};
	}, kind);
}

test.describe('dictation', () => {
	test('one press records, the next one puts the words in the box, and nothing is sent', async ({ page }) => {
		await openVoice(page);
		// The send button is a microphone while the box is empty, and the small one shows only while it records.
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await expect(smallMic(page)).toHaveCount(0);
		await record(page);
		await expect(bar(page)).toContainText('הדיבור יהפוך לטקסט');
		await expect(page.locator('.rec .meter .on').first()).toBeVisible();
		await expect(sendButton(page)).toHaveAccessibleName('עצירת ההקלטה');
		await expect(smallMic(page)).toHaveAttribute('aria-pressed', 'true');
		expect(await axe(page)).toEqual([]);
		await sendButton(page).click();
		await expect(composer(page)).toHaveValue('שלום מהמיקרופון');
		await expect(composer(page)).toBeFocused();
		await expect(bar(page)).toHaveCount(0);
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
		const [prepared, sent] = await heard(page);
		expect(prepared).toEqual({ kind: 'prepare', model: HEBREW });
		expect(sent).toMatchObject({ kind: 'transcribe', model: HEBREW, language: 'he', rate: 16000, channels: 1, bits: 16 });
		expect(sent?.seconds).toBeGreaterThan(0.8);
		expect((await state(page)).requests).toHaveLength(0);
	});

	test('the context ring stands next to the send button, with text and without it', async ({ page }) => {
		await openVoice(page);
		const gap = async () => {
			const [ring, send] = [(await page.locator('.context-ring').boundingBox())!, (await sendButton(page).boundingBox())!];
			return Math.round(Math.max(ring.x, send.x) - Math.min(ring.x + ring.width, send.x + send.width));
		};
		expect(await gap()).toBe(6);
		await composer(page).fill('טקסט');
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
		await expect(smallMic(page)).toHaveCount(0);
		expect(await gap()).toBe(6);
	});

	test('the words go where the cursor is', async ({ page }) => {
		await openVoice(page, { beside: true });
		await composer(page).fill('לפני אחרי');
		await composer(page).evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(5, 5));
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
		await record(page, smallMic(page));
		// Enter ends the recording. It does not send the text that is in the box.
		await composer(page).press('Enter');
		await expect(composer(page)).toHaveValue('לפני שלום מהמיקרופון אחרי');
		expect((await state(page)).requests).toHaveLength(0);
	});

	test('Esc and the button of the bar cancel', async ({ page }) => {
		await openVoice(page);
		await record(page);
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
		await record(page);
		await bar(page).getByRole('button', { name: 'ביטול ההקלטה' }).click();
		await expect(bar(page)).toHaveCount(0);
		expect((await heard(page)).filter((item) => item.kind === 'transcribe')).toEqual([]);
		// Also while the words are found.
		await speech(page, { delayMs: 1500 });
		await record(page);
		await sendButton(page).click();
		await expect(bar(page)).toContainText('הופך את הדיבור לטקסט');
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await page.waitForTimeout(1700);
		await expect(composer(page)).toHaveValue('');
	});

	test('a visit to another screen ends the recording and keeps the words', async ({ page }) => {
		await openVoice(page);
		await record(page);
		await go(page, 'settings/voice');
		await expect(page.locator('[data-panel="voice"]')).toBeVisible();
		await expect.poll(async () => (await heard(page)).filter((item) => item.kind === 'transcribe').length).toBe(1);
		await go(page, 'chat');
		await expect(composer(page)).toHaveValue('שלום מהמיקרופון');
	});

	test('a recording stops by itself after 5 minutes', async ({ page }) => {
		await openVoice(page);
		await page.clock.install();
		await record(page);
		await page.clock.fastForward('05:01');
		await expect(toast(page)).toContainText('הגיעה לאורך המרבי');
		await expect(composer(page)).toHaveValue('שלום מהמיקרופון');
	});

	test('problems are explained, and the text in the box stays', async ({ page }) => {
		await openVoice(page, { beside: true });
		await composer(page).fill('טקסט');
		for (const [kind, text] of [['NotAllowedError', 'אין הרשאה למיקרופון'], ['NotFoundError', 'לא נמצא מיקרופון'], ['NotReadableError', 'המיקרופון לא נפתח']] as const) {
			await microphone(page, kind);
			await smallMic(page).click();
			await expect(toast(page)).toContainText(text);
			await expect(bar(page)).toHaveCount(0);
		}
		await microphone(page, 'silent');
		await record(page, smallMic(page));
		await smallMic(page).click();
		await expect(toast(page)).toContainText('לא נשמע דיבור');
		// The microphone is pulled out in the middle.
		await record(page, smallMic(page));
		await page.evaluate(() => (window as unknown as { micTrack: MediaStreamTrack }).micTrack.dispatchEvent(new Event('ended')));
		await expect(bar(page)).toHaveCount(0);
		await speech(page, { refusePrepare: 'voice-memory' });
		await smallMic(page).click();
		await expect(toast(page)).toContainText('אין מספיק זיכרון פנוי למודל התמלול');
		await expect(bar(page)).toHaveCount(0);
		await expect(composer(page)).toHaveValue('טקסט');
	});

	test('without a speech model a sheet downloads one and then records', async ({ page }) => {
		await openVoice(page, { installed: [] });
		await sendButton(page).click();
		const sheet = page.getByRole('dialog', { name: 'כדי להכתיב צריך מודל תמלול' });
		await expect(sheet).toContainText('ivrit.ai');
		await expect(sheet).toContainText('CC-BY-4.0');
		await expect(sheet.getByRole('button', { name: 'להתחיל להקליט' })).toBeDisabled();
		expect(await axe(page)).toEqual([]);
		// Another language needs another model.
		await pick(sheet.getByLabel('שפת הדיבור'), 'אנגלית');
		await expect(sheet).toContainText('Whisper base');
		await pick(sheet.getByLabel('שפת הדיבור'), 'עברית');
		await sheet.getByRole('button', { name: 'להוריד (69MB)' }).click();
		await expect(sheet).toContainText('מוכן');
		await sheet.getByRole('button', { name: 'להתחיל להקליט' }).click();
		await recording(page);
		await sendButton(page).click();
		await expect(composer(page)).toHaveValue('שלום מהמיקרופון');
	});

	test('a build without speech recognition says so', async ({ page }) => {
		await openVoice(page);
		await speech(page, { available: false });
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
		await smallMic(page).click();
		await expect(toast(page)).toContainText('אין רכיב תמלול');
	});
});

const flex = ['display', 'align-items', 'column-gap'];
const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'background-color'];
const cases: FrameCase[] = [
	{ name: 'bar', theirs: '#recBar', ours: '.rec', props: [...flex, ...box, 'height', 'font-size', 'color'] },
	{ name: 'dot', theirs: '#recBar .dot', ours: '.rec .dot', props: ['width', 'height', 'background-color'] },
	{ name: 'time', theirs: '#recBar .time', ours: '.rec .time', props: ['font-weight', 'font-size', 'color', 'direction'] },
	{ name: 'meter', theirs: '#recBar .meter', ours: '.rec .meter', props: flex },
	{ name: 'meter bar', theirs: '#recBar .meter i:first-child', ours: '.rec .meter i:first-child', props: ['width', 'height', 'border-top-left-radius', 'background-color'] },
	{ name: 'cancel', theirs: '#recCancel', ours: '.rec .icon-btn', props: ['width', 'height', 'color'] },
	{ name: 'microphone', theirs: '#micBtn', ours: '[data-mic]', props: ['width', 'height', 'color', 'background-color', 'border-top-left-radius'] }
];

for (const theme of ['light', 'dark'] as const) {
	test(`the recording has the styles of the prototype, ${theme}`, async ({ page, context }) => {
		await openVoice(page, { theme });
		const prototype = await openPrototype(context, theme);
		await record(page);
		await prototype.evaluate(() => document.querySelector<HTMLElement>('#micBtn')?.click());
		await page.mouse.move(0, 0);
		await prototype.mouse.move(0, 0);
		const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props)));
		// The sound of the test microphone comes and goes, and the bars of the meter with it.
		await expect(async () => {
			const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props)));
			expect(compareFrame(cases, theirs, ours)).toEqual([]);
		}).toPass({ timeout: 10_000 });
	});
}

test.describe('a voice message for a model that hears', () => {
	test('waits in the box with its words, and goes to the model as sound', async ({ page }) => {
		await openVoice(page, { hears: true });
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await record(page);
		await expect(bar(page)).toContainText('הודעה קולית');
		await expect(sendButton(page)).toHaveAccessibleName('עצירת ההקלטה ושליחה');
		// The small button only ends the recording, so it can be heard or removed first.
		await smallMic(page).click();
		await expect(files(page)).toContainText('הודעה קולית');
		await files(page).getByRole('button', { name: /הודעה קולית/ }).first().click();
		await expect(page.locator('.side-panel audio')).toBeVisible();
		await page.locator('[data-side-close]').click();
		await sendButton(page).click();
		const said = page.locator('.msg-user .said');
		await expect(said).toHaveText('שלום מהמיקרופון');
		expect(await axe(page)).toEqual([]);
		await expect.poll(async () => (await state(page)).requests.length).toBeGreaterThan(0);
		const { requests, conversations } = await state(page);
		const content = requests[0]?.body.messages.at(-1)?.content as unknown as { type: string; text?: string; input_audio?: { data: string; format: string } }[];
		const sound = content.find((part) => part.type === 'input_audio')?.input_audio;
		expect(sound?.format).toBe('wav');
		expect(Buffer.from(sound?.data ?? '', 'base64').subarray(0, 4).toString()).toBe('RIFF');
		expect(content.some((part) => part.text?.includes('שלום מהמיקרופון'))).toBe(false);
		expect(conversations[0]?.name).toBe('שלום מהמיקרופון');
		expect(conversations[0]?.messages[0]).toMatchObject({ content: '', extra: [{ type: 'audio', name: 'Voice message.wav', mime: 'audio/wav', transcript: 'שלום מהמיקרופון' }] });
	});

	test('one more press on the send button sends it at once', async ({ page }) => {
		await openVoice(page, { hears: true });
		await record(page);
		await sendButton(page).click();
		await expect(page.locator('.msg-user .said')).toHaveText('שלום מהמיקרופון');
		await expect(files(page)).toHaveCount(0);
	});

	test('works without a speech model, and becomes text when nobody chose the recording itself', async ({ page }) => {
		await openVoice(page, { hears: true, installed: [] });
		await record(page);
		await smallMic(page).click();
		await expect(files(page)).toContainText('הודעה קולית');
		expect(await heard(page)).toEqual([]);
		await files(page).getByRole('button', { name: 'הסרת הודעה קולית' }).click();
		await speech(page, { installed: [HEBREW] });
		await page.request.post('/api/ui-preferences', { data: { values: { voice: null } } });
		await record(page);
		await sendButton(page).click();
		await expect(composer(page)).toHaveValue('שלום מהמיקרופון');
	});
});

test.describe('Settings > Voice', () => {
	const panel = (page: Page) => page.locator('[data-panel="voice"]');
	const saved = async (page: Page) => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { voice?: Record<string, unknown> } }).values.voice;

	test('the language is there in the basic level and chooses the model', async ({ page }) => {
		await openApp(page, 'settings/voice');
		await expect(panel(page).getByRole('combobox', { name: 'שפת הדיבור' })).toHaveText('עברית');
		await expect(panel(page)).toContainText('ivrit.ai Zipformer');
		await expect(panel(page).getByLabel('מודל התמלול', { exact: true })).toHaveCount(0);
		await expect(panel(page)).not.toContainText('הגברת דיבור שקט');
		await pick(panel(page).getByRole('combobox', { name: 'שפת הדיבור' }), 'זיהוי אוטומטי');
		await expect(panel(page).getByRole('button', { name: 'להוריד (154MB)' })).toBeVisible();
		expect(await saved(page)).toEqual({ language: 'auto' });
		await pick(panel(page).getByRole('combobox', { name: 'שפת הדיבור' }), 'עברית');
		await expect.poll(() => saved(page)).toBeUndefined();
		expect(await axe(page)).toEqual([]);
	});

	test('downloads, cancels, explains a problem and deletes a model', async ({ page }) => {
		await openApp(page, 'settings/voice', { level: 'advanced' });
		await speech(page, { hold: true });
		await panel(page).getByRole('button', { name: 'להוריד (69MB)' }).click();
		await expect(panel(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
		await panel(page).getByRole('button', { name: 'ביטול ההורדה' }).click();
		await speech(page, { hold: false, refuse: 'voice-offline' });
		await panel(page).getByRole('button', { name: 'להוריד (69MB)' }).click();
		await expect(toast(page)).toContainText('הורדות מ-Hugging Face כבויות');
		await speech(page, { refuse: null });
		await panel(page).getByRole('button', { name: 'להוריד (69MB)' }).click();
		await expect(panel(page)).toContainText('מוכן');
		await panel(page).getByRole('button', { name: 'מחיקת ivrit.ai Zipformer מהמחשב' }).click();
		await expect(said(page)).toContainText('נמחק מהמחשב');
		await expect(panel(page).getByRole('button', { name: 'להוריד (69MB)' })).toBeVisible();
	});

	test('the sizes of Whisper, the microphones and the sound are kept', async ({ page }) => {
		await openApp(page, 'settings/voice', { level: 'advanced' });
		await pick(panel(page).getByRole('combobox', { name: 'שפת הדיבור' }), 'אנגלית');
		const models = panel(page).getByLabel('מודל התמלול', { exact: true });
		await expect(models.locator('option')).toHaveText(['Whisper tiny (99MB)', 'Whisper base (154MB)', 'Whisper small (358MB)', 'Whisper large v3 turbo (989MB)']);
		await models.selectOption('whisper-small');
		await expect(panel(page).getByRole('button', { name: 'להוריד (358MB)' })).toBeVisible();
		const microphones = panel(page).getByLabel('מיקרופון', { exact: true });
		await expect(microphones.locator('option')).not.toHaveCount(1);
		await microphones.selectOption({ index: 1 });
		await panel(page).getByRole('switch', { name: 'סינון רעשי רקע' }).click();
		await expect(panel(page).getByRole('button', { name: 'תמיד הכתבה' })).toHaveAttribute('aria-pressed', 'true');
		await panel(page).getByRole('button', { name: 'אוטומטי', exact: true }).click();
		await expect.poll(() => saved(page)).toMatchObject({ language: 'en', otherModel: 'whisper-small', noise: true, mode: 'auto', microphone: expect.stringMatching(/.+/) });
		await page.reload();
		await expect(panel(page).getByRole('switch', { name: 'סינון רעשי רקע' })).toBeChecked();
		await expect(microphones).not.toHaveValue('');
		await expect(panel(page).getByRole('button', { name: 'אוטומטי', exact: true })).toHaveAttribute('aria-pressed', 'true');
	});

	test('the microphone button can stay out of the empty box', async ({ page }) => {
		await openVoice(page);
		await page.request.post('/api/ui-preferences', { data: { values: { voice: { micButton: false } } } });
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
		await expect(smallMic(page)).toBeVisible();
	});

	test('a build without speech recognition says so', async ({ page }) => {
		await openApp(page, 'settings/voice');
		await speech(page, { available: false });
		await expect(panel(page)).toContainText('אין רכיב תמלול');
		await expect(panel(page).getByRole('button', { name: 'להוריד (69MB)' })).toBeDisabled();
	});

	test('in English', async ({ page }) => {
		await openApp(page, 'settings/voice', { locale: 'en', level: 'advanced' });
		await expect(panel(page).getByRole('combobox', { name: 'Spoken language' })).toHaveText('English');
		await expect(panel(page)).toContainText('Whisper base, by OpenAI, license MIT');
		await panel(page).getByRole('combobox', { name: 'Spoken language' }).click();
		await expect(page.getByRole('listbox').getByRole('option').nth(1)).toHaveText('Automatic detection');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('listbox')).toBeHidden();
		expect(await axe(page)).toEqual([]);
	});
});

test.describe('a model that can learn to see and hear', () => {
	const plain = (id: string, name: string, part?: { size_bytes: number; vision: boolean; audio: boolean }) => ({ id, display_name: name, path: `C:/Models/${id}/${id}.gguf`, size_bytes: 3e9, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'gemma4' }, ...(part && { part }) });
	const both = { size_bytes: 557 * 1024 * 1024, vision: true, audio: true };
	const GEMMA = plain('gemma-4-e2b', 'Gemma 4 E2B', both);
	const rowOf = (page: Page, id: string) => page.locator(`[data-model="${id}"]`);

	test('gets a button in the library and on its page, and the download has a name', async ({ page }) => {
		await openApp(page, 'models', { live: { library: { models: [GEMMA], revision: 5, catalog_revision: 5 } } });
		const row = rowOf(page, 'gemma-4-e2b');
		await expect(row.getByRole('button', { name: 'הוספת ראייה ושמיעה (557MB)' })).toBeVisible();
		await expect(row.locator('.add svg')).toHaveCount(2);
		expect(await axe(page)).toEqual([]);
		await go(page, 'models/gemma-4-e2b');
		await moreSettings(page);
		await expect(page.locator('.folded')).toContainText('לשלוח למודל תמונות והודעות קוליות');
		await expect(page.locator('.folded').getByRole('button', { name: 'הוספת ראייה ושמיעה (557MB)' })).toBeVisible();
		await page.locator('[data-abilities]').getByRole('button', { name: 'הוספת ראייה ושמיעה (557MB)' }).click();
		await expect(toast(page)).toContainText('ההורדה של הראייה והשמיעה ל-Gemma 4 E2B התחילה');
		await toast(page).getByRole('button', { name: 'להורדות' }).click();
		await expect(page.locator('.dl-row')).toContainText('ראייה ושמיעה ל-Gemma 4 E2B');
		// The part is here: the model sees and hears.
		const { part: _, ...known } = GEMMA;
		await pushLive(page, { library: { models: [{ ...known, mmproj: 'C:/Models/gemma/mmproj.gguf', projector: { vision: true, audio: true } }], revision: 6, catalog_revision: 6 } });
		await go(page, 'models');
		await expect(row.locator('.cap')).toHaveText(['ראייה', 'שמיעה']);
		await expect(row.getByRole('button', { name: /הוספת/ })).toHaveCount(0);
		await go(page, 'models/gemma-4-e2b');
		await expect(page.locator('[data-can="vision"], [data-can="audio"]')).toHaveCount(2);
		await moreSettings(page);
		await expect(page.locator('.folded')).toContainText('לטעון את רכיב הראייה והשמיעה');
	});

	// Note 11 of wave UI-12: a part that adds only sight, or only hearing, and a search that starts by itself.
	test('the list asks for the missing parts once, and each button tells what the part adds', async ({ page }) => {
		const asked: string[] = [];
		page.on('request', (request) => request.url().endsWith('/api/library/parts') && asked.push(request.method()));
		const models = [plain('qwen3-vl', 'Qwen3 VL'), plain('voxtral', 'Voxtral'), plain('falcon', 'Falcon')];
		await openApp(page, 'models', { live: { library: { models, revision: 5, catalog_revision: 5 } } });
		await expect(page.locator('[data-model]')).toHaveCount(3);
		await expect(page.locator('.add')).toHaveCount(0);
		expect(asked).toEqual(['POST']);
		// The answers come with the library, and do not start the search again.
		const found = [{ ...models[0]!, part: { size_bytes: 454 * 1024 * 1024, vision: true, audio: false } }, { ...models[1]!, part: { size_bytes: 800 * 1024 * 1024, vision: false, audio: true } }, models[2]!];
		await pushLive(page, { library: { models: found, revision: 5, catalog_revision: 6 } });
		await expect(rowOf(page, 'qwen3-vl').getByRole('button', { name: 'הוספת ראייה (454MB)' })).toBeVisible();
		await expect(rowOf(page, 'voxtral').getByRole('button', { name: 'הוספת שמיעה (800MB)' })).toBeVisible();
		await expect(rowOf(page, 'falcon').locator('.add')).toHaveCount(0);
		await rowOf(page, 'qwen3-vl').getByRole('button', { name: /הוספת ראייה/ }).click();
		await expect(toast(page)).toContainText('ההורדה של הראייה ל-Qwen3 VL התחילה');
		await expect(rowOf(page, 'qwen3-vl').getByRole('button', { name: 'הראייה יורדת עכשיו' })).toBeVisible();
		expect(asked).toEqual(['POST']);
	});
});
