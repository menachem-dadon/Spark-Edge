import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { createRawSnippet, flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import BrandMark from '$lib/design-system/components/BrandMark.svelte';
import Button from '$lib/design-system/components/Button.svelte';
import Hive from '$lib/design-system/components/Hive.svelte';
import IconButton from '$lib/design-system/components/IconButton.svelte';
import LevelBadge from '$lib/design-system/components/LevelBadge.svelte';
import LevelGate from '$lib/design-system/components/LevelGate.svelte';
import Range from '$lib/design-system/components/Range.svelte';
import Segmented from '$lib/design-system/components/Segmented.svelte';
import Select from '$lib/design-system/components/Select.svelte';
import SettingRow from '$lib/design-system/components/SettingRow.svelte';
import Switch from '$lib/design-system/components/Switch.svelte';
import { hiveLayout } from '$lib/design-system/hive';
import type { SettingRowIds } from '$lib/design-system/types';
import type { Level } from '$lib/state/preferences.svelte';
import type { UiScope } from '$lib/state/ui-scope';
import ScopeHarness from './ScopeHarness.svelte';

const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));
const scope = (level: Level = 'basic', locale: 'he' | 'en' = 'he'): UiScope => ({ locale, dir: locale === 'he' ? 'rtl' : 'ltr', theme: 'light', level, portal: undefined });

describe('Button', () => {
	it('renders the variant and runs the click', async () => {
		const onclick = vi.fn();
		render(Button, { variant: 'primary', icon: 'play', onclick, children: text('Save') });
		const button = screen.getByRole('button', { name: 'Save' });
		expect(button).toHaveClass('btn', 'btn-primary');
		expect(button).toHaveAttribute('type', 'button');
		await userEvent.click(button);
		expect(onclick).toHaveBeenCalledOnce();
	});

	it('does not run the click when disabled', async () => {
		const onclick = vi.fn();
		render(Button, { disabled: true, onclick, children: text('Next') });
		await userEvent.click(screen.getByRole('button', { name: 'Next' }), { pointerEventsCheck: 0 });
		expect(onclick).not.toHaveBeenCalled();
	});
});

describe('IconButton', () => {
	it('is named by its label and reports the pressed state', () => {
		render(IconButton, { icon: 'sidebar', label: 'Conversation settings', pressed: true });
		expect(screen.getByRole('button', { name: 'Conversation settings' })).toHaveAttribute('aria-pressed', 'true');
	});
});

describe('Switch', () => {
	it('is a switch that toggles with a click and with Space', async () => {
		const user = userEvent.setup();
		render(Switch, { 'aria-label': 'Mica' });
		const control = screen.getByRole('switch', { name: 'Mica' });
		expect(control).not.toBeChecked();
		await user.click(control);
		expect(control).toBeChecked();
		control.focus();
		await user.keyboard(' ');
		expect(control).not.toBeChecked();
	});
});

describe('Segmented', () => {
	it('marks the chosen option and reports a change', async () => {
		const onchange = vi.fn();
		render(Segmented, {
			label: 'Width',
			value: 'normal',
			onchange,
			options: [
				{ value: 'narrow', label: 'Narrow' },
				{ value: 'normal', label: 'Normal' },
				{ value: 'wide', label: 'Wide' }
			]
		});
		expect(screen.getByRole('group', { name: 'Width' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
		await userEvent.click(screen.getByRole('button', { name: 'Wide' }));
		expect(onchange).toHaveBeenCalledWith('wide');
		expect(screen.getByRole('button', { name: 'Wide' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'false');
	});
});

describe('Select', () => {
	it('lists the options and reports the new value', async () => {
		const onchange = vi.fn();
		render(Select, { 'aria-label': 'Model', value: 'a', onchange, options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }] });
		await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Model' }), 'b');
		expect(onchange).toHaveBeenCalledWith('b');
	});
});

describe('Range', () => {
	it('shows the value with its unit, and a word at the top of the scale', () => {
		const { rerender } = render(Range, { label: 'Text size', value: 15, min: 12, max: 20, unit: 'px' });
		const slider = screen.getByRole('slider', { name: 'Text size' });
		expect(slider).toHaveAttribute('aria-valuetext', '15px');
		rerender({ label: 'Paste length', value: 100, min: 0, max: 100, unlimitedAt: 100, unlimitedLabel: 'Unlimited' });
		expect(screen.getByRole('slider', { name: 'Paste length' })).toHaveAttribute('aria-valuetext', 'Unlimited');
	});
});

describe('SettingRow', () => {
	it('names its control by the row title and description', () => {
		const control = createRawSnippet<[SettingRowIds]>((ids) => ({
			render: () => `<input type="checkbox" role="switch" aria-labelledby="${ids().titleId}" aria-describedby="${ids().descId}">`
		}));
		render(ScopeHarness, { props: { scope: scope(), component: SettingRow, props: { icon: 'sparkle', title: 'Reduce motion', description: 'Turns off animations.', control } } });
		const input = screen.getByRole('switch', { name: 'Reduce motion' });
		expect(input).toHaveAccessibleDescription('Turns off animations.');
	});

	it('is not rendered below its level', () => {
		const control = createRawSnippet(() => ({ render: () => '<span>ctl</span>' }));
		render(ScopeHarness, { props: { scope: scope('basic'), component: SettingRow, props: { icon: 'code', title: 'Custom CSS', min: 'developer', control } } });
		expect(screen.queryByText('Custom CSS')).toBeNull();
	});
});

describe('levels', () => {
	it.each([
		['basic', false, false],
		['advanced', true, false],
		['developer', true, true]
	] as const)('at %s shows advanced=%s and developer=%s content', (level, advanced, developer) => {
		render(ScopeHarness, { props: { scope: scope(level), component: LevelGate, props: { min: 'advanced', children: text('ADV') } } });
		render(ScopeHarness, { props: { scope: scope(level), component: LevelGate, props: { min: 'developer', children: text('DEV') } } });
		expect(screen.queryByText('ADV') !== null).toBe(advanced);
		expect(screen.queryByText('DEV') !== null).toBe(developer);
	});

	it('tags content with the level name in the current language', () => {
		render(ScopeHarness, { props: { scope: scope('developer', 'he'), component: LevelBadge, props: { level: 'advanced' } } });
		render(ScopeHarness, { props: { scope: scope('developer', 'en'), component: LevelBadge, props: { level: 'developer' } } });
		expect(screen.getByText('מתקדם')).toHaveClass('badge-lvl');
		expect(screen.getByText('Developer')).toHaveClass('badge-lvl');
	});
});

describe('Hive', () => {
	it('draws the center cell and 6 more for each ring', () => {
		expect(hiveLayout(1, 3, 1).cells).toHaveLength(7);
		expect(hiveLayout(2, 3, 1).cells).toHaveLength(19);
		expect(hiveLayout(6, 3, 1).cells).toHaveLength(127);
		expect(hiveLayout(2, 3, 1).cells[0]?.ring).toBe(0);
	});

	it('lights the fixed pattern and lights a share from the center out', () => {
		const { container, rerender } = render(Hive, { rings: 1, width: 18, height: 18, lit: 'all' });
		flushSync();
		expect(container.querySelectorAll('.cell.on')).toHaveLength(5);
		rerender({ rings: 2, width: 60, height: 60, lit: 7 / 19 });
		flushSync();
		const cells = [...container.querySelectorAll('.cell')];
		expect(cells.filter((cell) => cell.classList.contains('on'))).toHaveLength(7);
		expect(cells.slice(0, 7).every((cell) => cell.classList.contains('on'))).toBe(true);
	});
});

describe('BrandMark', () => {
	it('draws one still mark of the given size, hidden from screen readers', () => {
		const { container } = render(BrandMark, { size: 24 });
		const marks = container.querySelectorAll<HTMLElement>('.brand-mark');
		expect(marks).toHaveLength(1);
		expect(marks[0]?.style.width).toBe('24px');
		expect(marks[0]?.style.height).toBe('24px');
		expect(marks[0]).toHaveAttribute('aria-hidden', 'true');
		expect(marks[0]).toHaveClass('none');
	});

	it('takes the floating mark for ambient motion', () => {
		const { container } = render(BrandMark, { size: 24, motion: 'ambient' });
		expect(container.querySelector('.brand-mark')).toHaveClass('ambient');
	});

	it('keeps the quiet mono mark still, also with motion', () => {
		const { container } = render(BrandMark, { size: 24, tone: 'mono', motion: 'ambient' });
		const mark = container.querySelector('.brand-mark');
		expect(mark).toHaveClass('mono');
		expect(mark).not.toHaveClass('ambient');
	});
});
