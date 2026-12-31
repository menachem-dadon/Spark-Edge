// Each level hides the same settings as in the approved prototype: the visible setting rows of a screen are counted
// at the basic, advanced and developer levels, in the prototype and in the app, with the same kind of model.
import { expect, test, type Page } from '@playwright/test';
import { openPrototype } from './compare';
import { moreSettings, openApp, type Level } from './helpers';

const GB = 1024 ** 3;

// A MoE model with vision, tools, reasoning and MTP, loaded, as the prototype's model page shows.
const live = {
	library: {
		models: [
			{ id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * GB, favorite: true, available: true, missing: false, draft_only: false, mmproj: 'C:/Models/mmproj-F16.gguf', metadata: { architecture: 'qwen3moe', expert_count: 128, expert_used_count: 8, resident_bytes: 1.6 * GB, expert_bytes: 17 * GB, params: 30e9, active_params: 3e9, supports_tools: true, supports_reasoning: true, supports_mtp: true } }
		],
		revision: 2,
		catalog_revision: 1
	},
	models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false }
};

// The titles of the visible setting rows under a part of the page.
function visibleRows(page: Page, scope: string): Promise<string[]> {
	return page.evaluate(
		(selector) =>
			[...document.querySelectorAll(`${selector} .srow`)]
				.filter((el) => el.getClientRects().length > 0)
				.map((el) => {
					const title = el.querySelector('.srow-title')?.cloneNode(true) as Element | undefined;
					// What stands beside the name: the "?", the arrow back, "saved" and "not saved".
					title?.querySelectorAll('button, .saved').forEach((part) => part.remove());
					return (title?.textContent ?? '').replace(/\s+/g, ' ').trim();
				}),
		scope
	);
}

async function prototypeAt(page: Page, level: Level, open: (prototype: Page) => Promise<void>): Promise<Page> {
	const prototype = await openPrototype(page.context(), 'light');
	await prototype.evaluate((value) => (document.documentElement.dataset.level = value), level);
	await open(prototype);
	return prototype;
}

for (const level of ['basic', 'advanced', 'developer'] as Level[]) {
	test(`the model page shows the same settings as the prototype at the ${level} level`, async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { level, live });
		await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toBeVisible();
		await moreSettings(page);
		const ours = await visibleRows(page, '.page-scroll');
		const prototype = await prototypeAt(page, level, async (proto) => {
			await proto.locator('.nav-item[data-go="models"]').click();
			await proto.locator('#screen-models .row-link[data-go="model"]').first().click();
			await proto.locator('#modelFold').click();
		});
		const theirs = await visibleRows(prototype, '#screen-model .page-scroll');
		expect(ours.length).toBeGreaterThan(3);
		expect(ours).toEqual(theirs);
	});

	test(`models and storage shows the same settings as the prototype at the ${level} level`, async ({ page }) => {
		await openApp(page, 'settings/storage', { level, live });
		// The prototype lists two model folders.
		await page.request.post('/api/model-folders', { data: { path: 'C:/Users/me/.lmstudio/models' } });
		await page.reload();
		await expect(page.locator('.srow').filter({ hasText: '.lmstudio' })).toHaveCount(1);
		const ours = await visibleRows(page, '.spanel');
		const prototype = await prototypeAt(page, level, async (proto) => {
			await proto.locator('.nav-item[data-go="settings"]').click();
			await proto.locator('#screen-settings .snav-item[data-spanel="storage"]').click();
		});
		const theirs = await visibleRows(prototype, '#screen-settings [data-panel="storage"]');
		// Folder paths differ by computer; the rest must be the same rows.
		const path = (title: string) => (/^[A-Za-z]:[\\/]/.test(title) ? 'folder' : title);
		expect(ours.length).toBeGreaterThan(3);
		expect(ours.map(path)).toEqual(theirs.map(path));
	});
}
