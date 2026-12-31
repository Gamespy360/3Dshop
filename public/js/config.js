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

export const BUILD_VOLUME_MM = { x: 260, y: 260, z: 260 };

export const FILAMENTS = [
  { name: 'Black', hex: '#1e293b' },
  { name: 'White', hex: '#f8fafc' },
  { name: 'Red', hex: '#e11d48' },
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Yellow', hex: '#ffe600' },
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
    id: 'bookmarks-cat-bookmark',
    category: 'Bookmarks',
    name: 'Cat Bookmark (5 Pieces)',
    description: 'Value pack of 5 cute peeking cat bookmarks (Tk 40 each).',
    price: 200.00,
    price_note: 'for 5 pcs',
    badge: '5 pcs pack',
    model: 'Bookmarks/Cat+Bookmark.3mf',
    model_url: '/products/Bookmarks/Cat%2BBookmark.3mf',
    thumbnail_url: './thumbnails/cat-bookmark.png',
    color_labels: { '2': 'Bookmark Body', '3': 'Cat Face & Paws' }
  },
  {
    id: 'bookmarks-quran-bookmark',
    category: 'Bookmarks',
    name: 'Quran Bookmark',
    description: 'Slim geometric bookmark for your Quran or favorite books.',
    price: 100.00,
    model: 'Bookmarks/Quran BookMark.3mf',
    model_url: '/products/Bookmarks/Quran%20BookMark.3mf',
    thumbnail_url: './thumbnails/quran-bookmark.png',
    color_labels: { '1': 'Bookmark Color' }
  },
  {
    id: 'bookmarks-snoopyv2',
    category: 'Bookmarks',
    name: 'Snoopy Bookmark',
    description: 'Cute Snoopy holding a book — customize the book color.',
    price: 130.00,
    locked_slots: ['1', '2'],
    model: 'Bookmarks/SnoopyV2.3mf',
    model_url: '/products/Bookmarks/SnoopyV2.3mf',
    thumbnail_url: './thumbnails/snoopy-bookmark.png',
    color_labels: { '1': 'Outline & Base', '2': 'Snoopy Body', '3': 'Book Color' }
  },
  {
    id: 'bookmarks-mandala-jewellery-box',
    category: 'Jewellery Box',
    name: 'Mandala Box (16 Compartment)',
    description: '16 compartment (12+2+2) organizer box with mandala lid · 10 × 10 cm.',
    price: 350.00,
    model: 'Bookmarks/Mandala Jewellery Box.3mf',
    model_url: '/products/Bookmarks/Mandala%20Jewellery%20Box.3mf',
    thumbnail_url: './thumbnails/mandala-jewellery-box.png',
    color_labels: { '1': 'Box & Mandala', '3': 'Lid Base' }
  },
  {
    id: 'chess-classic-staunton-chess-set',
    category: 'Chess',
    name: 'Classic Staunton Chess Set',
    description: 'Inspect each piece individually — King, Queen, Bishop, Knight, Rook, or Pawn.',
    price: 150.00,
    price_note: 'per piece',
    selectable_items: true,
    item_labels: { '2': 'King', '12': 'Queen', '6': 'Bishop', '4': 'Knight', '10': 'Rook', '8': 'Pawn' },
    item_order: ['2', '12', '6', '4', '10', '8'],
    model: 'Chess/Classic+Staunton+Chess+Set.3mf',
    model_url: '/products/Chess/Classic%2BStaunton%2BChess%2BSet.3mf',
    thumbnail_url: './thumbnails/classic-staunton-chess-set.png',
    color_labels: { '1': 'Piece Color' }
  },
  {
    id: 'jewellery-box-butterfly',
    category: 'Jewellery Box',
    name: 'Butterfly Box (14 Compartment)',
    description: '14 compartment (12+2) organizer box with butterfly lid · 10 × 10 cm.',
    price: 300.00,
    model: 'Jewellery Box/Jewelry+box+organizer+-+Butterfly+3mf.3mf',
    model_url: '/products/Jewellery%20Box/Jewelry%2Bbox%2Borganizer%2B-%2BButterfly%2B3mf.3mf',
    thumbnail_url: './thumbnails/butterfly-jewellery-box.png',
    color_labels: { '1': 'Lid Base', '2': 'Box & Butterfly' }
  },
  {
    id: 'sliding-album-30x40-3',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '3×4 cm',
    variant_slides: '3 Slides',
    variant_label: '3×4 cm · 3 Slides',
    name: 'Custom Photo Diary (3×4 cm · 3 Slides)',
    description: 'Without photo · 3 photo slides (30 × 40 mm).',
    price: 150.00,
    model: 'Sliding Photo Album/full_a30x40n3.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a30x40n3.3mf',
    thumbnail_url: './thumbnails/sliding-album-30x40-3.png',
    color_labels: { '1': 'Inner Pages', '2': 'Cover & Spine' }
  },
  {
    id: 'sliding-album-30x40-4',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '3×4 cm',
    variant_slides: '4 Slides',
    variant_label: '3×4 cm · 4 Slides',
    name: 'Custom Photo Diary (3×4 cm · 4 Slides)',
    description: 'Without photo · 4 photo slides (30 × 40 mm).',
    price: 180.00,
    model: 'Sliding Photo Album/full_a30x40n4.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a30x40n4.3mf',
    thumbnail_url: './thumbnails/sliding-album-30x40-4.png',
    color_labels: { '1': 'Inner Pages', '2': 'Spine', '3': 'Cover' }
  },
  {
    id: 'sliding-album-30x40-5',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '3×4 cm',
    variant_slides: '5 Slides',
    variant_label: '3×4 cm · 5 Slides',
    name: 'Custom Photo Diary (3×4 cm · 5 Slides)',
    description: 'Without photo · 5 photo slides (30 × 40 mm).',
    price: 200.00,
    model: 'Sliding Photo Album/full_a30x40n5_magnet.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a30x40n5_magnet.3mf',
    thumbnail_url: './thumbnails/sliding-album-30x40-5.png',
    color_labels: { '1': 'Inner Pages', '2': 'Cover', '3': 'Spine' }
  },
  {
    id: 'sliding-album-30x40-6',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '3×4 cm',
    variant_slides: '6 Slides',
    variant_label: '3×4 cm · 6 Slides',
    name: 'Custom Photo Diary (3×4 cm · 6 Slides)',
    description: 'Without photo · 6 photo slides (30 × 40 mm).',
    price: 220.00,
    model: 'Sliding Photo Album/full_a30x40.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a30x40.3mf',
    thumbnail_url: './thumbnails/sliding-album-30x40-6.png',
    color_labels: { '1': 'Inner Pages', '2': 'Spine', '3': 'Cover' }
  },
  {
    id: 'sliding-album-40x60-5',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '4×6 cm',
    variant_slides: '5 Slides',
    variant_label: '4×6 cm · 5 Slides',
    name: 'Custom Photo Diary (4×6 cm · 5 Slides)',
    description: 'Without photo · 5 photo slides (40 × 60 mm).',
    price: 220.00,
    model: 'Sliding Photo Album/Full_a40x60n5.3mf',
    model_url: '/products/Sliding%20Photo%20Album/Full_a40x60n5.3mf',
    thumbnail_url: './thumbnails/sliding-album-40x60-5.png',
    color_labels: { '1': 'Inner Pages', '2': 'Spine', '3': 'Cover' }
  },
  {
    id: 'sliding-album-40x60-6',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '4×6 cm',
    variant_slides: '6 Slides',
    variant_label: '4×6 cm · 6 Slides',
    name: 'Custom Photo Diary (4×6 cm · 6 Slides)',
    description: 'Without photo · 6 photo slides (40 × 60 mm).',
    price: 240.00,
    model: 'Sliding Photo Album/full_a40x60n6.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a40x60n6.3mf',
    thumbnail_url: './thumbnails/sliding-album-40x60-6.png',
    color_labels: { '1': 'Inner Pages', '2': 'Cover & Spine' }
  },
  {
    id: 'sliding-album-40x60-10',
    category: 'Photo Diary',
    group_id: 'custom-photo-diary',
    group_name: 'Custom Photo Diary',
    group_desc: 'Without photo · choose size & number of photo slides.',
    variant_size: '4×6 cm',
    variant_slides: '10 Slides',
    variant_label: '4×6 cm · 10 Slides',
    name: 'Custom Photo Diary (4×6 cm · 10 Slides)',
    description: 'Without photo · 10 photo slides (40 × 60 mm).',
    price: 480.00,
    model: 'Sliding Photo Album/full_a40x60n10.3mf',
    model_url: '/products/Sliding%20Photo%20Album/full_a40x60n10.3mf',
    thumbnail_url: './thumbnails/sliding-album-40x60-10.png',
    color_labels: { '1': 'Inner Pages', '2': 'Cover & Spine' }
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
  iconColor: '#ffe600',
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

export function findNearestFilamentHex(hex) {
  const h = (hex || '').replace('#', '');
  if (h.length < 6) return FILAMENTS[0].hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  let best = FILAMENTS[0].hex;
  let bestDist = Infinity;
  for (const f of FILAMENTS) {
    const fh = f.hex.replace('#', '');
    const fr = parseInt(fh.slice(0, 2), 16);
    const fg = parseInt(fh.slice(2, 4), 16);
    const fb = parseInt(fh.slice(4, 6), 16);
    const d = (r - fr) ** 2 + (g - fg) ** 2 + (b - fb) ** 2;
    if (d < bestDist) { bestDist = d; best = f.hex; }
  }
  return best;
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
