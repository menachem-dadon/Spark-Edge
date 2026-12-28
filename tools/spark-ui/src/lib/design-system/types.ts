import type { IconName } from './icons';

export interface SegmentedOption<V extends string> {
	value: V;
	label: string;
	icon?: IconName;
	// Shows only the icon. The label is its name for a screen reader.
	bare?: boolean;
	count?: number;
}

export interface SelectOption<V extends string> {
	value: V;
	label: string;
	// One short line under the label, in the open list only.
	hint?: string;
}

// Ids a setting control uses to name itself: aria-labelledby={titleId} aria-describedby={descId}, or id={controlId}.
export interface SettingRowIds {
	controlId: string;
	titleId: string;
	descId: string | undefined;
}
