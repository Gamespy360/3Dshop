// Simplified config — only the essentials everyday customers actually use.
// Placeholder prices load dynamically from /api/config (config/pricing.json) when server.py is running.

export const FALLBACK_PRICING = {
  currency_symbol: 'Tk ',
  currency_code: 'BDT',
  base_keychain: 7.50,
  icon_addon: 1.25,
  border_addon: 0.00,
  nfc_slot_addon: 3.50,
  bulk_discounts: [
    { min_qty: 25, discount: 0.20 },
    { min_qty: 10, discount: 0.12 },
    { min_qty: 5, discount: 0.06 }
  ]
};

export const FILAMENTS = [
  { name: 'Black', hex: '#1e293b' },
  { name: 'White', hex: '#f8fafc' },
  { name: 'Red', hex: '#e11d48' },
  { name: 'Pink', hex: '#fb7185' },
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Sky Blue', hex: '#38bdf8' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Yellow', hex: '#fbbf24' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'Purple', hex: '#8b5cf6' }
];

export const FONTS = [
  { id: 'pacifico', label: 'Pacifico', css: "'Pacifico', cursive", weight: '400', ls: 0.01 },
  { id: 'lobster', label: 'Lobster', css: "'Lobster', cursive", weight: '400', ls: 0.01 },
  { id: 'damion', label: 'Damion', css: "'Damion', cursive", weight: '400', ls: 0.01 },
  { id: 'grand-hotel', label: 'Grand Hotel', css: "'Grand Hotel', cursive", weight: '400', ls: 0.01 },
  { id: 'fredoka', label: 'Fredoka Bold', css: "'Fredoka', 'Trebuchet MS', sans-serif", weight: '700', ls: 0.01 },
  { id: 'luckiest-guy', label: 'Luckiest Guy', css: "'Luckiest Guy', Impact, sans-serif", weight: '400', ls: 0.03 },
  { id: 'chewy', label: 'Chewy', css: "'Chewy', 'Comic Sans MS', cursive", weight: '400', ls: 0.02 },
  { id: 'titan-one', label: 'Titan One', css: "'Titan One', 'Arial Black', sans-serif", weight: '400', ls: 0.02 },
  { id: 'bebas-neue', label: 'Bebas Neue', css: "'Bebas Neue', Impact, sans-serif", weight: '400', ls: 0.04 },
  { id: 'anton', label: 'Anton', css: "'Anton', Impact, sans-serif", weight: '400', ls: 0.02 },
  { id: 'montserrat', label: 'Montserrat ExtraBold', css: "'Montserrat', 'Segoe UI', sans-serif", weight: '800', ls: 0.01 },
  { id: 'trebuchet', label: 'Trebuchet MS', css: "'Trebuchet MS', ui-rounded, sans-serif", weight: '700', ls: 0.02 },
  { id: 'arial-black', label: 'Arial Black', css: "'Arial Black', Gadget, sans-serif", weight: '900', ls: 0.03 },
  { id: 'georgia', label: 'Georgia', css: "Georgia, 'Times New Roman', serif", weight: '700', ls: 0.01 },
  { id: 'consolas', label: 'Consolas', css: "Consolas, ui-monospace, monospace", weight: '700', ls: 0.03 }
];

export const SHAPES = [
  { id: 'contour', label: 'Contour' },
  { id: 'pill', label: 'Pill' },
  { id: 'rounded', label: 'Rounded' }
];

export const HOLE_POSITIONS = [
  { id: 'left', label: 'Left' },
  { id: 'top-center', label: 'Top' },
  { id: 'right', label: 'Right' },
  { id: 'none', label: 'No Hole' }
];

export const NFC_PRESETS = [
  { id: 'ntag25', label: '25 mm (NTAG213 / 215)', tagDia: 25.0, tagThick: 0.8, clearance: 0.6, zClearance: 0.4 },
  { id: 'mini18', label: '18 mm (Mini Sticker)', tagDia: 18.0, tagThick: 0.8, clearance: 0.6, zClearance: 0.4 },
  { id: 'coin30', label: '30 mm (Coin Disc)', tagDia: 30.0, tagThick: 1.0, clearance: 0.6, zClearance: 0.4 }
];

// Normalized in 0..24 coordinate box (chunky print-friendly cute silhouettes)
export const ICONS = [
  { id: 'none', label: 'None', path: '' },
  { id: 'heart', label: 'Heart', path: 'M12 20.5s-7.5-4.8-9.2-9.2C1.6 8 3.6 4.8 7 4.8c2 0 3.7 1.1 5 2.8 1.3-1.7 3-2.8 5-2.8 3.4 0 5.4 3.2 4.2 6.5C19.5 15.7 12 20.5 12 20.5z' },
  { id: 'star', label: 'Star', path: 'M12 2.4l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.2l-5.8 3.1 1.1-6.5L2.6 9.2l6.5-.9z' },
  { id: 'sparkle', label: 'Sparkle', svg: '<path d="M10.5 2.2l1.8 5.9 5.9 1.8-5.9 1.8-1.8 5.9-1.8-5.9-5.9-1.8 5.9-1.8z"/><path d="M18.2 13.5l.9 2.7 2.7.9-2.7.9-.9 2.7-.9-2.7-2.7-.9 2.7-.9z"/>' },
  { id: 'paw', label: 'Paw', svg: '<ellipse cx="6.2" cy="10.2" rx="2.1" ry="2.6"/><ellipse cx="10.2" cy="6.2" rx="2.1" ry="2.7"/><ellipse cx="14.5" cy="6.2" rx="2.1" ry="2.7"/><ellipse cx="18.2" cy="10.2" rx="2.1" ry="2.6"/><path d="M12.2 11.2c-3.1 0-5.4 2.4-5.4 4.8 0 2 1.6 3.5 3.3 3.5.8 0 1.4-.3 2.1-.3s1.3.3 2.1.3c1.7 0 3.3-1.5 3.3-3.5 0-2.4-2.3-4.8-5.4-4.8z"/>' },
  { id: 'cat', label: 'Cat', path: 'M4.5 5.2L9.2 8.2c.9-.3 1.8-.4 2.8-.4s1.9.1 2.8.4l4.7-3L20 12.2c0 4.8-3.6 8.3-8 8.3s-8-3.5-8-8.3z' },
  { id: 'bunny', label: 'Bunny', svg: '<ellipse cx="8.8" cy="7.8" rx="2.5" ry="5.5"/><ellipse cx="15.2" cy="7.8" rx="2.5" ry="5.5"/><ellipse cx="12" cy="15.8" rx="6.6" ry="5.6"/>' },
  { id: 'teddy', label: 'Bear', svg: '<circle cx="6.4" cy="7.6" r="3.4"/><circle cx="17.6" cy="7.6" r="3.4"/><ellipse cx="12" cy="14" rx="7.2" ry="6.4"/>' },
  { id: 'bow', label: 'Bow', svg: '<path d="M12 12L4.2 6.8C2.8 8.3 2.4 10.2 2.4 12s.4 3.7 1.8 5.2z"/><path d="M12 12l7.8-5.2c1.4 1.5 1.8 3.4 1.8 5.2s-.4 3.7-1.8 5.2z"/><circle cx="12" cy="12" r="3.2"/>' },
  { id: 'flower', label: 'Flower', svg: '<circle cx="12" cy="6.2" r="3.2"/><circle cx="17.5" cy="10.2" r="3.2"/><circle cx="15.4" cy="16.8" r="3.2"/><circle cx="8.6" cy="16.8" r="3.2"/><circle cx="6.5" cy="10.2" r="3.2"/><circle cx="12" cy="12" r="2.6"/>' },
  { id: 'butterfly', label: 'Butterfly', svg: '<ellipse cx="7.4" cy="9.2" rx="4.6" ry="4.4"/><ellipse cx="16.6" cy="9.2" rx="4.6" ry="4.4"/><ellipse cx="8.2" cy="16.2" rx="3.4" ry="3.2"/><ellipse cx="15.8" cy="16.2" rx="3.4" ry="3.2"/><ellipse cx="12" cy="12.4" rx="1.6" ry="6.2"/>' },
  { id: 'moon', label: 'Moon', path: 'M14.8 3.2c-5 0-9 4-9 9s4 9 9 9c1.9 0 3.7-.6 5.2-1.6-1.1.3-2.2.4-3.3.2-4-.7-6.8-4.5-6.1-8.5.5-3.2 3-5.6 6.1-6.2.6-.1 1.3-.1 1.9 0-1.1-1.2-2.4-1.9-3.8-1.9z' },
  { id: 'cloud', label: 'Cloud', svg: '<circle cx="8.2" cy="14" r="4.4"/><circle cx="12.8" cy="10.6" r="4.8"/><circle cx="16.8" cy="14.2" r="3.9"/><path d="M8 14h9v4.4H8z"/>' },
  { id: 'crown', label: 'Crown', path: 'M3 17.5L4.5 7l4.8 4.2L12 5.5l2.7 5.7L19.5 7 21 17.5zM4 19h16v2.2H4z' },
  { id: 'music', label: 'Music', svg: '<path d="M9 17.5V6l11-2v11.5h-2.2V7.8l-6.6 1.2v8.5z"/><circle cx="6.8" cy="17.8" r="2.8"/><circle cx="17.8" cy="15.8" r="2.8"/>' },
  { id: 'bolt', label: 'Bolt', path: 'M13.5 2L4.5 13h6l-1 9 10-12h-6z' }
];

export const DEFAULT_STATE = {
  name: 'MAYA',
  line2: '',
  font: 'fredoka',
  textStyle: 'raised',
  fontSize: 13.5,
  raiseHeight: 1.4,
  backText: '',
  icon: 'star',
  iconPos: 'left',
  iconSize: 12.5,
  iconGap: 3.0,
  shape: 'contour',
  roundness: 50,
  holePos: 'left',
  holeMount: 'tab',
  holeDia: 4.0,
  baseThick: 3.6,
  padding: 5.5,
  rimEnabled: false,
  baseColor: '#1e293b',
  textColor: '#f8fafc',
  iconColor: '#fbbf24',
  rimColor: '#38bdf8',
  material: 'pla-matte',
  hardware: 'silver',
  qty: 1,
  nfc: {
    enabled: false,
    preset: 'ntag25',
    tagDia: 25.0,
    tagThick: 0.8,
    clearance: 0.6,
    zClearance: 0.4,
    floor: 1.2,
    cover: 1.2,
    layerHeight: 0.2,
    dataNote: ''
  }
};

export function findFilamentName(hex) {
  const target = (hex || '').toLowerCase();
  const match = FILAMENTS.find(f => f.hex.toLowerCase() === target);
  return match ? match.name : hex.toUpperCase();
}

export function getFontDef(id) {
  return FONTS.find(f => f.id === id) || FONTS[0];
}

export function getIconDef(id) {
  return ICONS.find(i => i.id === id) || ICONS[0];
}

export function getNfcSpecs(nfc) {
  const cavityDia = Math.max(8, Number(nfc.tagDia || 25) + Number(nfc.clearance ?? 0.6));
  const cavityHeight = Math.max(0.6, Number(nfc.tagThick || 0.8) + Number(nfc.zClearance ?? 0.4));
  const floor = 1.2;
  const cover = 1.2;
  const minBaseThick = +(floor + cavityHeight + cover).toFixed(2);
  const pauseZ = +(floor + cavityHeight).toFixed(2);
  const layerHeight = 0.2;
  const pauseLayer = Math.round(pauseZ / layerHeight);
  const presetObj = NFC_PRESETS.find(p => p.id === nfc.preset) || NFC_PRESETS[0];
  return {
    cavityDia: +cavityDia.toFixed(2),
    cavityHeight: +cavityHeight.toFixed(2),
    floor,
    cover,
    minBaseThick,
    pauseZ,
    layerHeight,
    pauseLayer,
    presetLabel: presetObj.label
  };
}
