// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Canonical generator for the locked Spark Edge brand mark (A3 True Ribbon Fold, R=20px, Symmetric Z-Fold).
// Run from repo root: node assets/branding/studio/generate-assets.mjs

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BRANDING_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BRANDING_DIR, '..', '..');

const SVG_DIR = path.join(BRANDING_DIR, 'svg');
const PNG_DIR = path.join(BRANDING_DIR, 'png');
const ICO_DIR = path.join(BRANDING_DIR, 'ico');

const SQUIRCLE_OUTER =
	'M 256 24 C 372 24 424 24 456 56 C 488 88 488 140 488 256 C 488 372 488 424 456 456 C 424 488 372 488 256 488 C 140 488 88 488 56 456 C 24 424 24 372 24 256 C 24 140 24 88 56 56 C 88 24 140 24 256 24 Z';
const SQUIRCLE_RIM =
	'M 256 25.5 C 371 25.5 423 25.5 454.5 57.5 C 486.5 89 486.5 141 486.5 256 C 486.5 371 486.5 423 454.5 454.5 C 423 486.5 371 486.5 256 486.5 C 141 486.5 89 486.5 57.5 454.5 C 25.5 423 25.5 371 25.5 256 C 25.5 141 25.5 89 57.5 57.5 C 89 25.5 141 25.5 256 25.5 Z';
const SQUIRCLE_INNER =
	'M 256 30 C 368 30 420 30 451 61 C 482 92 482 144 482 256 C 482 368 482 420 451 451 C 420 482 368 482 256 482 C 144 482 92 482 61 451 C 30 420 30 368 30 256 C 30 144 30 92 61 61 C 92 30 144 30 256 30 Z';

// Locked A3 geometry: constant 64px perpendicular ribbon width, symmetric +-22.5 deg folds, R_fold = 20px, rCap = 32px.
function buildA3Geometry() {
	const rFold = 20;
	const rad = (22.5 * Math.PI) / 180;
	const cosA = Math.cos(rad);
	const sinA = Math.sin(rad);
	const tanA = Math.tan(rad);
	const W = 64;
	const rCap = W / 2;
	const H = W / cosA;
	const halfH = H / 2;
	const xL = 138;
	const xR = 374;
	const dxMid = xR - xL;
	const yMidL = 256 - (dxMid / 2) * tanA;
	const yMidR = 256 + (dxMid / 2) * tanA;

	const PL1 = [xL, yMidL - halfH];
	const PL2 = [xL, yMidL + halfH];
	const PR1 = [xR, yMidR - halfH];
	const PR2 = [xR, yMidR + halfH];

	const xA = 344;
	const yA = yMidL - (xA - xL) * tanA;
	const A_top = [xA - rCap * sinA, yA - rCap * cosA];
	const A_bot = [xA + rCap * sinA, yA + rCap * cosA];
	const D_bot = [512 - A_top[0], 512 - A_top[1]];
	const D_top = [512 - A_bot[0], 512 - A_bot[1]];

	const trim = rFold / Math.tan(Math.PI / 4 + rad / 2);
	const L1_in = [PL1[0] + trim * cosA, PL1[1] - trim * sinA];
	const L1_out = [PL1[0], PL1[1] + trim];
	const L2_in = [PL2[0], PL2[1] - trim];
	const L2_out = [PL2[0] + trim * cosA, PL2[1] + trim * sinA];

	const R2_in = [512 - L1_in[0], 512 - L1_in[1]];
	const R2_out = [512 - L1_out[0], 512 - L1_out[1]];
	const R1_in = [512 - L2_in[0], 512 - L2_in[1]];
	const R1_out = [512 - L2_out[0], 512 - L2_out[1]];

	// Exact exit intersection Q_L2 where Top Arm lower edge meets the bottom-left fillet circle.
	const b = 2 * (-rFold * cosA - trim * sinA);
	const c = trim * trim;
	const tHit = (-b - Math.sqrt(b * b - 4 * c)) / 2;
	const Q_L2 = [PL2[0] + tHit * cosA, PL2[1] - tHit * sinA];
	const Q_R1 = [512 - Q_L2[0], 512 - Q_L2[1]];

	const f = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;

	const pTop = `M ${f(A_top)} A ${rCap} ${rCap} 0 0 1 ${f(A_bot)} L ${f(Q_L2)} A ${rFold} ${rFold} 0 0 1 ${f(L2_in)} L ${f(L1_out)} A ${rFold} ${rFold} 0 0 1 ${f(L1_in)} Z`;
	const pBot = `M ${f(D_bot)} A ${rCap} ${rCap} 0 0 1 ${f(D_top)} L ${f(Q_R1)} A ${rFold} ${rFold} 0 0 1 ${f(R1_in)} L ${f(R2_out)} A ${rFold} ${rFold} 0 0 1 ${f(R2_in)} Z`;

	const L1_tuck = [PL1[0] + trim * cosA + 4, PL1[1] + 4];
	const R2_tuck = [512 - L1_tuck[0], 512 - L1_tuck[1]];
	const pMid = `M ${f(L1_tuck)} L ${f(R1_out)} A ${rFold} ${rFold} 0 0 1 ${f(R1_in)} L ${f(R2_tuck)} L ${f(L2_out)} A ${rFold} ${rFold} 0 0 1 ${f(L2_in)} Z`;

	const rimTop = `M ${f(L1_out)} A ${rFold} ${rFold} 0 0 1 ${f(L1_in)} L ${f(A_top)} A ${rCap} ${rCap} 0 0 1 ${f(A_bot)}`;
	const rimBot = `M ${f(Q_R1)} L ${f(D_top)} A ${rCap} ${rCap} 0 0 0 ${f(D_bot)}`;

	return { pTop, pMid, pBot, rimTop, rimBot };
}

const A3 = buildA3Geometry();

function buildStyleBlock(motion, pfx) {
	if (motion === 'static') return '';

	if (motion === 'boot') {
		return `  <style>
    .${pfx}-flow-t, .${pfx}-flow-m, .${pfx}-flow-b { opacity: 0; }
    .${pfx}-ut { transform: translate(248px, -102.7px); animation: ${pfx}-unfold-t 0.40s cubic-bezier(0.32, 0, 0.22, 1) 0.06s forwards; }
    .${pfx}-um { transform: translate(-248px, -102.7px); animation: ${pfx}-unfold-m 0.40s cubic-bezier(0.28, 0, 0.24, 1) 0.42s forwards; }
    .${pfx}-ub { transform: translate(248px, -102.7px); animation: ${pfx}-unfold-b 0.44s cubic-bezier(0.22, 0.06, 0.16, 1) 0.78s forwards; }
    .${pfx}-bot-sh { opacity: 0; animation: ${pfx}-crease 0.24s ease-out 0.79s forwards; }
    .${pfx}-flow-t { animation: ${pfx}-ft 1.35s cubic-bezier(0.4, 0, 0.2, 1) 1.24s 1 forwards; }
    .${pfx}-flow-m { animation: ${pfx}-fm 1.35s cubic-bezier(0.4, 0, 0.2, 1) 1.24s 1 forwards; }
    .${pfx}-flow-b { animation: ${pfx}-fb 1.35s cubic-bezier(0.4, 0, 0.2, 1) 1.24s 1 forwards; }
    @keyframes ${pfx}-unfold-t { from { transform: translate(248px, -102.7px); } to { transform: translate(0, 0); } }
    @keyframes ${pfx}-unfold-m { from { transform: translate(-248px, -102.7px); } to { transform: translate(0, 0); } }
    @keyframes ${pfx}-unfold-b { from { transform: translate(248px, -102.7px); } to { transform: translate(0, 0); } }
    @keyframes ${pfx}-crease { from { opacity: 0; } to { opacity: 1; } }
    @keyframes ${pfx}-ft {
      0% { opacity: 0; transform: translate(155px, -64px); }
      12% { opacity: 0.78; }
      38% { opacity: 0.58; transform: translate(-115px, 48px); }
      46%, 100% { opacity: 0; transform: translate(-160px, 66px); }
    }
    @keyframes ${pfx}-fm {
      0%, 28% { opacity: 0; transform: translate(-165px, -68px); }
      42% { opacity: 0.88; }
      68% { opacity: 0.78; transform: translate(140px, 58px); }
      76%, 100% { opacity: 0; transform: translate(185px, 76px); }
    }
    @keyframes ${pfx}-fb {
      0%, 56% { opacity: 0; transform: translate(155px, -64px); }
      70% { opacity: 0.80; }
      94% { opacity: 0.38; transform: translate(-130px, 54px); }
      100% { opacity: 0; transform: translate(-175px, 72px); }
    }
    @media (prefers-reduced-motion: reduce) {
      .${pfx}-ut, .${pfx}-um, .${pfx}-ub { animation: none !important; transform: translate(0, 0) !important; }
      .${pfx}-bot-sh { animation: none !important; opacity: 1 !important; }
      .${pfx}-flow-t, .${pfx}-flow-m, .${pfx}-flow-b { animation: none !important; opacity: 0 !important; }
    }
  </style>`;
	}

	if (motion === 'inference') {
		return `  <style>
    .${pfx}-flow-t { opacity: 0; animation: ${pfx}-ft 2.0s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
    .${pfx}-flow-m { opacity: 0; animation: ${pfx}-fm 2.0s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
    .${pfx}-flow-b { opacity: 0; animation: ${pfx}-fb 2.0s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
    .${pfx}-top { animation: ${pfx}-bt 2.0s ease-in-out infinite; }
    .${pfx}-bot { animation: ${pfx}-bb 2.0s ease-in-out infinite; }
    @keyframes ${pfx}-ft {
      0% { opacity: 0; transform: translate(155px, -64px); }
      12% { opacity: 0.78; }
      38% { opacity: 0.58; transform: translate(-115px, 48px); }
      46%, 100% { opacity: 0; transform: translate(-160px, 66px); }
    }
    @keyframes ${pfx}-fm {
      0%, 28% { opacity: 0; transform: translate(-165px, -68px); }
      42% { opacity: 0.88; }
      68% { opacity: 0.78; transform: translate(140px, 58px); }
      76%, 100% { opacity: 0; transform: translate(185px, 76px); }
    }
    @keyframes ${pfx}-fb {
      0%, 56% { opacity: 0; transform: translate(155px, -64px); }
      70% { opacity: 0.80; }
      94% { opacity: 0.38; transform: translate(-130px, 54px); }
      100% { opacity: 0; transform: translate(-175px, 72px); }
    }
    @keyframes ${pfx}-bt { 0%, 100% { transform: translate(0, 0); } 30% { transform: translate(2.2px, -1px); } 65% { transform: translate(0, 0); } }
    @keyframes ${pfx}-bb { 0%, 100% { transform: translate(0, 0); } 72% { transform: translate(-2.2px, 1px); } }
    @media (prefers-reduced-motion: reduce) {
      .${pfx}-flow-t, .${pfx}-flow-m, .${pfx}-flow-b, .${pfx}-top, .${pfx}-bot { animation: none !important; }
      .${pfx}-flow-t, .${pfx}-flow-m, .${pfx}-flow-b { opacity: 0 !important; }
    }
  </style>`;
	}

	if (motion === 'ambient') {
		return `  <style>
    .${pfx}-all, .${pfx}-top, .${pfx}-bot { transition: transform 380ms cubic-bezier(0.22, 1, 0.36, 1); }
    .${pfx}-all { transform-origin: 256px 256px; animation: ${pfx}-lev 3.4s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite; }
    .${pfx}-top { animation: ${pfx}-wt 3.4s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite; }
    .${pfx}-bot { animation: ${pfx}-wb 3.4s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite; }
    .${pfx}-aura { transform-origin: 256px 256px; animation: ${pfx}-au 3.4s ease-in-out infinite; }
    .${pfx}-facet { animation: ${pfx}-fc 3.4s ease-in-out infinite; }
    svg:hover .${pfx}-all { animation-play-state: paused; transform: translateY(-7px) scale(1.045); }
    svg:hover .${pfx}-top { animation-play-state: paused; transform: translate(5px, -3px); }
    svg:hover .${pfx}-bot { animation-play-state: paused; transform: translate(-5px, 3px); }
    @keyframes ${pfx}-lev { 0%, 100% { transform: translateY(3px) scale(0.975); } 50% { transform: translateY(-6px) scale(1.032); } }
    @keyframes ${pfx}-wt { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(3.5px, -2px); } }
    @keyframes ${pfx}-wb { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(-3.5px, 2px); } }
    @keyframes ${pfx}-au { 0%, 100% { opacity: 0.65; transform: scale(0.94); } 50% { opacity: 1.25; transform: scale(1.10); } }
    @keyframes ${pfx}-fc { 0%, 100% { opacity: 0.78; } 50% { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) {
      .${pfx}-all, .${pfx}-top, .${pfx}-bot, .${pfx}-aura, .${pfx}-facet { animation: none !important; transition: none !important; }
    }
  </style>`;
	}

	return '';
}

function generateSVG({
	prefix,
	container = 'squircle-dark', // squircle-dark | squircle-light | circle-dark | maskable-dark | none
	palette = 'dark-surface', // dark-surface | light-surface | mono-light | mono-dark | mono-1bit-light | mono-1bit-dark
	motion = 'static', // static | boot | inference | ambient
	scale = 1.0,
	includeElevation = true
}) {
	const u = prefix;
	const isDarkBox = container === 'squircle-dark' || container === 'circle-dark' || container === 'maskable-dark';
	const isLightBox = container === 'squircle-light';
	const isBoxed = isDarkBox || isLightBox;
	const isLightPalette = palette === 'light-surface';
	const isMonoTonal = palette === 'mono-light' || palette === 'mono-dark';
	const isMonoCut = palette === 'mono-1bit-light' || palette === 'mono-1bit-dark';
	const isMono = isMonoTonal || isMonoCut;
	const monoInk = palette.endsWith('dark') ? '#141B29' : '#F1F5FB';

	const cTop0 = isLightPalette ? '#7DD3FC' : '#C4F1FE';
	const cTop1 = isLightPalette ? '#0EA5E9' : '#38BDF8';
	const cTop2 = isLightPalette ? '#0284C7' : '#0EA5E9';
	const cTop3 = isLightPalette ? '#0369A1' : '#0284C7';

	const cBot0 = isLightPalette ? '#B79FF8' : '#DDD6FE';
	const cBot1 = isLightPalette ? '#8B5CF6' : '#A78BFA';
	const cBot2 = isLightPalette ? '#7C3AED' : '#8B5CF6';
	const cBot3 = isLightPalette ? '#5B21B6' : '#6D28D9';

	let chDefs = '';
	let chBg = '';
	let chRim = '';

	if (isDarkBox) {
		const clipShape =
			container === 'circle-dark'
				? `<circle cx="256" cy="256" r="244"/>`
				: container === 'maskable-dark'
					? `<rect x="0" y="0" width="512" height="512"/>`
					: `<path d="${SQUIRCLE_OUTER}"/>`;
		const bgShape =
			container === 'circle-dark'
				? `<circle cx="256" cy="256" r="244" fill="url(#${u}-bg)"/>`
				: container === 'maskable-dark'
					? `<rect x="0" y="0" width="512" height="512" fill="url(#${u}-bg)"/>`
					: `<path d="${SQUIRCLE_OUTER}" fill="url(#${u}-bg)"/>`;

		chDefs = `
    <clipPath id="${u}-clip">${clipShape}</clipPath>
    <linearGradient id="${u}-bg" x1="18%" y1="0%" x2="82%" y2="100%">
      <stop offset="0%" stop-color="#151D31"/>
      <stop offset="44%" stop-color="#0B101C"/>
      <stop offset="100%" stop-color="#060810"/>
    </linearGradient>
    <radialGradient id="${u}-ac" cx="62%" cy="22%" r="54%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.20"/>
      <stop offset="56%" stop-color="#0EA5E9" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#0EA5E9" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${u}-av" cx="38%" cy="78%" r="54%">
      <stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.22"/>
      <stop offset="56%" stop-color="#7C3AED" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#7C3AED" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${u}-rm" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28"/>
      <stop offset="22%" stop-color="#CBD5E1" stop-opacity="0.10"/>
      <stop offset="76%" stop-color="#64748B" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.40"/>
    </linearGradient>
    <linearGradient id="${u}-in" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.07"/>
      <stop offset="35%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.25"/>
    </linearGradient>
    <filter id="${u}-elev" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#02050E" flood-opacity="0.62"/>
    </filter>`;

		chBg = `  ${bgShape}
  <g clip-path="url(#${u}-clip)">
    <g class="${u}-aura">
      <rect width="512" height="512" fill="url(#${u}-ac)"/>
      <rect width="512" height="512" fill="url(#${u}-av)"/>
    </g>${container === 'squircle-dark' ? `\n    <path d="${SQUIRCLE_INNER}" fill="none" stroke="url(#${u}-in)" stroke-width="1.5"/>` : ''}
  </g>`;

		chRim =
			container === 'circle-dark'
				? `  <circle cx="256" cy="256" r="242.5" fill="none" stroke="url(#${u}-rm)" stroke-width="2.6"/>`
				: container === 'maskable-dark'
					? ''
					: `  <path d="${SQUIRCLE_RIM}" fill="none" stroke="url(#${u}-rm)" stroke-width="2.6"/>`;
	} else if (isLightBox) {
		chDefs = `
    <clipPath id="${u}-clip"><path d="${SQUIRCLE_OUTER}"/></clipPath>
    <linearGradient id="${u}-bg" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="56%" stop-color="#F3F7FC"/>
      <stop offset="100%" stop-color="#E4ECF7"/>
    </linearGradient>
    <radialGradient id="${u}-ac" cx="64%" cy="20%" r="55%">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${u}-av" cx="36%" cy="80%" r="55%">
      <stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#8B5CF6" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${u}-rm" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.96"/>
      <stop offset="45%" stop-color="#CBD5E1" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#94A3B8" stop-opacity="0.54"/>
    </linearGradient>
    <filter id="${u}-elev" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#1E293B" flood-opacity="0.16"/>
    </filter>`;

		chBg = `  <path d="${SQUIRCLE_OUTER}" fill="url(#${u}-bg)"/>
  <g clip-path="url(#${u}-clip)">
    <g class="${u}-aura">
      <rect width="512" height="512" fill="url(#${u}-ac)"/>
      <rect width="512" height="512" fill="url(#${u}-av)"/>
    </g>
  </g>`;
		chRim = `  <path d="${SQUIRCLE_RIM}" fill="none" stroke="url(#${u}-rm)" stroke-width="2.6"/>`;
	}

	const bootMasks =
		motion === 'boot'
			? `
    <mask id="${u}-mut" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <path class="${u}-ut" d="${A3.pTop}" fill="#FFFFFF"/>
    </mask>
    <mask id="${u}-mum" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <path class="${u}-um" d="${A3.pMid}" fill="#FFFFFF"/>
    </mask>
    <mask id="${u}-mub" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <path class="${u}-ub" d="${A3.pBot}" fill="#FFFFFF"/>
    </mask>`
			: '';

	const flowDefs =
		motion === 'boot' || motion === 'inference'
			? `
    <radialGradient id="${u}-wc" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.86"/>
      <stop offset="48%" stop-color="#BAE6FD" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${u}-wv" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.84"/>
      <stop offset="48%" stop-color="#E9D5FF" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </radialGradient>`
			: '';

	let markDefs = '';
	if (isMonoCut) {
		markDefs = `${bootMasks}
    <mask id="${u}-cut">
      <rect width="512" height="512" fill="#FFFFFF"/>
      <path d="${A3.pTop}" fill="#000000" stroke="#000000" stroke-width="14" stroke-linejoin="round"/>
      <path d="${A3.pBot}" fill="#000000" stroke="#000000" stroke-width="14" stroke-linejoin="round"/>
    </mask>`;
	} else if (isMonoTonal) {
		markDefs = `${bootMasks}`;
	} else {
		markDefs = `${bootMasks}
    <clipPath id="${u}-tc"><path d="${A3.pTop}"/></clipPath>
    <clipPath id="${u}-mc"><path d="${A3.pMid}"/></clipPath>
    <clipPath id="${u}-bc"><path d="${A3.pBot}"/></clipPath>
    <linearGradient id="${u}-gt" x1="94%" y1="6%" x2="6%" y2="94%">
      <stop offset="0%" stop-color="${cTop0}"/>
      <stop offset="30%" stop-color="${cTop1}"/>
      <stop offset="76%" stop-color="${cTop2}"/>
      <stop offset="100%" stop-color="${cTop3}"/>
    </linearGradient>
    <linearGradient id="${u}-gm" x1="4%" y1="22%" x2="96%" y2="78%">
      <stop offset="0%" stop-color="#0284C7"/>
      <stop offset="34%" stop-color="#2563EB"/>
      <stop offset="68%" stop-color="#6D28D9"/>
      <stop offset="100%" stop-color="#5B21B6"/>
    </linearGradient>
    <linearGradient id="${u}-gb" x1="6%" y1="94%" x2="94%" y2="6%">
      <stop offset="0%" stop-color="${cBot0}"/>
      <stop offset="34%" stop-color="${cBot1}"/>
      <stop offset="76%" stop-color="${cBot2}"/>
      <stop offset="100%" stop-color="${cBot3}"/>
    </linearGradient>
    <linearGradient id="${u}-st" x1="45%" y1="0%" x2="55%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="${isLightPalette ? '0.68' : '0.62'}"/>
      <stop offset="22%" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${u}-sb" x1="45%" y1="0%" x2="55%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="${isLightPalette ? '0.48' : '0.44'}"/>
      <stop offset="22%" stop-color="#FFFFFF" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="${u}-ms" cx="50%" cy="50%" r="44%">
      <stop offset="0%" stop-color="#93C5FD" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#818CF8" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#818CF8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${u}-fc" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${isLightPalette ? '#E0F7FF' : '#FFFFFF'}" stop-opacity="0"/>
      <stop offset="45%" stop-color="${isLightPalette ? '#E0F7FF' : '#FFFFFF'}" stop-opacity="${isLightPalette ? '0.44' : '0.52'}"/>
      <stop offset="56%" stop-color="${isLightPalette ? '#BAE6FD' : '#E0F7FF'}" stop-opacity="${isLightPalette ? '0.34' : '0.44'}"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>${flowDefs}
    <filter id="${u}-sh" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="8.5"/></filter>
    <filter id="${u}-sht" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="3.2"/></filter>`;
	}

	const mTop = motion === 'boot' ? ` mask="url(#${u}-mut)"` : '';
	const mMid = motion === 'boot' ? ` mask="url(#${u}-mum)"` : '';
	const mBot = motion === 'boot' ? ` mask="url(#${u}-mub)"` : '';
	const hasFlow = motion === 'boot' || motion === 'inference';

	let markBody = '';
	if (isMonoCut) {
		markBody = `      <g class="${u}-all">
        <g class="${u}-mid"${mMid}><path d="${A3.pMid}" fill="${monoInk}" mask="url(#${u}-cut)"/></g>
        <g class="${u}-top"${mTop}><path d="${A3.pTop}" fill="${monoInk}"/></g>
        <g class="${u}-bot"${mBot}><path d="${A3.pBot}" fill="${monoInk}"/></g>
      </g>`;
	} else if (isMonoTonal) {
		markBody = `      <g class="${u}-all">
        <g class="${u}-mid"${mMid}><path d="${A3.pMid}" fill="${monoInk}" opacity="0.48"/></g>
        <g class="${u}-top"${mTop}><path d="${A3.pTop}" fill="${monoInk}"/></g>
        <g class="${u}-bot"${mBot}><path d="${A3.pBot}" fill="${monoInk}"/></g>
      </g>`;
	} else {
		markBody = `      <g class="${u}-all">
        <g class="${u}-mid"${mMid}>
          <path d="${A3.pMid}" fill="url(#${u}-gm)"/>
          <g clip-path="url(#${u}-mc)">
            <rect width="512" height="512" fill="url(#${u}-ms)"/>
            <rect class="${u}-facet" x="120" y="-120" width="96" height="760" transform="rotate(32 256 256)" fill="url(#${u}-fc)"/>${
							hasFlow ? `\n            <circle class="${u}-flow-m" cx="256" cy="256" r="94" fill="url(#${u}-wc)"/>` : ''
						}
            <path d="${A3.pTop}" fill="#020617" opacity="0.56" transform="translate(8,13)" filter="url(#${u}-sh)"/>
            <path d="${A3.pTop}" fill="#020617" opacity="0.44" transform="translate(2,4)" filter="url(#${u}-sht)"/>
            <g class="${u}-bot-sh">
              <path d="${A3.pBot}" fill="#020617" opacity="0.56" transform="translate(-8,-13)" filter="url(#${u}-sh)"/>
              <path d="${A3.pBot}" fill="#020617" opacity="0.44" transform="translate(-2,-4)" filter="url(#${u}-sht)"/>
            </g>
          </g>
        </g>
        <g class="${u}-top"${mTop}>
          <path d="${A3.pTop}" fill="url(#${u}-gt)"/>
          <g clip-path="url(#${u}-tc)">
            <rect class="${u}-facet" x="120" y="-120" width="96" height="760" transform="rotate(32 256 256)" fill="url(#${u}-fc)"/>${
							hasFlow ? `\n            <circle class="${u}-flow-t" cx="256" cy="166" r="88" fill="url(#${u}-wc)"/>` : ''
						}
          </g>
          <path d="${A3.rimTop}" fill="none" stroke="url(#${u}-st)" stroke-width="2.6" stroke-linecap="round" clip-path="url(#${u}-tc)"/>
        </g>
        <g class="${u}-bot"${mBot}>
          <path d="${A3.pBot}" fill="url(#${u}-gb)"/>${
						hasFlow
							? `\n          <g clip-path="url(#${u}-bc)">\n            <circle class="${u}-flow-b" cx="256" cy="346" r="88" fill="url(#${u}-wv)"/>\n          </g>`
							: ''
					}
          <path d="${A3.rimBot}" fill="none" stroke="url(#${u}-sb)" stroke-width="2.4" stroke-linecap="round" clip-path="url(#${u}-bc)"/>
        </g>
      </g>`;
	}

	const scaleAttr = scale !== 1.0 ? ` transform="translate(256 256) scale(${scale}) translate(-256 -256)"` : '';
	const elevAttr = isBoxed && includeElevation ? ` filter="url(#${u}-elev)"` : '';
	const styleBlock = buildStyleBlock(motion, u);
	const defsContent = `${chDefs}${markDefs}`.trim();

	const lines = [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">`,
		...(styleBlock ? [styleBlock] : []),
		...(defsContent ? [`  <defs>\n    ${defsContent}\n  </defs>`] : []),
		...(chBg ? [chBg] : []),
		`  <g${isBoxed ? ` clip-path="url(#${u}-clip)"` : ''}>`,
		`    <g${scaleAttr}${elevAttr}>`,
		markBody,
		`    </g>`,
		`  </g>`,
		...(chRim ? [chRim] : []),
		`</svg>\n`
	];

	return lines.join('\n');
}

// Standard Vista+/Windows 10/11 PNG-compressed multi-resolution ICO binary encoder.
function encodeIco(pngEntries) {
	const count = pngEntries.length;
	const headerSize = 6 + count * 16;
	let offset = headerSize;
	const header = Buffer.alloc(headerSize);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(count, 4);

	for (let i = 0; i < count; i++) {
		const { size, data } = pngEntries[i];
		const base = 6 + i * 16;
		header.writeUInt8(size >= 256 ? 0 : size, base);
		header.writeUInt8(size >= 256 ? 0 : size, base + 1);
		header.writeUInt8(0, base + 2);
		header.writeUInt8(0, base + 3);
		header.writeUInt16LE(1, base + 4);
		header.writeUInt16LE(32, base + 6);
		header.writeUInt32LE(data.length, base + 8);
		header.writeUInt32LE(offset, base + 12);
		offset += data.length;
	}

	return Buffer.concat([header, ...pngEntries.map((e) => e.data)]);
}

async function main() {
	fs.mkdirSync(SVG_DIR, { recursive: true });
	fs.mkdirSync(PNG_DIR, { recursive: true });
	fs.mkdirSync(ICO_DIR, { recursive: true });

	// 1. Generate complete SVG vector suite
	const svgSpecs = [
		// Primary app icons (static)
		{ file: 'spark-edge-app-dark.svg', opts: { prefix: 'se-ad', container: 'squircle-dark', palette: 'dark-surface', motion: 'static' } },
		{ file: 'spark-edge-app-light.svg', opts: { prefix: 'se-al', container: 'squircle-light', palette: 'light-surface', motion: 'static' } },
		{ file: 'spark-edge-circle-dark.svg', opts: { prefix: 'se-cd', container: 'circle-dark', palette: 'dark-surface', motion: 'static' } },
		{ file: 'spark-edge-favicon.svg', opts: { prefix: 'se-fv', container: 'squircle-dark', palette: 'dark-surface', motion: 'static' } },
		// Maskable & Android adaptive vector layers
		{ file: 'spark-edge-maskable.svg', opts: { prefix: 'se-mk', container: 'maskable-dark', palette: 'dark-surface', motion: 'static', scale: 0.84 } },
		{ file: 'spark-edge-android-foreground.svg', opts: { prefix: 'se-af', container: 'none', palette: 'dark-surface', motion: 'static', scale: 0.80, includeElevation: false } },
		{ file: 'spark-edge-android-monochrome.svg', opts: { prefix: 'se-amc', container: 'none', palette: 'mono-1bit-light', motion: 'static', scale: 0.80, includeElevation: false } },
		// Transparent glyph marks (no squircle frame)
		{ file: 'spark-edge-glyph.svg', opts: { prefix: 'se-gl', container: 'none', palette: 'dark-surface', motion: 'static', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-glyph-light-surface.svg', opts: { prefix: 'se-gll', container: 'none', palette: 'light-surface', motion: 'static', scale: 1.24, includeElevation: false } },
		// Monochrome marks (tonal + 1-bit cutout)
		{ file: 'spark-edge-mono-light.svg', opts: { prefix: 'se-ml', container: 'none', palette: 'mono-light', motion: 'static', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-mono-dark.svg', opts: { prefix: 'se-md', container: 'none', palette: 'mono-dark', motion: 'static', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-mono-1bit-light.svg', opts: { prefix: 'se-m1l', container: 'none', palette: 'mono-1bit-light', motion: 'static', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-mono-1bit-dark.svg', opts: { prefix: 'se-m1d', container: 'none', palette: 'mono-1bit-dark', motion: 'static', scale: 1.24, includeElevation: false } },
		// Animated SVGs (boxed dark squircle + transparent glyph variants)
		{ file: 'spark-edge-boot.svg', opts: { prefix: 'se-bt', container: 'squircle-dark', palette: 'dark-surface', motion: 'boot' } },
		{ file: 'spark-edge-boot-glyph.svg', opts: { prefix: 'se-btg', container: 'none', palette: 'dark-surface', motion: 'boot', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-boot-glyph-light-surface.svg', opts: { prefix: 'se-btgl', container: 'none', palette: 'light-surface', motion: 'boot', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-inference.svg', opts: { prefix: 'se-in', container: 'squircle-dark', palette: 'dark-surface', motion: 'inference' } },
		{ file: 'spark-edge-inference-glyph.svg', opts: { prefix: 'se-ing', container: 'none', palette: 'dark-surface', motion: 'inference', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-ambient.svg', opts: { prefix: 'se-am', container: 'squircle-dark', palette: 'dark-surface', motion: 'ambient' } },
		{ file: 'spark-edge-ambient-glyph.svg', opts: { prefix: 'se-amg', container: 'none', palette: 'dark-surface', motion: 'ambient', scale: 1.24, includeElevation: false } },
		{ file: 'spark-edge-ambient-glyph-light-surface.svg', opts: { prefix: 'se-amgl', container: 'none', palette: 'light-surface', motion: 'ambient', scale: 1.24, includeElevation: false } }
	];

	const svgCache = new Map();
	for (const spec of svgSpecs) {
		const markup = generateSVG(spec.opts);
		svgCache.set(spec.file, markup);
		fs.writeFileSync(path.join(SVG_DIR, spec.file), markup, 'utf8');
	}

	// Copy primary root compatibility SVGs in assets/branding/
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge-static.svg'), svgCache.get('spark-edge-app-dark.svg'), 'utf8');
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge-boot.svg'), svgCache.get('spark-edge-boot.svg'), 'utf8');
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge-inference.svg'), svgCache.get('spark-edge-inference.svg'), 'utf8');
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge-ambient.svg'), svgCache.get('spark-edge-ambient.svg'), 'utf8');

	// 2. Rasterize native 1:1 PNGs & multi-resolution ICOs via Playwright + Edge
	const require = createRequire(import.meta.url);
	const { chromium } = require(path.join(REPO_ROOT, 'tools/spark-ui/node_modules/playwright'));
	const browser = await chromium.launch({ channel: 'msedge' });

	async function renderPng(svgMarkup, size) {
		const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
		await page.setContent(
			`<!doctype html><html><body style="margin:0;padding:0;width:${size}px;height:${size}px;background:transparent;overflow:hidden;">${svgMarkup.replace(
				/width="512" height="512"/,
				`width="${size}" height="${size}"`
			)}</body></html>`,
			{ waitUntil: 'load' }
		);
		const buf = await page.screenshot({ type: 'png', omitBackground: true });
		await page.close();
		return buf;
	}

	const appDarkSvg = svgCache.get('spark-edge-app-dark.svg');
	const appLightSvg = svgCache.get('spark-edge-app-light.svg');
	const glyphDarkSvg = svgCache.get('spark-edge-glyph.svg');
	const glyphLightSvg = svgCache.get('spark-edge-glyph-light-surface.svg');
	const maskableSvg = svgCache.get('spark-edge-maskable.svg');
	const androidFgSvg = svgCache.get('spark-edge-android-foreground.svg');
	const androidMonoSvg = svgCache.get('spark-edge-android-monochrome.svg');

	const standardSizes = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
	const darkPngMap = new Map();
	for (const sz of standardSizes) {
		const buf = await renderPng(appDarkSvg, sz);
		darkPngMap.set(sz, buf);
		fs.writeFileSync(path.join(PNG_DIR, `spark-edge-${sz}.png`), buf);
	}

	// Specialized PNGs
	fs.writeFileSync(path.join(PNG_DIR, 'spark-edge-light-512.png'), await renderPng(appLightSvg, 512));
	fs.writeFileSync(path.join(PNG_DIR, 'spark-edge-glyph-512.png'), await renderPng(glyphDarkSvg, 512));
	fs.writeFileSync(path.join(PNG_DIR, 'spark-edge-maskable-512.png'), await renderPng(maskableSvg, 512));
	fs.writeFileSync(path.join(PNG_DIR, 'spark-edge-android-foreground-512.png'), await renderPng(androidFgSvg, 512));
	fs.writeFileSync(path.join(PNG_DIR, 'spark-edge-android-monochrome-512.png'), await renderPng(androidMonoSvg, 512));

	// Windows Multi-Resolution ICOs (16..256px)
	const mainIcoSizes = [16, 24, 32, 48, 64, 128, 256];
	const mainIco = encodeIco(mainIcoSizes.map((size) => ({ size, data: darkPngMap.get(size) })));
	fs.writeFileSync(path.join(ICO_DIR, 'spark-edge.ico'), mainIco);

	const traySizes = [16, 24, 32, 48];
	const trayDarkEntries = [];
	const trayLightEntries = [];
	for (const size of traySizes) {
		trayDarkEntries.push({ size, data: await renderPng(glyphDarkSvg, size) });
		trayLightEntries.push({ size, data: await renderPng(glyphLightSvg, size) });
	}
	fs.writeFileSync(path.join(ICO_DIR, 'spark-edge-tray-dark.ico'), encodeIco(trayDarkEntries));
	fs.writeFileSync(path.join(ICO_DIR, 'spark-edge-tray-light.ico'), encodeIco(trayLightEntries));

	await browser.close();

	// Root compatibility files (SparkMoE.exe RC, Inno Setup, packaging, PWA)
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge.ico'), mainIco);
	fs.writeFileSync(path.join(BRANDING_DIR, 'SparkMoE.ico'), mainIco);
	fs.writeFileSync(path.join(BRANDING_DIR, 'spark-edge.png'), darkPngMap.get(512));
	fs.writeFileSync(path.join(BRANDING_DIR, 'SparkMoE.png'), darkPngMap.get(512));

	console.log(`Generated ${svgSpecs.length} SVGs, ${standardSizes.length + 5} PNGs, and 3 multi-res ICOs in assets/branding/`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
