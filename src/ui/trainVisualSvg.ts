import { CargoType, LOCO_SPECS, LocoType, WagonType } from '../sim/types';

function resolveLocoBodyColor(locoType: LocoType, liveryColor?: string): string {
  if (liveryColor && liveryColor.trim().length > 0) return liveryColor;
  switch (locoType) {
    case 'penydarren_1804':
      return '#4d5661';
    case 'locomotion_1825':
      return '#454e58';
    case 'rocket_1829':
      return '#d9aa2b';
    case 'tank_040':
      return '#22593a';
    case 'american_440':
      return '#7c2424';
    case 'freight_280':
      return '#2f353d';
    case 'pacific_462':
      return '#1d4b6e';
  }
}

export function renderLocoSvg(locoType: LocoType, liveryColor?: string, compact = false): string {
  const body = resolveLocoBodyColor(locoType, liveryColor);
  const w = compact ? 58 : LOCO_SPECS[locoType].hasTender ? 96 : 74;
  const h = compact ? 28 : 42;
  const vbW = LOCO_SPECS[locoType].hasTender ? 116 : 86;
  const vbH = 48;

  const wheel = (cx: number, cy: number, r: number, spoke = true) => `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#2b2622" stroke="#d4a644" stroke-width="1.4"/>
    <circle cx="${cx}" cy="${cy}" r="${Math.max(1.8, r * 0.34)}" fill="#d4a644"/>
    ${
      spoke && r >= 5
        ? `<line x1="${cx - r + 1.5}" y1="${cy}" x2="${cx + r - 1.5}" y2="${cy}" stroke="#9b8054" stroke-width="0.9"/>
           <line x1="${cx}" y1="${cy - r + 1.5}" x2="${cx}" y2="${cy + r - 1.5}" stroke="#9b8054" stroke-width="0.9"/>`
        : ''
    }`;

  let art = '';
  if (locoType === 'penydarren_1804') {
    art = `
      <rect x="10" y="31" width="64" height="5" rx="1.5" fill="#704a2b" stroke="#2a1d13" stroke-width="1"/>
      <rect x="16" y="17" width="46" height="15" rx="4" fill="${body}" stroke="#1c1e22" stroke-width="1.2"/>
      <rect x="24" y="17" width="2" height="15" fill="#d4a644"/>
      <rect x="38" y="17" width="2" height="15" fill="#d4a644"/>
      <rect x="52" y="17" width="2" height="15" fill="#d4a644"/>
      <rect x="54" y="4" width="5" height="14" fill="#2e3339" stroke="#181b1e" stroke-width="1"/>
      <rect x="52.5" y="3" width="8" height="2.2" fill="#d4a644"/>
      <circle cx="34" cy="24" r="10.5" fill="none" stroke="#c9883b" stroke-width="2.2"/>
      <line x1="24" y1="24" x2="44" y2="24" stroke="#c9883b" stroke-width="1.2"/>
      <line x1="34" y1="14" x2="34" y2="34" stroke="#c9883b" stroke-width="1.2"/>
      ${wheel(22, 39, 6)}
      ${wheel(58, 39, 6)}
    `;
  } else if (locoType === 'locomotion_1825') {
    art = `
      <!-- Tender behind -->
      <rect x="4" y="21" width="26" height="11" rx="2" fill="#6e4726" stroke="#291b10" stroke-width="1.1"/>
      <polygon points="7,21 12,15 24,15 28,21" fill="#1e2024"/>
      ${wheel(11, 39, 5, false)}
      ${wheel(24, 39, 5, false)}
      <line x1="30" y1="32" x2="38" y2="32" stroke="#d4a644" stroke-width="2"/>
      <!-- Loco -->
      <rect x="38" y="30" width="62" height="5" rx="1.5" fill="#704a2b" stroke="#291b10" stroke-width="1"/>
      <rect x="44" y="16" width="46" height="15" rx="4" fill="${body}" stroke="#1c1e22" stroke-width="1.2"/>
      <rect x="55" y="8" width="5" height="9" fill="#d4a644" stroke="#222" stroke-width="0.8"/>
      <rect x="72" y="8" width="5" height="9" fill="#d4a644" stroke="#222" stroke-width="0.8"/>
      <line x1="51" y1="8" x2="82" y2="8" stroke="#c47744" stroke-width="1.8"/>
      <rect x="85" y="3" width="5" height="14" fill="#2c3138"/>
      <rect x="83.5" y="2" width="8" height="2.2" fill="#d4a644"/>
      ${wheel(52, 39, 6.5)}
      ${wheel(82, 39, 6.5)}
    `;
  } else if (locoType === 'rocket_1829') {
    art = `
      <!-- Yellow barrel tender -->
      <rect x="4" y="21" width="26" height="11" rx="2" fill="${body}" stroke="#332815" stroke-width="1.1"/>
      <polygon points="8,21 13,16 24,16 28,21" fill="#1d1e22"/>
      ${wheel(11, 39, 5, false)}
      ${wheel(24, 39, 5, false)}
      <line x1="30" y1="32" x2="38" y2="32" stroke="#d4a644" stroke-width="2"/>
      <!-- Rocket -->
      <rect x="38" y="30" width="58" height="4.5" rx="1.5" fill="#5e3b1f"/>
      <rect x="40" y="16" width="13" height="14" rx="2" fill="#2b2f36" stroke="#181a1f" stroke-width="1"/>
      <rect x="52" y="15" width="38" height="15" rx="4" fill="${body}" stroke="#332815" stroke-width="1.2"/>
      <line x1="48" y1="20" x2="72" y2="35" stroke="#c47744" stroke-width="2.4"/>
      <rect x="84" y="2" width="5.5" height="14" fill="#25282e"/>
      <rect x="82.5" y="1.5" width="8.5" height="2.5" fill="#e5b852"/>
      ${wheel(53, 39, 4.8, false)}
      ${wheel(79, 38.5, 7.5)}
    `;
  } else if (locoType === 'tank_040') {
    art = `
      <rect x="8" y="31" width="68" height="4.5" rx="1.5" fill="#2c241d"/>
      <rect x="14" y="11" width="20" height="20" rx="2" fill="${body}" stroke="#1c221d" stroke-width="1.2"/>
      <rect x="12" y="9.5" width="23" height="3" rx="1" fill="#32383e"/>
      <rect x="18" y="14" width="10" height="7" rx="1" fill="#f7d683"/>
      <rect x="34" y="15" width="36" height="16" rx="4" fill="${body}" stroke="#1c221d" stroke-width="1.2"/>
      <rect x="38" y="18" width="22" height="10" rx="2" fill="#26312c" opacity="0.55"/>
      <circle cx="52" cy="12" r="3.5" fill="#d4a644"/>
      <rect x="64" y="4" width="5.5" height="12" fill="#272b30"/>
      <rect x="62.5" y="3" width="8.5" height="2.2" fill="#d4a644"/>
      ${wheel(26, 39, 6.2)}
      ${wheel(58, 39, 6.2)}
    `;
  } else {
    const isDiamond = locoType === 'american_440';
    const isPacific = locoType === 'pacific_462';
    const driverCount = locoType === 'freight_280' ? 4 : isPacific ? 3 : 2;
    const driversHtml = Array.from({ length: driverCount }, (_, i) => {
      const dx = driverCount === 4 ? 54 + i * 11.5 : driverCount === 3 ? 56 + i * 13.5 : 58 + i * 15;
      const dr = driverCount === 4 ? 5.2 : isPacific ? 6.8 : 6.2;
      return wheel(dx, 39, dr);
    }).join('');
    art = `
      <!-- Tender -->
      <rect x="4" y="18" width="29" height="14" rx="2" fill="${body}" stroke="#1c1f24" stroke-width="1.1"/>
      <polygon points="8,18 13,13 28,13 31,18" fill="#1e2126"/>
      ${wheel(11, 39.5, 4.5, false)}
      ${wheel(25, 39.5, 4.5, false)}
      <line x1="33" y1="31" x2="39" y2="31" stroke="#d4a644" stroke-width="2"/>
      <!-- Cab & long boiler -->
      <rect x="39" y="30.5" width="66" height="4.5" rx="1.5" fill="#24272c"/>
      <rect x="41" y="10" width="16" height="20.5" rx="2" fill="${body}" stroke="#1c1f24" stroke-width="1.1"/>
      <rect x="39.5" y="8.5" width="19" height="2.8" rx="1" fill="#2f353d"/>
      <rect x="45" y="13" width="8" height="6.5" rx="1" fill="#f7d683"/>
      <rect x="57" y="14" width="42" height="16.5" rx="4" fill="${body}" stroke="#1c1f24" stroke-width="1.2"/>
      <rect x="65" y="14" width="2" height="16.5" fill="#d4a644"/>
      <rect x="79" y="14" width="2" height="16.5" fill="#d4a644"/>
      <circle cx="71" cy="11.5" r="3.6" fill="#d4a644"/>
      ${
        isDiamond
          ? `<polygon points="88,14 96,14 99,4 85,4" fill="#25282e" stroke="#d4a644" stroke-width="0.9"/>`
          : `<rect x="90" y="4" width="6" height="11" fill="#23262b"/><rect x="88.5" y="3" width="9" height="2" fill="#d4a644"/>`
      }
      <polygon points="99,35 109,35 103,28" fill="#8b2620"/>
      ${driversHtml}
      ${wheel(95, 40, 3.8, false)}
    `;
  }

  return `<svg viewBox="0 0 ${vbW} ${vbH}" width="${w}" height="${h}" class="train-svg" aria-hidden="true">
    <line x1="0" y1="45" x2="${vbW}" y2="45" stroke="#8c6228" stroke-width="1.6"/>
    ${art}
  </svg>`;
}

export function renderWagonSvg(
  wagonType: WagonType,
  cargo?: CargoType | null,
  fillRatio = 0.65,
  compact = false
): string {
  const w = compact ? 38 : 56;
  const h = compact ? 28 : 42;
  const vbW = 66;
  const vbH = 48;
  const clampedFill = Math.max(0, Math.min(1, fillRatio));

  let art = '';
  if (wagonType === 'hopper') {
    const moundColor = cargo === 'iron' ? '#a64930' : '#25282e';
    const mound =
      clampedFill > 0.05
        ? `<path d="M 10 20 Q 33 ${20 - 11 * clampedFill} 56 20 Z" fill="${moundColor}"/>`
        : '';
    art = `
      ${mound}
      <rect x="6" y="31" width="54" height="4" rx="1" fill="#3e3a36"/>
      <polygon points="8,19 58,19 50,31 16,31" fill="#525861" stroke="#22262b" stroke-width="1.2"/>
      <line x1="22" y1="19" x2="24" y2="31" stroke="#2c3138" stroke-width="1.4"/>
      <line x1="44" y1="19" x2="42" y2="31" stroke="#2c3138" stroke-width="1.4"/>
    `;
  } else if (wagonType === 'flatbed') {
    const loadColor =
      cargo === 'plates'
        ? '#c7d6e3'
        : cargo === 'ingots'
          ? '#96adc0'
          : '#784c27';
    const loadArt =
      clampedFill > 0.05
        ? cargo === 'plates' || cargo === 'ingots'
          ? `<rect x="11" y="21" width="44" height="6" rx="1" fill="${loadColor}" stroke="#4e5f6e" stroke-width="0.9"/>
             <rect x="13" y="16" width="40" height="5" rx="1" fill="${loadColor}" stroke="#4e5f6e" stroke-width="0.9"/>`
          : `<rect x="10" y="21" width="46" height="5.5" rx="2.5" fill="#784c27" stroke="#3f2713" stroke-width="0.9"/>
             <rect x="12" y="16" width="42" height="5" rx="2.5" fill="#8f5d32" stroke="#3f2713" stroke-width="0.9"/>`
        : '';
    art = `
      ${loadArt}
      <rect x="6" y="27" width="54" height="6" rx="1.2" fill="#875a31" stroke="#3d2612" stroke-width="1.2"/>
      <rect x="9" y="17" width="2.5" height="10" fill="#4f3319"/>
      <rect x="54.5" y="17" width="2.5" height="10" fill="#4f3319"/>
    `;
  } else if (wagonType === 'boxcar') {
    art = `
      <rect x="7" y="31" width="52" height="4" rx="1" fill="#3a2f27"/>
      <rect x="8" y="13" width="50" height="18" rx="2" fill="#8a4431" stroke="#3b1b13" stroke-width="1.2"/>
      <rect x="7" y="11" width="52" height="3" rx="1.2" fill="#444950"/>
      <rect x="26" y="15" width="14" height="16" fill="#6f3323" stroke="#d4a644" stroke-width="0.9"/>
      <line x1="16" y1="13" x2="16" y2="31" stroke="#4f2318" stroke-width="1"/>
      <line x1="50" y1="13" x2="50" y2="31" stroke="#4f2318" stroke-width="1"/>
    `;
  } else if (wagonType === 'coach') {
    art = `
      <rect x="6" y="31" width="54" height="4" rx="1" fill="#3a2f27"/>
      <rect x="7" y="13" width="52" height="18" rx="2" fill="#7d2522" stroke="#33100f" stroke-width="1.2"/>
      <rect x="8" y="15.5" width="50" height="7" fill="#efe2c4"/>
      <rect x="11" y="16.8" width="6" height="4.8" rx="0.8" fill="#5e7f94" stroke="#7d2522" stroke-width="0.7"/>
      <rect x="20" y="16.8" width="6" height="4.8" rx="0.8" fill="#5e7f94" stroke="#7d2522" stroke-width="0.7"/>
      <rect x="29" y="16.8" width="6" height="4.8" rx="0.8" fill="#5e7f94" stroke="#7d2522" stroke-width="0.7"/>
      <rect x="38" y="16.8" width="6" height="4.8" rx="0.8" fill="#5e7f94" stroke="#7d2522" stroke-width="0.7"/>
      <rect x="47" y="16.8" width="6" height="4.8" rx="0.8" fill="#5e7f94" stroke="#7d2522" stroke-width="0.7"/>
      <rect x="6" y="11" width="54" height="2.8" rx="1.2" fill="#3b3f46"/>
      <rect x="14" y="8.8" width="38" height="2.4" rx="1" fill="#4f545c"/>
      <line x1="8" y1="29" x2="58" y2="29" stroke="#d4a644" stroke-width="1.1"/>
    `;
  } else if (wagonType === 'livestock') {
    art = `
      <rect x="7" y="31" width="52" height="4" rx="1" fill="#3a2f27"/>
      <rect x="8" y="13" width="50" height="18" rx="2" fill="#2e241c" stroke="#1b140f" stroke-width="1.2"/>
      ${
        clampedFill > 0.05
          ? `<ellipse cx="22" cy="24" rx="5.5" ry="3.8" fill="#f3ede0"/>
             <circle cx="24" cy="23.5" r="1.8" fill="#3a2b20"/>
             <ellipse cx="44" cy="24" rx="5.5" ry="3.8" fill="#6b4428"/>
             <circle cx="42" cy="23.5" r="1.8" fill="#f3ede0"/>`
          : ''
      }
      <rect x="8" y="14.5" width="50" height="2.4" fill="#a86239"/>
      <rect x="8" y="19.5" width="50" height="2.4" fill="#a86239"/>
      <rect x="8" y="24.5" width="50" height="2.4" fill="#a86239"/>
      <rect x="7" y="11" width="52" height="2.8" rx="1.2" fill="#444950"/>
    `;
  } else {
    // tanker
    art = `
      <rect x="6" y="30" width="54" height="4" rx="1" fill="#2c333b"/>
      <rect x="9" y="14" width="48" height="16" rx="7.5" fill="#2f7ca8" stroke="#183f57" stroke-width="1.2"/>
      <rect x="28" y="9" width="10" height="5.5" rx="1.5" fill="#235c7d" stroke="#183f57" stroke-width="1"/>
      <line x1="21" y1="14" x2="21" y2="30" stroke="#d4a644" stroke-width="1.2"/>
      <line x1="45" y1="14" x2="45" y2="30" stroke="#d4a644" stroke-width="1.2"/>
      ${
        clampedFill > 0.05
          ? `<rect x="14" y="${26 - 8 * clampedFill}" width="38" height="${8 * clampedFill}" rx="2" fill="#70c6f5" opacity="0.45"/>`
          : ''
      }
    `;
  }

  return `<svg viewBox="0 0 ${vbW} ${vbH}" width="${w}" height="${h}" class="train-svg" aria-hidden="true">
    <line x1="0" y1="45" x2="${vbW}" y2="45" stroke="#8c6228" stroke-width="1.6"/>
    ${art}
    <circle cx="17" cy="40" r="4.8" fill="#2b2622" stroke="#d4a644" stroke-width="1.3"/>
    <circle cx="17" cy="40" r="1.6" fill="#d4a644"/>
    <circle cx="49" cy="40" r="4.8" fill="#2b2622" stroke="#d4a644" stroke-width="1.3"/>
    <circle cx="49" cy="40" r="1.6" fill="#d4a644"/>
  </svg>`;
}

export function renderConsistStripSvg(
  config: {
    locoType: LocoType;
    wagons: Array<WagonType | { type: WagonType; cargo?: CargoType | null; amount?: number; capacity?: number }>;
    liveryColor?: string;
  },
  compact = true
): string {
  const locoHtml = renderLocoSvg(config.locoType, config.liveryColor, compact);
  const wagonsHtml = config.wagons
    .map((w) => {
      if (typeof w === 'string') {
        return `<span class="consist-mini-hook">═</span>${renderWagonSvg(w, null, 0.55, compact)}`;
      }
      const fill = w.capacity && w.capacity > 0 ? w.amount! / w.capacity : 0.45;
      return `<span class="consist-mini-hook">═</span>${renderWagonSvg(w.type, w.cargo ?? null, fill, compact)}`;
    })
    .join('');
  return `<div class="consist-strip-svg">${locoHtml}${wagonsHtml}</div>`;
}
