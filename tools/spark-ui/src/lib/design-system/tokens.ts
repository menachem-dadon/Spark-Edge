// Single source for every design value. The CSS variables and the contrast tests both read these objects.
// Values match docs/ui-prototype/index.html, the approved target design.
import { OUT_MS, springCurve, springDefaults, springDuration } from './motion';

export const palettes = {
	light: {
		bg: '#F3F5F8',
		layer: '#F7F8FA',
		surface: '#FFFFFF',
		surface2: '#EEF1F5',
		surface3: '#E4E8EE',
		text: '#252B36',
		text2: '#5F6A7D',
		selection: '#075985',
		onSelection: '#FFFFFF',
		border: '#DDE1E8',
		controlBorder: '#7C8594',
		fill: 'rgba(30, 41, 59, .06)',
		fillHover: 'rgba(30, 41, 59, .045)',
		accent: '#0369A1',
		accentHover: '#075985',
		accentPressed: '#0C4A6E',
		onAccent: '#FFFFFF',
		accentSoft: '#E3F1F9',
		action: '#0284C7',
		actionHover: '#0369A1',
		onAction: '#FFFFFF',
		brand: '#7C3AED',
		brandSoft: '#F2ECFE',
		success: '#1F7A4D',
		successSoft: '#E5F4EB',
		warning: '#8A5A12',
		warningSoft: '#FCF2E1',
		rose: '#9D2463',
		roseSoft: '#FBE9F2',
		danger: '#B53645',
		dangerSoft: '#FFF0F1',
		star: '#D99A06',
		focus: '#0369A1',
		overlay: 'rgba(15, 23, 42, .32)',
		codeBg: '#FAFBFC',
		shadow: '0 16px 48px rgba(32, 41, 67, .16)',
		shadowSm: '0 1px 3px rgba(32, 41, 67, .08)',
		mica: 'rgba(238, 242, 247, .74)',
		tierVram: '#7C3AED',
		tierRam: '#0284C7',
		tierSsd: '#94A3B8',
		hiveOff: '#E7EBF1',
		hiveStroke: '#D5DBE4',
		scroll: '#C9CFD8',
		wall: 'radial-gradient(70% 60% at 100% 0%, #C9E7F7 0%, transparent 62%), radial-gradient(60% 70% at 0% 100%, #E2D8FB 0%, transparent 60%), #EDF1F6'
	},
	dark: {
		bg: '#0F1218',
		layer: '#13171E',
		surface: '#181C24',
		surface2: '#222833',
		surface3: '#2B3240',
		text: '#EDF0F7',
		text2: '#A5AFC0',
		selection: '#A5F3FC',
		onSelection: '#0B1220',
		border: '#2D3442',
		controlBorder: '#8893A6',
		fill: 'rgba(255, 255, 255, .07)',
		fillHover: 'rgba(255, 255, 255, .05)',
		accent: '#67E8F9',
		accentHover: '#A5F3FC',
		accentPressed: '#22D3EE',
		onAccent: '#0B1220',
		accentSoft: '#13303A',
		action: '#38BDF8',
		actionHover: '#7DD3FC',
		onAction: '#0B1220',
		brand: '#A78BFA',
		brandSoft: '#251F3D',
		success: '#86D6A8',
		successSoft: '#17302A',
		warning: '#E5BD79',
		warningSoft: '#352C1A',
		rose: '#F2A7CB',
		roseSoft: '#381F2E',
		danger: '#FFB0B8',
		dangerSoft: '#3A2329',
		star: '#F5C542',
		focus: '#67E8F9',
		overlay: 'rgba(0, 0, 0, .55)',
		codeBg: '#141821',
		shadow: '0 16px 48px rgba(0, 0, 0, .5)',
		shadowSm: '0 1px 3px rgba(0, 0, 0, .4)',
		mica: 'rgba(14, 17, 24, .72)',
		tierVram: '#8B5CF6',
		tierRam: '#0EA5E9',
		tierSsd: '#64748B',
		hiveOff: '#222A36',
		hiveStroke: '#313A49',
		scroll: '#485264',
		wall: 'radial-gradient(70% 60% at 100% 0%, #0D3446 0%, transparent 62%), radial-gradient(60% 70% at 0% 100%, #2A1A4E 0%, transparent 60%), #0B0E14'
	}
} as const;

export const foundations = {
	// Heebo for Hebrew and Latin (wave UI-8.2, base.css loads it). Other scripts and symbols fall back to the Windows fonts.
	font: 'Heebo, "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif',
	fontDisplay: 'Heebo, "Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif',
	fontMono: '"Cascadia Mono", "Cascadia Code", Consolas, "Courier New", monospace',
	fsCaption: '12.5px',
	fsControl: '14px',
	fsBody: '15.5px',
	fsHeading: '20px',
	fsTitle: '28px',
	rControl: '10px',
	rCard: '16px',
	rComposer: '24px',
	rPane: '12px',
	mFast: '120ms',
	mMenu: '160ms',
	mDialog: '200ms',
	mPanel: '260ms',
	mSidebar: '320ms',
	ease: 'cubic-bezier(.2, .8, .2, 1)',
	// The three springs of motion.ts as CSS curves, each with its own time: "transition: scale var(--m-snappy) var(--spring-snappy)".
	// A browser that does not know linear() drops the whole transition, and the change is there at once.
	mSnappy: springDuration(springDefaults.snappy),
	mSmooth: springDuration(springDefaults.smooth),
	mLively: springDuration(springDefaults.lively),
	// What closes takes the way of the quick spring in less time: nobody waits for a thing that is over.
	mOut: `${OUT_MS}ms`,
	springSnappy: springCurve(springDefaults.snappy),
	springSmooth: springCurve(springDefaults.smooth),
	springLively: springCurve(springDefaults.lively),
	sparkA: '#38BDF8',
	sparkB: '#8B5CF6',
	railW: '76px',
	listW: '272px',
	inspW: '312px',
	titleH: '44px',
	stripH: '34px',
	readW: '760px',
	chatScale: '1',
	// Windows draws its own close button in this red, in both themes.
	captionClose: '#C42B1C',
	onCaptionClose: '#FFFFFF'
} as const;

export type Theme = keyof typeof palettes;
export type ColorRole = keyof typeof palettes.light;
export const themes = Object.keys(palettes) as Theme[];

export function cssName(key: string): string {
	return '--' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/(\d+)/g, '-$1');
}

function block(values: Record<string, string>): string {
	return Object.entries(values)
		.map(([key, value]) => `  ${cssName(key)}: ${value};`)
		.join('\n');
}

export function tokensToCss(): string {
	const parts = [`:root {\n${block(foundations)}\n}`];
	for (const theme of themes) parts.push(`[data-theme="${theme}"] {\n  color-scheme: ${theme};\n${block(palettes[theme])}\n}`);
	return parts.join('\n') + '\n';
}

// Text and icon pairs that the components draw. Text needs 4.5:1 (WCAG 1.4.3), control edges and icons need 3:1 (WCAG 1.4.11).
export const textPairs: ReadonlyArray<readonly [ColorRole, ColorRole]> = [
	['onSelection', 'selection'],
	['text', 'bg'],
	['text', 'layer'],
	['text', 'surface'],
	['text', 'surface2'],
	['text', 'surface3'],
	['text', 'accentSoft'],
	['text', 'fill'],
	['text2', 'bg'],
	['text2', 'layer'],
	['text2', 'surface'],
	['text2', 'surface2'],
	['accent', 'surface'],
	['accent', 'layer'],
	['accent', 'accentSoft'],
	['onAccent', 'accent'],
	['onAccent', 'accentHover'],
	['onAccent', 'accentPressed'],
	['brand', 'surface'],
	['brand', 'brandSoft'],
	['success', 'surface'],
	['success', 'successSoft'],
	['warning', 'surface'],
	['warning', 'warningSoft'],
	['rose', 'roseSoft'],
	['danger', 'surface'],
	['danger', 'dangerSoft']
];

export const uiPairs: ReadonlyArray<readonly [ColorRole, ColorRole]> = [
	['controlBorder', 'surface'],
	['controlBorder', 'surface2'],
	['controlBorder', 'layer'],
	['focus', 'surface'],
	['focus', 'layer'],
	['focus', 'bg'],
	['onAction', 'action'],
	['onAction', 'actionHover'],
	['accent', 'surface2'],
	['text2', 'surface3']
];
