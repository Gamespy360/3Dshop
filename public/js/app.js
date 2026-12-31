import {
  DEFAULT_STATE,
  FALLBACK_PRICING,
  FALLBACK_PRODUCTS,
  FILAMENTS,
  FONTS,
  ICONS,
  SHAPES,
  findFilamentName,
  findNearestFilamentHex,
  getFontDef,
  getIconDef
} from './config.js';
import {
  bytesToBase64,
  computeLayout,
  generateKeychainParts,
  loadIconImage,
  meshToBinarySTL,
  preloadIcons
} from './mesh.js';
import { parseSTL } from './stl_loader.js';
import { parse3MF } from './threemf_loader.js';
import { KeychainViewer3D } from './viewer3d.js';

let activeView = 'home'; // 'home' | 'product' | 'keychains'
let activeCategory = 'All';
let state = structuredClone(DEFAULT_STATE);
let pricingCfg = structuredClone(FALLBACK_PRICING);
let products = structuredClone(FALLBACK_PRODUCTS);
let selectedProductId = products[0]?.id || '';
const productPartColors = new Map();
const selectedProductPieces = new Map(); // prodId -> 'all' | item.id
const modelCache = new Map();
let productLoadSeq = 0;

let latestGenerated = null;
let latestProductModel = null;
let rebuildTimer = null;

const $ = id => document.getElementById(id);
const viewer = new KeychainViewer3D($('viewerCanvas'));
viewer.isLight = false;

function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = `toast${isErr ? ' err' : ''}`;
  el.textContent = msg;
  $('toastRoot').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 180ms'; setTimeout(() => el.remove(), 200); }, 2400);
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getSelectedProduct() {
  return products.find(p => p.id === selectedProductId) || products[0] || null;
}

function getProductKey(prod) {
  if (!prod) return '';
  return prod.group_id || prod.id;
}

function parseSizeOrder(sz) {
  const nums = String(sz || '').match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return [9999, 9999];
  const a = Number(nums[0]) || 0;
  const b = Number(nums[1] ?? nums[0]) || 0;
  return [a * b, a];
}

function parseSlideNum(sl) {
  const m = String(sl || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : 9999;
}

function getProductGroup(prod) {
  if (!prod) return [];
  if (!prod.group_id) return [prod];
  return products.filter(p => p.group_id === prod.group_id);
}

function getGroupedCatalogCards(list) {
  const groups = new Map();
  for (const p of list) {
    const key = getProductKey(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  return Array.from(groups.values()).map(variants => {
    const sorted = variants.slice().sort((a, b) => {
      const sa = parseSizeOrder(a.variant_size);
      const sb = parseSizeOrder(b.variant_size);
      if (sa[0] !== sb[0]) return sa[0] - sb[0];
      if (sa[1] !== sb[1]) return sa[1] - sb[1];
      return parseSlideNum(a.variant_slides) - parseSlideNum(b.variant_slides);
    });
    const first = sorted[0];
    const prices = sorted.map(v => Number(v.price || 0));
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const cheapest = sorted.find(v => Number(v.price || 0) === minPrice) || first;
    const isGroup = sorted.length > 1;
    return {
      isGroup,
      variants: sorted,
      defaultProduct: isGroup ? cheapest : first,
      name: isGroup ? (first.group_name || first.name) : first.name,
      description: isGroup ? (first.group_desc || first.description) : first.description,
      category: first.category,
      thumbnail_url: first.thumbnail_url || `/api/products/${encodeURIComponent(first.id)}/thumb`,
      badge: isGroup ? `${sorted.length} options` : (first.badge || ''),
      price_note: isGroup ? '' : (first.price_note || ''),
      minPrice,
      maxPrice,
      highlight: !isGroup && Boolean(first.highlight)
    };
  });
}

function getProductDisplayName(prod) {
  if (!prod) return '';
  return prod.group_name || prod.name;
}

function getProductVariantOrPieceLabel(prod, disp) {
  if (!prod) return '';
  const parts = [];
  if (prod.variant_label) parts.push(prod.variant_label);
  if (disp?.pieceLabel) parts.push(disp.pieceLabel);
  return parts.join(' · ');
}

function getSelectedPiece(prod, model) {
  if (!prod || !prod.selectable_items || !model || !Array.isArray(model.items) || model.items.length < 2) {
    return null;
  }
  const pid = selectedProductPieces.get(prod.id) || 'all';
  if (pid === 'all') return null;
  return model.items.find(it => it.id === pid) || null;
}

function getActiveProductDisplay(prod, model) {
  if (!model) return null;
  const piece = getSelectedPiece(prod, model);
  if (piece) {
    return {
      parts: piece.parts,
      dimensions_mm: piece.dimensions_mm,
      pieceLabel: piece.label,
      pieceCount: 1
    };
  }
  const isSelectableSet = Boolean(prod?.selectable_items && model.items && model.items.length > 1);
  return {
    parts: model.parts,
    dimensions_mm: model.dimensions_mm,
    pieceLabel: isSelectableSet ? `All ${model.items.length} Pieces` : '',
    pieceCount: isSelectableSet ? model.items.length : 1
  };
}

function isSlotLocked(prod, slot) {
  if (!prod || !Array.isArray(prod.locked_slots)) return false;
  return prod.locked_slots.map(String).includes(String(slot));
}

function getSelectedProductColorMap(prod, model) {
  if (!prod || !model) return {};
  const key = getProductKey(prod);
  let map = productPartColors.get(key);
  if (!map) {
    map = {};
    productPartColors.set(key, map);
  }
  for (const part of model.parts) {
    if (!map[part.key]) {
      map[part.key] = findNearestFilamentHex(part.defaultColor);
    }
  }
  return map;
}

function calcPrice() {
  const c = pricingCfg;
  const cur = c.currency_symbol || 'Tk ';
  let unit = 0;

  if (activeView === 'product') {
    const prod = getSelectedProduct();
    unit = Number(prod?.price || 0);
    if (prod && prod.selectable_items && latestProductModel && latestProductModel.items?.length > 1) {
      const piece = getSelectedPiece(prod, latestProductModel);
      if (!piece) unit *= latestProductModel.items.length;
    }
  } else {
    unit = Number(c.base_keychain || 7.5);
    if (state.icon !== 'none') unit += Number(c.icon_addon || 0);
    if (state.rimEnabled) unit += Number(c.border_addon || 0);
  }

  let discount = 0;
  const tiers = (c.bulk_discounts || []).slice().sort((a, b) => b.min_qty - a.min_qty);
  for (const t of tiers) {
    if (state.qty >= t.min_qty) { discount = Number(t.discount || 0); break; }
  }
  const finalUnit = Math.max(0, +(unit * (1 - discount)).toFixed(2));
  return { currency: cur, unitPrice: finalUnit, totalPrice: +(finalUnit * state.qty).toFixed(2), discount };
}

function buildKeychainColorsMeta() {
  return {
    Base: { used: true, name: findFilamentName(state.baseColor), hex: state.baseColor, file: 'base.stl' },
    Text: { used: true, name: findFilamentName(state.textColor), hex: state.textColor, file: 'text.stl' },
    Icon: { used: state.icon !== 'none', name: findFilamentName(state.iconColor), hex: state.iconColor, file: 'icon.stl' },
    Border: { used: Boolean(state.rimEnabled), name: findFilamentName(state.rimColor), hex: state.rimColor, file: 'rim.stl' }
  };
}

async function connectServer() {
  try {
    const [cfgRes, prodRes] = await Promise.all([
      fetch('/api/config', { cache: 'no-store' }),
      fetch('/api/products', { cache: 'no-store' })
    ]);
    if (cfgRes.ok) {
      pricingCfg = await cfgRes.json();
    }
    if (prodRes.ok) {
      const data = await prodRes.json();
      if (Array.isArray(data.products) && data.products.length) {
        products = data.products.filter(p => p.exists !== false);
        if (products.length && !products.some(p => p.id === selectedProductId)) {
          selectedProductId = products[0].id;
        }
      }
    }
  } catch { /* fallback defaults stay active */ }
  renderQtyOptions();
  renderCategoryTabs();
  renderProductsGrid();
  updateReadouts();
}

function getCategories() {
  const seen = [];
  for (const p of products) {
    const cat = p.category || 'Other';
    if (!seen.includes(cat)) seen.push(cat);
  }
  seen.sort((a, b) => a.localeCompare(b));
  return ['All', ...seen];
}

function getVisibleProducts() {
  if (activeCategory === 'All') return products;
  return products.filter(p => (p.category || 'Other') === activeCategory);
}

function renderCategoryTabs() {
  const cats = getCategories();
  if (!cats.includes(activeCategory)) activeCategory = 'All';
  $('categoryTabs').innerHTML = cats.map(c =>
    `<button type="button" data-category="${escapeHtml(c)}" class="cat-tab ${c === activeCategory ? 'active' : ''}">${escapeHtml(c)}</button>`
  ).join('');
}

function renderQtyOptions() {
  const sel = $('qtySelect');
  const prev = String(state.qty);
  const tiers = pricingCfg.bulk_discounts || [];
  sel.innerHTML = [1, 2, 5, 10, 25].map(q => {
    const match = tiers.slice().sort((a, b) => b.min_qty - a.min_qty).find(d => q >= d.min_qty);
    return `<option value="${q}">${q}${match ? ` (−${Math.round(match.discount * 100)}%)` : ''}</option>`;
  }).join('');
  sel.value = prev;
}

function renderProductsGrid() {
  const cur = pricingCfg.currency_symbol || 'Tk ';
  const list = getGroupedCatalogCards(getVisibleProducts());
  if (!list.length) {
    $('productGrid').innerHTML = `<div class="empty-products">No 3D printed products in this category yet.</div>`;
    return;
  }
  $('productGrid').innerHTML = list.map(g => {
    const p = g.defaultProduct;
    const isLineThumb = p.id === 'quran-bookmark';
    const priceHtml = (g.isGroup && g.minPrice < g.maxPrice)
      ? `<span class="shop-card-price"><span class="shop-price-from">From </span>${escapeHtml(cur)}${g.minPrice.toFixed(0)}</span>`
      : `<span class="shop-card-price">${escapeHtml(cur)}${g.minPrice.toFixed(0)}</span>`;
    return `
      <button type="button" data-product="${escapeHtml(p.id)}" class="shop-card ${g.highlight ? 'highlight' : ''}">
        <div class="shop-thumb-wrap ${isLineThumb ? 'light-thumb' : ''}">
          <img src="${escapeHtml(g.thumbnail_url)}" alt="${escapeHtml(g.name)}" class="shop-thumb ${isLineThumb ? 'contain' : ''}" loading="lazy" />
          ${g.badge ? `<span class="shop-thumb-badge">${escapeHtml(g.badge)}</span>` : ''}
        </div>
        <div class="shop-card-info">
          ${g.category ? `<span class="product-cat">${escapeHtml(g.category)}</span>` : ''}
          <div class="shop-card-title">${escapeHtml(g.name)}</div>
          ${g.description ? `<div class="shop-card-desc">${escapeHtml(g.description)}</div>` : ''}
          <div class="shop-card-foot">
            <div>
              ${priceHtml}
              ${g.price_note ? `<span class="shop-card-note">${escapeHtml(g.price_note)}</span>` : ''}
            </div>
            <span class="shop-card-cta">3D View →</span>
          </div>
        </div>
      </button>`;
  }).join('');
}

function renderVariantPicker() {
  const picker = $('variantPicker');
  if (!picker) return;
  const prod = getSelectedProduct();
  const group = getProductGroup(prod);
  if (!prod || group.length < 2) {
    picker.classList.add('hidden');
    picker.innerHTML = '';
    return;
  }
  const cur = pricingCfg.currency_symbol || 'Tk ';
  const sizes = [...new Set(group.map(v => v.variant_size || '').filter(Boolean))].sort((a, b) => {
    const sa = parseSizeOrder(a);
    const sb = parseSizeOrder(b);
    if (sa[0] !== sb[0]) return sa[0] - sb[0];
    return sa[1] - sb[1];
  });
  const activeSize = sizes.length ? (prod.variant_size || sizes[0]) : '';
  const sizeVariants = (sizes.length ? group.filter(v => (v.variant_size || '') === activeSize) : group)
    .slice()
    .sort((a, b) => parseSlideNum(a.variant_slides) - parseSlideNum(b.variant_slides));

  const sizeHtml = sizes.length ? `
    <div class="variant-row">
      <span class="field-label"><span>Size</span><span class="field-hint">${escapeHtml(activeSize)}</span></span>
      <div class="piece-tabs">
        ${sizes.map(sz => `<button type="button" data-variant-size="${escapeHtml(sz)}" class="piece-tab ${sz === activeSize ? 'active' : ''}">${escapeHtml(sz)}</button>`).join('')}
      </div>
    </div>` : '';

  const slideHtml = `
    <div class="variant-row">
      <span class="field-label"><span>Photo Slides</span><span class="field-hint">${escapeHtml(prod.variant_slides || '')} · ${escapeHtml(cur)}${Number(prod.price || 0).toFixed(0)}</span></span>
      <div class="piece-tabs">
        ${sizeVariants.map(v => `<button type="button" data-variant-id="${escapeHtml(v.id)}" class="piece-tab ${v.id === prod.id ? 'active' : ''}">${escapeHtml(v.variant_slides || v.variant_label || v.name)}</button>`).join('')}
      </div>
    </div>`;

  picker.innerHTML = sizeHtml + slideHtml;
  picker.classList.remove('hidden');
}

function renderPiecePicker() {
  const picker = $('piecePicker');
  const prod = getSelectedProduct();
  const model = latestProductModel;
  if (!prod || !prod.selectable_items || !model || !Array.isArray(model.items) || model.items.length < 2) {
    picker.classList.add('hidden');
    return;
  }
  const activePieceId = selectedProductPieces.get(prod.id) || 'all';
  picker.classList.remove('hidden');
  $('pieceTabs').innerHTML = [
    `<button type="button" data-piece="all" class="piece-tab ${activePieceId === 'all' ? 'active' : ''}">All ${model.items.length} Pieces</button>`,
    ...model.items.map(it =>
      `<button type="button" data-piece="${escapeHtml(it.id)}" class="piece-tab ${activePieceId === it.id ? 'active' : ''}">${escapeHtml(it.label)}</button>`
    )
  ].join('');
}

function renderProductColorPickers() {
  renderVariantPicker();
  renderPiecePicker();
  const root = $('productColorPickers');
  const prod = getSelectedProduct();
  const model = latestProductModel;
  if (!prod || !model || !model.parts.length) {
    root.innerHTML = `<div class="field-hint">Loading colors from 3D model…</div>`;
    return;
  }
  const colorMap = getSelectedProductColorMap(prod, model);
  root.innerHTML = model.parts.map(part => {
    const selectedHex = (colorMap[part.key] || findNearestFilamentHex(part.defaultColor)).toLowerCase();
    const locked = isSlotLocked(prod, part.slot);
    if (locked) {
      return `
        <div class="field" data-color-group="${escapeHtml(part.key)}" data-locked="true">
          <span class="field-label">
            <span>${escapeHtml(part.label)}</span>
            <span class="field-hint">Fixed</span>
          </span>
          <div class="locked-color-pill">
            <span class="color-dot-inline" style="background:${selectedHex}"></span>
            <span>${escapeHtml(findFilamentName(selectedHex))} (cannot be changed)</span>
          </div>
        </div>`;
    }
    return `
      <div class="field" data-color-group="${escapeHtml(part.key)}" data-locked="false">
        <span class="field-label">
          <span>${escapeHtml(part.label)}</span>
          <span class="field-hint">${escapeHtml(findFilamentName(selectedHex))}</span>
        </span>
        <div class="swatch-row">
          ${FILAMENTS.map(f => `<button type="button" class="swatch ${f.hex.toLowerCase() === selectedHex ? 'active' : ''}" data-pkey="${escapeHtml(part.key)}" data-slot="${escapeHtml(part.slot)}" data-hex="${f.hex}" title="${escapeHtml(f.name)}" aria-label="${escapeHtml(part.label)} ${escapeHtml(f.name)}" style="background:${f.hex}"></button>`).join('')}
        </div>
      </div>`;
  }).join('');
}

async function ensureFontLoaded(fontId) {
  if (!document.fonts || !document.fonts.load) return;
  const f = getFontDef(fontId);
  try {
    await document.fonts.load(`${f.weight} 48px ${f.css}`, state.name || 'MAYA');
  } catch { /* fallback gracefully */ }
}

function preloadAllFonts() {
  const fontJob = (document.fonts && document.fonts.load)
    ? Promise.all(FONTS.map(f => document.fonts.load(`${f.weight} 32px ${f.css}`, 'Abc').catch(() => null)))
        .then(() => ensureFontLoaded(state.font))
    : Promise.resolve();
  Promise.all([fontJob, preloadIcons(ICONS)]).then(() => {
    if (activeView === 'keychains') rebuildMesh();
  });
}

function renderStaticGrids() {
  $('fontGrid').innerHTML = FONTS.map(f => `
    <button type="button" data-font="${f.id}" class="opt-btn ${state.font === f.id ? 'active' : ''}">
      <span style="font-family:${f.css};font-weight:${f.weight};font-size:1.1rem;line-height:1.15;">Abc</span>
      <span>${f.label}</span>
    </button>`).join('');
  $('fontGrid').addEventListener('click', async e => {
    const b = e.target.closest('[data-font]');
    if (!b) return;
    state.font = b.dataset.font;
    syncUI();
    await ensureFontLoaded(state.font);
    scheduleRebuild(true);
  });

  $('iconGrid').innerHTML = ICONS.map(ic => {
    const inner = ic.src
      ? `<span class="icon-mask" style="--icon-url:url('${ic.src}')" aria-hidden="true"></span>`
      : `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 18L18 6" stroke="currentColor" stroke-width="2"/></svg>`;
    return `
      <button type="button" data-icon="${ic.id}" class="opt-btn ${state.icon === ic.id ? 'active' : ''}">
        ${inner}
        <span style="font-size:0.72rem;">${ic.label}</span>
      </button>`;
  }).join('');
  $('iconGrid').addEventListener('click', async e => {
    const b = e.target.closest('[data-icon]');
    if (!b) return;
    state.icon = b.dataset.icon;
    syncUI();
    await loadIconImage(getIconDef(state.icon));
    scheduleRebuild(true);
  });

  $('shapeGrid').innerHTML = SHAPES.map(sh => `
    <button type="button" data-shape="${sh.id}" class="opt-btn ${state.shape === sh.id ? 'active' : ''}">${sh.label}</button>`).join('');
  $('shapeGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-shape]');
    if (!b) return;
    state.shape = b.dataset.shape;
    syncUI();
    scheduleRebuild(true);
  });

  $('categoryTabs').addEventListener('click', e => {
    const b = e.target.closest('[data-category]');
    if (!b) return;
    activeCategory = b.dataset.category;
    renderCategoryTabs();
    renderProductsGrid();
  });

  $('productGrid').addEventListener('click', async e => {
    const b = e.target.closest('[data-product]');
    if (!b) return;
    const prod = products.find(p => p.id === b.dataset.product);
    if (!prod) return;
    selectedProductId = prod.id;
    state.qty = 1;
    $('qtySelect').value = '1';
    await openView('product');
  });

  $('variantPicker').addEventListener('click', async e => {
    const prod = getSelectedProduct();
    if (!prod) return;
    const group = getProductGroup(prod);
    if (group.length < 2) return;

    let target = null;
    const sizeBtn = e.target.closest('[data-variant-size]');
    const idBtn = e.target.closest('[data-variant-id]');
    if (sizeBtn) {
      const nextSize = sizeBtn.dataset.variantSize;
      const candidates = group
        .filter(v => (v.variant_size || '') === nextSize)
        .sort((a, b) => parseSlideNum(a.variant_slides) - parseSlideNum(b.variant_slides));
      if (!candidates.length) return;
      const curSlides = parseSlideNum(prod.variant_slides);
      target = candidates.find(v => parseSlideNum(v.variant_slides) === curSlides) || candidates.reduce((best, v) => {
        return Math.abs(parseSlideNum(v.variant_slides) - curSlides) < Math.abs(parseSlideNum(best.variant_slides) - curSlides) ? v : best;
      }, candidates[0]);
    } else if (idBtn) {
      target = group.find(v => v.id === idBtn.dataset.variantId) || null;
    }
    if (!target || target.id === selectedProductId) return;
    selectedProductId = target.id;
    syncUI();
    updateReadouts();
    await loadSelectedProduct3D(true);
  });

  $('pieceTabs').addEventListener('click', e => {
    const b = e.target.closest('[data-piece]');
    if (!b) return;
    const prod = getSelectedProduct();
    if (!prod || !latestProductModel) return;
    selectedProductPieces.set(prod.id, b.dataset.piece);
    const disp = getActiveProductDisplay(prod, latestProductModel);
    const colorMap = getSelectedProductColorMap(prod, latestProductModel);
    const viewParts = disp.parts.map(p => ({ ...p, color: colorMap[p.key] }));
    viewer.setMultiPartMesh(viewParts, disp.dimensions_mm, { refit: true });
    renderPiecePicker();
    updateReadouts();
  });

  $('productColorPickers').addEventListener('click', e => {
    const b = e.target.closest('[data-pkey][data-hex]');
    if (!b) return;
    const prod = getSelectedProduct();
    if (!prod || !latestProductModel) return;
    if (isSlotLocked(prod, b.dataset.slot)) return;
    const colorMap = getSelectedProductColorMap(prod, latestProductModel);
    colorMap[b.dataset.pkey] = b.dataset.hex;
    viewer.updatePartColor(b.dataset.pkey, b.dataset.hex);
    renderProductColorPickers();
    updateReadouts();
  });

  [
    ['swatchesBase', 'baseColor'],
    ['swatchesText', 'textColor'],
    ['swatchesIcon', 'iconColor'],
    ['swatchesRim', 'rimColor']
  ].forEach(([gridId, key]) => {
    const el = $(gridId);
    el.innerHTML = FILAMENTS.map(f => `<button type="button" class="swatch" data-hex="${f.hex}" title="${f.name}" aria-label="${f.name}" style="background:${f.hex}"></button>`).join('');
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-hex]');
      if (!b) return;
      state[key] = b.dataset.hex;
      syncUI();
      scheduleRebuild(false);
    });
  });

  renderQtyOptions();
  renderCategoryTabs();
  renderProductsGrid();
}

function syncUI() {
  document.querySelectorAll('[data-nav]').forEach(btn => {
    const isHomeNav = btn.dataset.nav === 'home' && (activeView === 'home' || activeView === 'product');
    const isKeyNav = btn.dataset.nav === 'keychains' && activeView === 'keychains';
    btn.classList.toggle('active', isHomeNav || isKeyNav);
  });

  $('shopHome').classList.toggle('hidden', activeView !== 'home');
  $('customizerView').classList.toggle('hidden', activeView === 'home');
  $('backToShopBar').classList.toggle('hidden', activeView !== 'product');
  $('keychainSection').classList.toggle('hidden', activeView !== 'keychains');
  $('productDetailSection').classList.toggle('hidden', activeView !== 'product');
  $('orderStepNum').textContent = activeView === 'keychains' ? '3' : '2';

  if (activeView === 'home') {
    $('bottomBar').classList.add('hidden-bar');
  } else {
    $('bottomBar').classList.remove('hidden-bar');
  }

  const prod = getSelectedProduct();
  if (prod) {
    const cur = pricingCfg.currency_symbol || 'Tk ';
    $('detailTitle').textContent = getProductDisplayName(prod);
    $('detailPrice').textContent = `${cur}${Number(prod.price || 0).toFixed(0)}${prod.price_note ? ` ${prod.price_note}` : ''}`;
    $('detailDesc').textContent = prod.description || prod.group_desc || '';
  }
  renderVariantPicker();

  const hasIcon = state.icon !== 'none';
  $('iconPosField').classList.toggle('hidden', !hasIcon);
  $('iconColorField').classList.toggle('hidden', !hasIcon);
  $('rimColorField').classList.toggle('hidden', !state.rimEnabled);
  $('borderToggle').checked = Boolean(state.rimEnabled);

  $('textSizeSlider').value = String(state.fontSize);
  $('textSizeVal').textContent = `${Number(state.fontSize).toFixed(1)} mm`;

  document.querySelectorAll('[data-font]').forEach(b => b.classList.toggle('active', b.dataset.font === state.font));
  document.querySelectorAll('[data-icon]').forEach(b => b.classList.toggle('active', b.dataset.icon === state.icon));
  document.querySelectorAll('[data-ipos]').forEach(b => b.classList.toggle('active', b.dataset.ipos === state.iconPos));
  document.querySelectorAll('[data-shape]').forEach(b => b.classList.toggle('active', b.dataset.shape === state.shape));
  $('roundnessSlider').value = String(state.roundness);
  $('roundnessVal').textContent = `${state.roundness}%`;
  document.querySelectorAll('[data-hpos]').forEach(b => b.classList.toggle('active', b.dataset.hpos === state.holePos));

  $('lblColorBase').textContent = findFilamentName(state.baseColor);
  $('lblColorText').textContent = findFilamentName(state.textColor);
  $('lblColorIcon').textContent = findFilamentName(state.iconColor);
  $('lblColorRim').textContent = findFilamentName(state.rimColor);
  [
    ['swatchesBase', state.baseColor],
    ['swatchesText', state.textColor],
    ['swatchesIcon', state.iconColor],
    ['swatchesRim', state.rimColor]
  ].forEach(([id, val]) => {
    $(id).querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.hex.toLowerCase() === val.toLowerCase()));
  });
}

async function openView(nextView) {
  activeView = nextView;
  syncUI();
  updateReadouts();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (activeView === 'product') {
    requestAnimationFrame(() => viewer.resize());
    await loadSelectedProduct3D(true);
    document.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('active', b.dataset.cam === 'iso'));
  } else if (activeView === 'keychains') {
    requestAnimationFrame(() => {
      viewer.resize();
      viewer.setCameraPreset('iso');
      rebuildMesh();
    });
    document.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('active', b.dataset.cam === 'iso'));
  }
}

function scheduleRebuild(immediate = false) {
  updateReadouts();
  if (activeView !== 'keychains') return;
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuildMesh(), immediate ? 30 : 120);
}

function rebuildMesh() {
  if (activeView !== 'keychains') return;
  $('stageBusy').classList.add('show');
  requestAnimationFrame(() => {
    try {
      const gen = generateKeychainParts(state, { highRes: false });
      latestGenerated = gen;
      viewer.setScene(gen, state, { color: '#cbd5e1' });
      viewer.fitCamera();
      viewer.render();
      updateReadouts(gen);
    } catch (err) {
      console.error(err);
      toast('Try shorter text.', true);
    } finally {
      $('stageBusy').classList.remove('show');
    }
  });
}

async function loadSelectedProduct3D(refit = true) {
  const prod = getSelectedProduct();
  if (!prod) {
    latestProductModel = null;
    renderProductColorPickers();
    updateReadouts();
    return;
  }
  const seq = ++productLoadSeq;
  const modelName = prod.filename || prod.model || prod.stl || '';
  const url = prod.model_url || prod.stl_url || `/products/${encodeURIComponent(prod.model || prod.stl || '')}`;
  const busyEl = $('stageBusy');
  busyEl.textContent = 'Loading 3D…';
  busyEl.classList.add('show');
  try {
    let parsed = modelCache.get(url);
    if (!parsed) {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load 3D product file.');
      const buf = await res.arrayBuffer();
      if (seq !== productLoadSeq) return;
      if (modelName.toLowerCase().endsWith('.3mf')) {
        parsed = await parse3MF(buf, prod.color_labels || {}, prod.item_labels || {}, prod.item_order || []);
      } else {
        const stl = parseSTL(buf);
        parsed = {
          dimensions_mm: stl.dimensions_mm,
          items: [],
          parts: [{
            key: 'slot_1',
            slot: 1,
            label: (prod.color_labels && prod.color_labels['1']) || 'Product Color',
            defaultColor: prod.default_color || FILAMENTS[0].hex,
            positions: stl.positions
          }]
        };
      }
      modelCache.set(url, parsed);
    }
    if (seq !== productLoadSeq) return;
    latestProductModel = parsed;
    const colorMap = getSelectedProductColorMap(prod, parsed);
    const disp = getActiveProductDisplay(prod, parsed);
    const viewParts = disp.parts.map(p => ({ ...p, color: colorMap[p.key] }));
    if (activeView === 'product') {
      viewer.setMultiPartMesh(viewParts, disp.dimensions_mm, { refit });
    }
    renderProductColorPickers();
    updateReadouts();
  } catch (err) {
    if (seq !== productLoadSeq) return;
    console.error(err);
    toast(err.message || 'Could not load 3D preview.', true);
  } finally {
    if (seq === productLoadSeq) {
      busyEl.textContent = 'Updating…';
      busyEl.classList.remove('show');
    }
  }
}

function updateReadouts(gen = latestGenerated) {
  const p = calcPrice();

  if (activeView === 'product') {
    const prod = getSelectedProduct();
    const model = latestProductModel;
    const disp = getActiveProductDisplay(prod, model);
    const dims = disp?.dimensions_mm || prod?.dimensions_mm || {};
    const dimLabel = (dims.width && dims.depth && dims.height)
      ? `${Number(dims.width).toFixed(0)} × ${Number(dims.depth).toFixed(0)} × ${Number(dims.height).toFixed(0)} mm`
      : '—';
    $('dimChip').textContent = dimLabel;
    $('sumItemLabel').textContent = 'Product';
    const dispName = prod ? getProductDisplayName(prod) : '';
    const varLabel = prod ? getProductVariantOrPieceLabel(prod, disp) : '';
    $('sumItem').textContent = prod ? (varLabel ? `${dispName} — ${varLabel}` : dispName) : '—';
    if (prod && model && model.parts.length) {
      const colorMap = getSelectedProductColorMap(prod, model);
      $('sumColors').innerHTML = model.parts.map(part => {
        const hex = colorMap[part.key] || findNearestFilamentHex(part.defaultColor);
        return `<span class="color-dot-inline" style="background:${hex}"></span>${escapeHtml(part.label)}: ${escapeHtml(findFilamentName(hex))}`;
      }).join(' · ');
    } else {
      $('sumColors').textContent = '—';
    }
    $('sumUnit').textContent = state.qty > 1 ? `(${p.currency}${p.unitPrice.toFixed(2)} ea)` : (prod?.price_note && !varLabel ? `(${prod.price_note})` : '');
    $('sumTotal').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
    $('bbPrice').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
    $('bbMeta').textContent = prod ? (varLabel ? `${dispName} · ${varLabel}` : dispName) : '3D print';
    return;
  }

  const L = gen ? gen.layout : computeLayout(state);
  $('nameLen').textContent = String(state.name.length);
  $('dimChip').textContent = `${L.totalW.toFixed(0)} × ${L.totalH.toFixed(0)} mm`;
  $('iconPriceHint').textContent = pricingCfg.icon_addon > 0 ? `+${p.currency}${Number(pricingCfg.icon_addon).toFixed(2)}` : 'optional';
  $('borderPriceHint').textContent = pricingCfg.border_addon > 0 ? `raised rim · +${p.currency}${Number(pricingCfg.border_addon).toFixed(2)}` : 'raised rim · free';

  const colorParts = [
    `<span class="color-dot-inline" style="background:${state.baseColor}"></span>${findFilamentName(state.baseColor)}`,
    `<span class="color-dot-inline" style="background:${state.textColor}"></span>${findFilamentName(state.textColor)}`
  ];
  if (state.icon !== 'none') colorParts.push(`<span class="color-dot-inline" style="background:${state.iconColor}"></span>${findFilamentName(state.iconColor)}`);
  if (state.rimEnabled) colorParts.push(`<span class="color-dot-inline" style="background:${state.rimColor}"></span>${findFilamentName(state.rimColor)}`);
  $('sumItemLabel').textContent = 'Item';
  $('sumItem').textContent = `Custom Keychain (${(state.name || 'MAYA').trim() || 'MAYA'})`;
  $('sumColors').innerHTML = colorParts.join(' · ');
  $('sumUnit').textContent = state.qty > 1 ? `(${p.currency}${p.unitPrice.toFixed(2)} ea)` : '';
  $('sumTotal').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
  $('bbPrice').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
  $('bbMeta').textContent = `${L.totalW.toFixed(0)}×${L.totalH.toFixed(0)} mm`;
}

function buildKeychainExportPackage(customerInfo) {
  const highGen = generateKeychainParts(state, { highRes: true });
  const L = highGen.layout;
  const p = calcPrice();

  const stlBytes = {};
  if (highGen.parts.base.length) stlBytes['base.stl'] = meshToBinarySTL(highGen.parts.base, `THE 3D SHOP Base ${L.nameStr}`);
  if (highGen.parts.text.length) stlBytes['text.stl'] = meshToBinarySTL(highGen.parts.text, `THE 3D SHOP Text ${L.nameStr}`);
  if (highGen.parts.icon.length) stlBytes['icon.stl'] = meshToBinarySTL(highGen.parts.icon, `THE 3D SHOP Icon ${state.icon}`);
  if (highGen.parts.rim.length) stlBytes['rim.stl'] = meshToBinarySTL(highGen.parts.rim, `THE 3D SHOP Border ${L.nameStr}`);
  if (highGen.parts.combined_all.length) stlBytes['combined_all.stl'] = meshToBinarySTL(highGen.parts.combined_all, `THE 3D SHOP Combined ${L.nameStr}`);

  return {
    stlBytes,
    previewPng: viewer.capturePNG(),
    payload: {
      order_type: 'keychain',
      customer: customerInfo,
      design: {
        name: state.name,
        font: state.font,
        font_label: getFontDef(state.font).label,
        fontSize: state.fontSize,
        baseThick: L.baseThick,
        raiseHeight: state.raiseHeight,
        rimEnabled: Boolean(state.rimEnabled),
        icon: state.icon,
        iconPos: state.iconPos,
        iconSize: +L.iconH.toFixed(2),
        iconGap: +L.iconGap.toFixed(2),
        shape: state.shape,
        roundness: state.roundness,
        holePos: state.holePos,
        qty: state.qty,
        nfc: { enabled: false }
      },
      dimensions_mm: { width: L.totalW, height: L.totalH, depth: L.totalZ },
      colors: buildKeychainColorsMeta(),
      pricing: { currency: p.currency, unit_price: p.unitPrice, total_price: p.totalPrice, placeholder: true }
    }
  };
}

function buildProductOrderPayload(customerInfo) {
  const prod = getSelectedProduct();
  if (!prod) throw new Error('Please choose a product first.');
  const modelName = prod.model || prod.stl || '';
  const model = latestProductModel;
  const disp = getActiveProductDisplay(prod, model);
  const p = calcPrice();
  const dims = disp?.dimensions_mm || prod.dimensions_mm || { width: 0, depth: 0, height: 0 };

  const colors = {};
  if (model && model.parts.length) {
    const colorMap = getSelectedProductColorMap(prod, model);
    for (const part of model.parts) {
      const hex = colorMap[part.key] || findNearestFilamentHex(part.defaultColor);
      colors[part.label] = { used: true, name: findFilamentName(hex), hex, file: modelName };
    }
  } else {
    colors.Product = { used: true, name: findFilamentName(FILAMENTS[0].hex), hex: FILAMENTS[0].hex, file: modelName };
  }

  return {
    order_type: 'product',
    customer: customerInfo,
    product: {
      id: prod.id,
      name: getProductDisplayName(prod),
      piece_label: getProductVariantOrPieceLabel(prod, disp),
      model: modelName,
      stl: modelName,
      qty: state.qty
    },
    dimensions_mm: dims,
    colors,
    pricing: { currency: p.currency, unit_price: p.unitPrice, total_price: p.totalPrice, placeholder: true },
    preview_png: viewer.capturePNG()
  };
}

async function handleOrderSubmit(e) {
  e.preventDefault();
  const name = $('custName').value.trim();
  const phone = $('custPhone').value.trim();
  if (!name || !phone) { toast('Enter your name and phone number.', true); return; }

  const btn = $('submitOrderBtn');
  btn.disabled = true;
  btn.textContent = 'Sending order…';

  try {
    await new Promise(r => setTimeout(r, 20));
    const customerInfo = { name, phone, notes: $('custNotes').value.trim() };

    let payload;
    if (activeView === 'product') {
      payload = buildProductOrderPayload(customerInfo);
    } else {
      const pkg = buildKeychainExportPackage(customerInfo);
      const stlsB64 = {};
      for (const [f, bytes] of Object.entries(pkg.stlBytes)) stlsB64[f] = bytesToBase64(bytes);
      payload = { ...pkg.payload, stls: stlsB64, preview_png: pkg.previewPng };
    }

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not submit order.');
    showConfirmation(payload, data);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not connect to server. Please try again.', true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit Order Request';
  }
}

function showConfirmation(payload, serverData) {
  const { customer, design, product, colors, pricing } = payload;
  const isProduct = payload.order_type === 'product';
  const itemLine = isProduct
    ? `${escapeHtml(product.name)}${product.piece_label ? ` — ${escapeHtml(product.piece_label)}` : ''} · Qty ${product.qty}`
    : `${escapeHtml(design.name)} (${escapeHtml(design.font_label || design.font)}) · Qty ${design.qty}`;

  $('confirmBody').innerHTML = `
    <div class="ok-banner">
      Thank you, <strong>${escapeHtml(customer.name)}</strong>! Your order request has been received.
    </div>
    <div class="summary-box">
      <div class="summary-row"><span class="lbl">Order ID</span><span class="val mono-sm">${escapeHtml(serverData.order_id || 'Received')}</span></div>
      <div class="summary-row"><span class="lbl">Name / Phone</span><span class="val">${escapeHtml(customer.name)} · ${escapeHtml(customer.phone)}</span></div>
      <div class="summary-row"><span class="lbl">${isProduct ? 'Product' : 'Design'}</span><span class="val">${itemLine}</span></div>
      <div class="summary-row"><span class="lbl">Colors</span><span class="val">${Object.entries(colors).filter(([, m]) => m.used).map(([k, m]) => `${escapeHtml(k)}: ${escapeHtml(m.name)}`).join(', ')}</span></div>
      <div class="price-total-line">
        <span class="lbl-strong">Estimated Total</span>
        <span class="price-big">${escapeHtml(pricing.currency)}${Number(pricing.total_price).toFixed(2)}</span>
      </div>
      <div class="price-note">We will contact you on ${escapeHtml(customer.phone)} to confirm!</div>
    </div>
  `;
  $('confirmModal').classList.remove('hidden');
}

function bindEvents() {
  $('brandHomeBtn').addEventListener('click', () => openView('home'));
  $('backToShopBtn').addEventListener('click', () => openView('home'));
  $('heroKeychainBtn').addEventListener('click', () => openView('keychains'));

  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => openView(btn.dataset.nav));
  });

  document.querySelectorAll('[data-cam]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('active', b === btn));
      viewer.setCameraPreset(btn.dataset.cam);
    });
  });

  $('inputName').addEventListener('input', e => { state.name = e.target.value; scheduleRebuild(false); });
  $('textSizeSlider').addEventListener('input', e => {
    state.fontSize = Number(e.target.value);
    $('textSizeVal').textContent = `${state.fontSize.toFixed(1)} mm`;
    scheduleRebuild(false);
  });
  $('roundnessSlider').addEventListener('input', e => {
    state.roundness = Number(e.target.value);
    $('roundnessVal').textContent = `${state.roundness}%`;
    scheduleRebuild(false);
  });
  $('borderToggle').addEventListener('change', e => {
    state.rimEnabled = e.target.checked;
    syncUI();
    scheduleRebuild(true);
  });
  document.querySelectorAll('[data-ipos]').forEach(b => b.addEventListener('click', () => { state.iconPos = b.dataset.ipos; syncUI(); scheduleRebuild(true); }));
  document.querySelectorAll('[data-hpos]').forEach(b => b.addEventListener('click', () => { state.holePos = b.dataset.hpos; syncUI(); scheduleRebuild(true); }));

  $('custName').addEventListener('input', () => updateReadouts());
  $('qtySelect').addEventListener('change', e => { state.qty = +e.target.value; updateReadouts(); });
  $('orderForm').addEventListener('submit', handleOrderSubmit);

  $('jumpOrderBtn').addEventListener('click', () => $('orderStep').scrollIntoView({ behavior: 'smooth' }));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      if (activeView === 'home') { $('bottomBar').classList.add('hidden-bar'); return; }
      $('bottomBar').classList.toggle('hidden-bar', entries[0].isIntersecting);
    }, { threshold: 0.15 }).observe($('orderStep'));
  }

  $('closeConfirmBtn').addEventListener('click', () => $('confirmModal').classList.add('hidden'));
  $('confirmDoneBtn').addEventListener('click', () => $('confirmModal').classList.add('hidden'));
  $('confirmModal').addEventListener('click', e => { if (e.target === $('confirmModal')) $('confirmModal').classList.add('hidden'); });

  window.addEventListener('resize', () => { if (activeView !== 'home') viewer.resize(); });
}

renderStaticGrids();
syncUI();
bindEvents();
connectServer();
preloadAllFonts();
