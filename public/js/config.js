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
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Yellow', hex: '#fbbf24' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Beige', hex: '#d6c2a5' },
  { name: 'Sakura Pink', hex: '#f7b7c8' }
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
  { id: 'ntag27', label: 'NTAG213 NFC Sticker Tag – 27mm Round', tagDia: 27.0, tagThick: 0.8, clearance: 0.6, zClearance: 0.4 }
];

// Uploaded PNG icons from ./public/icons/ (512x512 RGBA transparent silhouettes)
export const ICONS = [
  { id: 'none', label: 'None', src: '' },
  { id: 'heart', label: 'Heart', src: './icons/like.png' },
  { id: 'star', label: 'Star', src: './icons/star.png' },
  { id: 'sparkle', label: 'Sparkle', src: './icons/sparkler.png' },
  { id: 'paw', label: 'Paw', src: './icons/pets.png' },
  { id: 'bunny', label: 'Bunny', src: './icons/rabbit.png' },
  { id: 'teddy', label: 'Bear', src: './icons/teddy-bear.png' },
  { id: 'bow', label: 'Bow', src: './icons/bow.png' },
  { id: 'flower', label: 'Flower', src: './icons/flower.png' },
  { id: 'butterfly', label: 'Butterfly', src: './icons/butterfly.png' },
  { id: 'moon', label: 'Moon', src: './icons/moon.png' },
  { id: 'cloud', label: 'Cloud', src: './icons/cloud.png' },
  { id: 'crown', label: 'Crown', src: './icons/crown.png' },
  { id: 'music', label: 'Music', src: './icons/musical-note.png' },
  { id: 'bolt', label: 'Bolt', src: './icons/lightning.png' }
];

// Fallback products shown only if server.py /api/products is unavailable
export const FALLBACK_PRODUCTS = [
  {
    id: 'phone-stand',
    name: 'Minimalist Phone Stand',
    description: 'Sleek angled desk stand for phones with a sturdy front lip.',
    price: 180.00,
    stl: 'phone-stand.stl',
    stl_url: '/products/phone-stand.stl',
    default_color: '#1e293b',
    dimensions_mm: { width: 76.0, depth: 70.0, height: 56.0 }
  },
  {
    id: 'planter-pot',
    name: 'Low-Poly Desk Planter',
    description: 'Faceted geometric pot for small succulents or desk pens.',
    price: 220.00,
    stl: 'planter-pot.stl',
    stl_url: '/products/planter-pot.stl',
    default_color: '#d6c2a5',
    dimensions_mm: { width: 60.9, depth: 64.0, height: 52.0 }
  },
  {
    id: 'cable-clip',
    name: '3-Slot Cable Clip',
    description: 'Tidy desk organizer clip that holds up to three charging cables.',
    price: 60.00,
    stl: 'cable-clip.stl',
    stl_url: '/products/cable-clip.stl',
    default_color: '#2563eb',
    dimensions_mm: { width: 56.0, depth: 22.0, height: 13.5 }
  }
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
  shape: 'contour',
  roundness: 50,
  holePos: 'left',
  holeMount: 'tab',
  holeDia: 4.0,
  baseThick: 2.8,
  padding: 5.5,
  rimEnabled: false,
  baseColor: '#1e293b',
  textColor: '#f8fafc',
  iconColor: '#fbbf24',
  rimColor: '#2563eb',
  material: 'pla-matte',
  hardware: 'silver',
  qty: 1,
  nfc: {
    enabled: false,
    preset: 'ntag27',
    tagDia: 27.0,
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
  const cavityDia = Math.max(8, Number(nfc.tagDia || 27) + Number(nfc.clearance ?? 0.6));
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
