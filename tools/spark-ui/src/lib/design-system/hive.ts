// Geometry of the expert hive: hexagon cells in rings around a center cell, as in the logo.

export interface HiveCell {
	x: number;
	y: number;
	// Ring number: 0 is the center.
	ring: number;
	points: string;
}

export interface HiveLayout {
	cells: HiveCell[];
	viewBox: string;
}

export function hiveLayout(rings: number, size: number, gap: number): HiveLayout {
	const step = size + gap;
	const s3 = Math.sqrt(3);
	const cells: Omit<HiveCell, 'points'>[] = [];
	for (let q = -rings; q <= rings; q++) {
		for (let r = -rings; r <= rings; r++) {
			if (Math.abs(q + r) > rings) continue;
			cells.push({ x: step * s3 * (q + r / 2), y: step * 1.5 * r, ring: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) });
		}
	}
	// Center first, then each ring clockwise, so "light the first n cells" fills from the center out.
	cells.sort((a, b) => a.ring - b.ring || Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
	const mx = step * s3 * rings + size * 0.87;
	const my = step * 1.5 * rings + size;
	return {
		viewBox: `${-mx} ${-my} ${2 * mx} ${2 * my}`,
		cells: cells.map((c) => {
			const points: string[] = [];
			for (let k = 0; k < 6; k++) {
				const a = (Math.PI / 180) * (60 * k - 90);
				points.push(`${(c.x + size * Math.cos(a)).toFixed(2)},${(c.y + size * Math.sin(a)).toFixed(2)}`);
			}
			return { ...c, points: points.join(' ') };
		})
	};
}

// One cell for each expert of a layer. The outer ring is usually not full, so its cells spread around it.
export function expertCells(count: number): HiveLayout {
	let rings = 1;
	while (3 * rings * (rings + 1) + 1 < count) rings++;
	const { cells } = hiveLayout(rings, 11, 2);
	const inner = 3 * (rings - 1) * rings + 1;
	const outer = cells.slice(inner);
	const rest = count - inner;
	const shown = rest >= 0 ? [...cells.slice(0, inner), ...Array.from({ length: rest }, (_, index) => outer[Math.floor((index * outer.length) / rest)]!)] : cells.slice(0, count);
	// A small layer keeps cells of a normal size.
	return { cells: shown, viewBox: hiveLayout(Math.max(rings, 4), 11, 2).viewBox };
}
