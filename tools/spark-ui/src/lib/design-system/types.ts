import type { IconName } from './icons';

export interface SegmentedOption<V extends string> {
	value: V;
	label: string;
	icon?: IconName;
	count?: number;
}

export interface SelectOption<V extends string> {
	value: V;
	label: string;
}

// Ids a setting control uses to name itself: aria-labelledby={titleId} aria-describedby={descId}, or id={controlId}.
export interface SettingRowIds {
	controlId: string;
	titleId: string;
	descId: string | undefined;
}
