import { BuildingType } from '../sim/types';

export type DockToolIconKey =
  | 'select'
  | 'track'
  | 'steel'
  | 'demolish'
  | 'build'
  | 'ramp'
  | 'mode'
  | 'lines'
  | 'fleet'
  | 'workshop'
  | 'bank';

function wrapIcon(svgBody: string): string {
  return `<span class="dock-icon" aria-hidden="true"><svg viewBox="0 0 20 20" width="16" height="16">${svgBody}</svg></span>`;
}

export function renderDockIcon(key: DockToolIconKey): string {
  switch (key) {
    case 'select':
      return wrapIcon(
        `<path d="M5 3 L15 10.5 L10.2 11.4 L12.4 16.5 L10.2 17.4 L8 12.2 L5 14.8 Z" fill="#e7d9b9" stroke="#2c2117" stroke-width="1.2" stroke-linejoin="round"/>`
      );
    case 'track':
      return wrapIcon(`
        <rect x="2" y="13" width="16" height="2.4" rx="0.6" fill="#704a2b"/>
        <rect x="3" y="8.8" width="14" height="2.2" rx="0.6" fill="#704a2b"/>
        <rect x="4" y="4.8" width="12" height="2" rx="0.6" fill="#704a2b"/>
        <path d="M5 17 L7.5 3 M15 17 L12.5 3" stroke="#d5dde6" stroke-width="2" stroke-linecap="round"/>
        <path d="M5 17 L7.5 3 M15 17 L12.5 3" stroke="#3c444d" stroke-width="0.7" stroke-linecap="round"/>
      `);
    case 'steel':
      return wrapIcon(`
        <rect x="2.5" y="12.5" width="15" height="2.2" rx="0.6" fill="#59636d"/>
        <rect x="3.5" y="6.5" width="13" height="2" rx="0.6" fill="#59636d"/>
        <path d="M5 17 L7.5 3 M15 17 L12.5 3" stroke="#9cd3ff" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M10 3 L11.4 5.4 L14 6 L11.4 6.6 L10 9 L8.6 6.6 L6 6 L8.6 5.4 Z" fill="#fff2b2"/>
      `);
    case 'demolish':
      return wrapIcon(`
        <circle cx="10" cy="10" r="7.5" fill="#9c2e25" stroke="#45120d" stroke-width="1.2"/>
        <path d="M6.5 6.5 L13.5 13.5 M13.5 6.5 L6.5 13.5" stroke="#fbe8df" stroke-width="2.2" stroke-linecap="round"/>
      `);
    case 'build':
      return wrapIcon(`
        <rect x="3" y="11" width="14" height="6" rx="1" fill="#a84934" stroke="#3b1912" stroke-width="1"/>
        <line x1="3" y1="14" x2="17" y2="14" stroke="#e4cfb2" stroke-width="0.8"/>
        <line x1="10" y1="11" x2="10" y2="14" stroke="#e4cfb2" stroke-width="0.8"/>
        <path d="M6.5 10.5 L12.5 4.5" stroke="#6c4829" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M10.5 3 L15 5.8 L13.6 7.5 L9.4 4.8 Z" fill="#cfd6dd" stroke="#2f353b" stroke-width="0.9"/>
      `);
    case 'ramp':
      return wrapIcon(`
        <polygon points="2,16 18,16 18,6" fill="#6f8048" stroke="#36421f" stroke-width="1"/>
        <line x1="2.5" y1="14" x2="17.5" y2="4.8" stroke="#e2e8ee" stroke-width="2" stroke-linecap="round"/>
      `);
    case 'mode':
      return wrapIcon(`
        <path d="M3.5 14.5 C6 6, 13 14, 16.5 5.5" fill="none" stroke="#e6ba53" stroke-width="2" stroke-linecap="round"/>
        <circle cx="3.5" cy="14.5" r="2.2" fill="#2b663f" stroke="#f4e6c8" stroke-width="1"/>
        <circle cx="16.5" cy="5.5" r="2.2" fill="#8f2d25" stroke="#f4e6c8" stroke-width="1"/>
      `);
    case 'lines':
      return wrapIcon(`
        <path d="M4 14 Q10 4 16 6" fill="none" stroke="#f0be4f" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="4" cy="14" r="2.7" fill="#3a8c57" stroke="#1b3a25" stroke-width="1"/>
        <circle cx="16" cy="6" r="2.7" fill="#b84237" stroke="#451510" stroke-width="1"/>
      `);
    case 'fleet':
      return wrapIcon(`
        <rect x="3" y="9" width="12" height="5" rx="1.2" fill="#46505b" stroke="#1e2329" stroke-width="1"/>
        <rect x="4" y="5" width="4.5" height="4.5" rx="0.8" fill="#704a2b" stroke="#2c1e12" stroke-width="0.9"/>
        <rect x="11.5" y="4.5" width="2.4" height="4.8" fill="#2f353d"/>
        <circle cx="6.2" cy="15.2" r="2" fill="#221e1a" stroke="#d4a644" stroke-width="1"/>
        <circle cx="12.5" cy="15.2" r="2" fill="#221e1a" stroke="#d4a644" stroke-width="1"/>
      `);
    case 'workshop':
      return wrapIcon(`
        <circle cx="9.5" cy="10.5" r="5" fill="#c99335" stroke="#5b3e12" stroke-width="1.2"/>
        <circle cx="9.5" cy="10.5" r="2" fill="#34281d"/>
        <rect x="8.6" y="3.5" width="1.8" height="2.4" fill="#c99335"/>
        <rect x="8.6" y="15.1" width="1.8" height="2.4" fill="#c99335"/>
        <rect x="2.5" y="9.6" width="2.4" height="1.8" fill="#c99335"/>
        <rect x="14.1" y="9.6" width="2.4" height="1.8" fill="#c99335"/>
        <path d="M12.5 7.5 L17 3" stroke="#dfe6ec" stroke-width="2" stroke-linecap="round"/>
      `);
    case 'bank':
      return wrapIcon(`
        <circle cx="10" cy="10" r="7.2" fill="#e0ab3c" stroke="#6c4911" stroke-width="1.3"/>
        <circle cx="10" cy="10" r="5.1" fill="none" stroke="#fff0b8" stroke-width="0.9"/>
        <text x="10" y="13.2" text-anchor="middle" font-size="9.5" font-weight="800" fill="#4f3307">$</text>
      `);
  }
}

export function renderBuildingIcon(type: BuildingType): string {
  switch (type) {
    case 'coal_mine':
      return wrapIcon(`
        <path d="M2.5 16 L6.5 6 L13.5 6 L17.5 16 Z" fill="#5b544c" stroke="#2c2620" stroke-width="1"/>
        <path d="M6.8 16 C6.8 11, 13.2 11, 13.2 16 Z" fill="#181a1d"/>
        <circle cx="10" cy="15.2" r="2.2" fill="#2c3138"/>
        <rect x="7" y="3.5" width="6" height="2.2" rx="0.6" fill="#7c522d"/>
      `);
    case 'iron_mine':
      return wrapIcon(`
        <polygon points="3,16 6.5,7 12.5,5.5 17,16" fill="#9b4c35" stroke="#472015" stroke-width="1"/>
        <polygon points="8,16 10.5,10 14,16" fill="#cf7650"/>
        <path d="M4.5 5.5 L10 11" stroke="#6b4728" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M3.5 7.5 C5 4, 8 3.5, 10.5 4.8" fill="none" stroke="#d9e1e8" stroke-width="1.8" stroke-linecap="round"/>
      `);
    case 'lumber_camp':
      return wrapIcon(`
        <polygon points="7,3 2.5,11 11.5,11" fill="#2f703f" stroke="#183f22" stroke-width="0.9"/>
        <rect x="6.2" y="11" width="1.6" height="5" fill="#6b4423"/>
        <circle cx="13.5" cy="14" r="2" fill="#b57d47" stroke="#5b391a" stroke-width="0.9"/>
        <circle cx="16.2" cy="14" r="2" fill="#c78d56" stroke="#5b391a" stroke-width="0.9"/>
        <circle cx="14.8" cy="11.2" r="2" fill="#d19a63" stroke="#5b391a" stroke-width="0.9"/>
      `);
    case 'water_pump':
      return wrapIcon(`
        <path d="M3 14 Q6.5 11.5 10 14 T17 14" fill="none" stroke="#4cb5f5" stroke-width="2" stroke-linecap="round"/>
        <path d="M3 17 Q6.5 14.5 10 17 T17 17" fill="none" stroke="#2c84bd" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="10" cy="7.8" r="4" fill="#9c422c" stroke="#3c1b12" stroke-width="1"/>
        <circle cx="10" cy="7.8" r="1.5" fill="#dfe6ec"/>
      `);
    case 'train_stop':
      return wrapIcon(`
        <line x1="2" y1="16.2" x2="18" y2="16.2" stroke="#d5dde6" stroke-width="2"/>
        <rect x="3" y="13" width="14" height="2.4" rx="0.6" fill="#c79e63" stroke="#5a3f1d" stroke-width="0.8"/>
        <rect x="6.5" y="7.5" width="7" height="5.5" fill="#9d4231" stroke="#3a1710" stroke-width="0.9"/>
        <polygon points="3.5,8 10,3.5 16.5,8" fill="#46505b" stroke="#1e2329" stroke-width="0.9"/>
      `);
    case 'storage_yard':
      return wrapIcon(`
        <rect x="2.5" y="14" width="15" height="2.5" rx="0.6" fill="#7e756a"/>
        <rect x="3.8" y="8" width="5.5" height="6" rx="0.6" fill="#b47e43" stroke="#4d3217" stroke-width="0.9"/>
        <rect x="10.7" y="9" width="5.5" height="5" rx="0.6" fill="#6f8090" stroke="#29323b" stroke-width="0.9"/>
        <rect x="7" y="4" width="5.5" height="4.5" rx="0.6" fill="#c89455" stroke="#4d3217" stroke-width="0.9"/>
      `);
    case 'coaling_tower':
      return wrapIcon(`
        <line x1="5.5" y1="10" x2="4.5" y2="17" stroke="#5b3e22" stroke-width="1.8"/>
        <line x1="14.5" y1="10" x2="15.5" y2="17" stroke="#5b3e22" stroke-width="1.8"/>
        <rect x="4" y="4.5" width="12" height="6.2" rx="1" fill="#3a3f46" stroke="#16191c" stroke-width="1"/>
        <polygon points="7,4.5 10,2.2 13,4.5" fill="#1e2226"/>
        <path d="M14 9 L17.5 12" stroke="#c89336" stroke-width="1.8" stroke-linecap="round"/>
      `);
    case 'water_tower':
      return wrapIcon(`
        <line x1="6" y1="10.5" x2="4.8" y2="17" stroke="#6c4829" stroke-width="1.7"/>
        <line x1="14" y1="10.5" x2="15.2" y2="17" stroke="#6c4829" stroke-width="1.7"/>
        <rect x="5" y="4.8" width="10" height="6.2" rx="1.2" fill="#9a693d" stroke="#422914" stroke-width="1"/>
        <line x1="5" y1="7" x2="15" y2="7" stroke="#3c444d" stroke-width="1"/>
        <polygon points="4.2,5 10,2 15.8,5" fill="#46505b"/>
        <path d="M15 8.5 L18 11" stroke="#4cb5f5" stroke-width="1.8" stroke-linecap="round"/>
      `);
    case 'signal_box':
      return wrapIcon(`
        <rect x="3" y="10" width="7" height="6.5" rx="0.8" fill="#a24331" stroke="#3b1811" stroke-width="0.9"/>
        <polygon points="2.2,10.2 6.5,6.8 10.8,10.2" fill="#46505b"/>
        <line x1="13.5" y1="3" x2="13.5" y2="17" stroke="#e9e4d9" stroke-width="1.8"/>
        <line x1="13.5" y1="5.5" x2="18" y2="7" stroke="#d9382e" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="13.5" cy="3.6" r="1.4" fill="#5ce87a"/>
      `);
    case 'cattle_ranch':
      return wrapIcon(`
        <rect x="3" y="9" width="7.5" height="7" fill="#a63e2e" stroke="#421811" stroke-width="0.9"/>
        <polygon points="2.2,9.2 6.8,5 11.4,9.2" fill="#59412c"/>
        <line x1="11" y1="12.5" x2="18" y2="12.5" stroke="#efe6d5" stroke-width="1.2"/>
        <ellipse cx="14.5" cy="14" rx="2.6" ry="1.8" fill="#f2ede2" stroke="#2c2219" stroke-width="0.9"/>
        <circle cx="13.6" cy="13.8" r="0.8" fill="#3a2a1e"/>
      `);
    case 'ski_resort':
      return wrapIcon(`
        <polygon points="2,16 9,4.5 16,16" fill="#dceaf4" stroke="#59768c" stroke-width="1"/>
        <polygon points="6.2,9.2 9,4.5 11.8,9.2 9,8.2" fill="#ffffff"/>
        <rect x="9" y="10.5" width="7.5" height="5.5" fill="#7c522d" stroke="#3a2412" stroke-width="0.9"/>
        <polygon points="8,11 12.8,7.8 17.5,11" fill="#ffffff" stroke="#59768c" stroke-width="0.7"/>
      `);
    case 'depot':
      return wrapIcon(`
        <path d="M3 16 L3 8 L10 3.5 L17 8 L17 16 Z" fill="#8f3b2e" stroke="#3b1610" stroke-width="1"/>
        <path d="M6.5 16 L6.5 10.5 C6.5 8.5 13.5 8.5 13.5 10.5 L13.5 16 Z" fill="#232830"/>
        <line x1="2" y1="16.5" x2="18" y2="16.5" stroke="#d5dde6" stroke-width="1.6"/>
      `);
    default:
      return wrapIcon(`<rect x="4" y="5" width="12" height="11" rx="1.5" fill="#8f6f46" stroke="#3c2b18" stroke-width="1.1"/>`);
  }
}
