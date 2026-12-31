import {
  DEFAULT_STATE,
  FALLBACK_PRICING,
  FILAMENTS,
  FONTS,
  ICONS,
  NFC_PRESETS,
  SHAPES,
  findFilamentName,
  getFontDef
} from './config.js';
import {
  bytesToBase64,
  computeLayout,
  generateKeychainParts,
  meshToBinarySTL
} from './mesh.js';
import { KeychainViewer3D } from './viewer3d.js';

let state = structuredClone(DEFAULT_STATE);
let pricingCfg = structuredClone(FALLBACK_PRICING);
let serverOnline = false;
let latestGenerated = null;
let rebuildTimer = null;

const $ = id => document.getElementById(id);
const viewer = new KeychainViewer3D($('viewerCanvas'));
viewer.isLight = true;

function toast(msg, isErr = false) {
  const el = document.createElement('div');
  el.className = `toast${isErr ? ' err' : ''}`;
  el.textContent = msg;
  $('toastRoot').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 180ms'; setTimeout(() => el.remove(), 200); }, 2400);
}

function sanitizeFolderName(name) {
  const cleaned = (name || '').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (cleaned || 'Customer').slice(0, 42);
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function calcPrice() {
  const c = pricingCfg;
  const cur = c.currency_symbol || 'Tk ';
  let unit = Number(c.base_keychain || 7.5);
  if (state.icon !== 'none') unit += Number(c.icon_addon || 0);
  if (state.rimEnabled) unit += Number(c.border_addon || 0);
  if (state.nfc.enabled) unit += Number(c.nfc_slot_addon || 0);

  let discount = 0;
  const tiers = (c.bulk_discounts || []).slice().sort((a, b) => b.min_qty - a.min_qty);
  for (const t of tiers) {
    if (state.qty >= t.min_qty) { discount = Number(t.discount || 0); break; }
  }
  const finalUnit = Math.max(2, +(unit * (1 - discount)).toFixed(2));
  return { currency: cur, unitPrice: finalUnit, totalPrice: +(finalUnit * state.qty).toFixed(2), discount };
}

function buildColorsMeta() {
  return {
    Base: { used: true, name: findFilamentName(state.baseColor), hex: state.baseColor, file: 'base.stl' },
    Text: { used: true, name: findFilamentName(state.textColor), hex: state.textColor, file: 'text.stl' },
    Icon: { used: state.icon !== 'none', name: findFilamentName(state.iconColor), hex: state.iconColor, file: 'icon.stl' },
    Border: { used: Boolean(state.rimEnabled), name: findFilamentName(state.rimColor), hex: state.rimColor, file: 'rim.stl' }
  };
}

async function connectServer() {
  try {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (res.ok) {
      pricingCfg = await res.json();
      serverOnline = true;
      renderQtyOptions();
      updateReadouts();
      return;
    }
  } catch { /* offline fallback */ }
  serverOnline = false;
  renderQtyOptions();
  updateReadouts();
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

async function ensureFontLoaded(fontId) {
  if (!document.fonts || !document.fonts.load) return;
  const f = getFontDef(fontId);
  try {
    await document.fonts.load(`${f.weight} 48px ${f.css}`, state.name || 'MAYA');
  } catch { /* fallback to system font gracefully */ }
}

function preloadAllFonts() {
  if (!document.fonts || !document.fonts.load) return;
  Promise.all(FONTS.map(f => document.fonts.load(`${f.weight} 32px ${f.css}`, 'Abc').catch(() => null)))
    .then(() => ensureFontLoaded(state.font))
    .then(() => rebuildMesh());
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
    const inner = ic.path
      ? `<path d="${ic.path}"/>`
      : (ic.svg || `<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 18L18 6" stroke="currentColor" stroke-width="2"/>`);
    return `
      <button type="button" data-icon="${ic.id}" class="opt-btn ${state.icon === ic.id ? 'active' : ''}">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">${inner}</svg>
        <span style="font-size:0.72rem;">${ic.label}</span>
      </button>`;
  }).join('');
  $('iconGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-icon]');
    if (!b) return;
    state.icon = b.dataset.icon;
    syncUI();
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

  $('nfcPresetSelect').innerHTML = NFC_PRESETS.map(p => `<option value="${p.id}">${p.label}</option>`).join('');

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
}

function syncUI() {
  const hasIcon = state.icon !== 'none';
  $('iconPosField').classList.toggle('hidden', !hasIcon);
  $('iconColorField').classList.toggle('hidden', !hasIcon);
  $('rimColorField').classList.toggle('hidden', !state.rimEnabled);
  $('borderToggle').checked = Boolean(state.rimEnabled);

  $('textSizeSlider').value = String(state.fontSize);
  $('textSizeVal').textContent = `${Number(state.fontSize).toFixed(1)} mm`;
  $('iconSizeSlider').value = String(state.iconSize);
  $('iconSizeVal').textContent = `${Number(state.iconSize).toFixed(1)} mm`;
  $('iconGapSlider').value = String(state.iconGap);
  $('iconGapVal').textContent = `${Number(state.iconGap).toFixed(1)} mm`;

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

  const nfcOn = state.nfc.enabled;
  $('nfcToggle').checked = nfcOn;
  $('nfcPanel').classList.toggle('hidden', !nfcOn);
  $('step-3').classList.toggle('nfc-on', nfcOn);
  $('toggleXrayBtn').style.display = nfcOn ? 'inline-block' : 'none';
  if (!nfcOn && viewer.xray) {
    viewer.xray = false;
    $('toggleXrayBtn').classList.remove('nfc-active');
  }
  $('nfcPresetSelect').value = state.nfc.preset;
}

function scheduleRebuild(immediate = false) {
  updateReadouts();
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuildMesh(), immediate ? 30 : 120);
}

function rebuildMesh() {
  $('stageBusy').classList.add('show');
  requestAnimationFrame(() => {
    try {
      const gen = generateKeychainParts(state, { highRes: false });
      latestGenerated = gen;
      viewer.setScene(gen, state, { color: '#cbd5e1' });
      updateReadouts(gen);
    } catch (err) {
      console.error(err);
      toast('Try shorter text.', true);
    } finally {
      $('stageBusy').classList.remove('show');
    }
  });
}

function updateReadouts(gen = latestGenerated) {
  const L = gen ? gen.layout : computeLayout(state);
  const p = calcPrice();

  $('nameLen').textContent = String(state.name.length);
  $('dimChip').textContent = `${L.totalW.toFixed(0)} × ${L.totalH.toFixed(0)} mm`;
  $('iconPriceHint').textContent = pricingCfg.icon_addon > 0 ? `+${p.currency}${Number(pricingCfg.icon_addon).toFixed(2)}` : 'optional';
  $('borderPriceHint').textContent = pricingCfg.border_addon > 0 ? `raised rim · +${p.currency}${Number(pricingCfg.border_addon).toFixed(2)}` : 'raised rim · free';

  if (L.nfcEnabled) {
    $('nfcPauseLine').innerHTML = `<strong>NFC slot included</strong> (${escapeHtml(L.nfcSpec.presetLabel)})`;
    $('nfcSub').textContent = 'Hidden pocket sealed inside';
  } else {
    $('nfcSub').textContent = 'Hidden pocket sealed mid-print';
  }

  const colorParts = [
    `<span class="color-dot-inline" style="background:${state.baseColor}"></span>${findFilamentName(state.baseColor)}`,
    `<span class="color-dot-inline" style="background:${state.textColor}"></span>${findFilamentName(state.textColor)}`
  ];
  if (state.icon !== 'none') colorParts.push(`<span class="color-dot-inline" style="background:${state.iconColor}"></span>${findFilamentName(state.iconColor)}`);
  if (state.rimEnabled) colorParts.push(`<span class="color-dot-inline" style="background:${state.rimColor}"></span>${findFilamentName(state.rimColor)}`);
  $('sumColors').innerHTML = colorParts.join(' · ');
  $('sumNfc').textContent = L.nfcEnabled ? `Yes (${L.nfcSpec.presetLabel})` : 'No';
  $('sumUnit').textContent = state.qty > 1 ? `(${p.currency}${p.unitPrice.toFixed(2)} ea)` : '';
  $('sumTotal').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
  $('bbPrice').textContent = `${p.currency}${p.totalPrice.toFixed(2)}`;
  $('bbMeta').textContent = `${L.totalW.toFixed(0)}×${L.totalH.toFixed(0)} mm${L.nfcEnabled ? ' · NFC' : ''}`;
}

function buildExportPackage(customerInfo) {
  const highGen = generateKeychainParts(state, { highRes: true });
  const L = highGen.layout;
  const p = calcPrice();
  const folderName = `${sanitizeFolderName(customerInfo.name)}_${todayStr()}`;

  const stlBytes = {};
  if (highGen.parts.base.length) stlBytes['base.stl'] = meshToBinarySTL(highGen.parts.base, `KeyForge Base ${L.nameStr}`);
  if (highGen.parts.text.length) stlBytes['text.stl'] = meshToBinarySTL(highGen.parts.text, `KeyForge Text ${L.nameStr}`);
  if (highGen.parts.icon.length) stlBytes['icon.stl'] = meshToBinarySTL(highGen.parts.icon, `KeyForge Icon ${state.icon}`);
  if (highGen.parts.rim.length) stlBytes['rim.stl'] = meshToBinarySTL(highGen.parts.rim, `KeyForge Border ${L.nameStr}`);
  if (highGen.parts.combined_all.length) stlBytes['combined_all.stl'] = meshToBinarySTL(highGen.parts.combined_all, `KeyForge Combined ${L.nameStr}`);

  return {
    folderName,
    stlBytes,
    previewPng: viewer.capturePNG(),
    payload: {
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
        iconSize: state.iconSize,
        iconGap: state.iconGap,
        shape: state.shape,
        roundness: state.roundness,
        holePos: state.holePos,
        qty: state.qty,
        nfc: {
          enabled: L.nfcEnabled,
          preset: state.nfc.preset,
          preset_label: L.nfcSpec.presetLabel,
          cavity_dia: L.nfcSpec.cavityDia,
          cavity_height: L.nfcSpec.cavityHeight,
          pause_z: L.nfcSpec.pauseZ,
          layer_height: L.nfcSpec.layerHeight,
          pause_layer: L.nfcSpec.pauseLayer,
          data_note: state.nfc.dataNote
        }
      },
      dimensions_mm: { width: L.totalW, height: L.totalH, depth: L.totalZ },
      colors: buildColorsMeta(),
      pricing: { currency: p.currency, unit_price: p.unitPrice, total_price: p.totalPrice, placeholder: true }
    }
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
    const pkg = buildExportPackage({ name, phone, notes: $('custNotes').value.trim() });

    const stlsB64 = {};
    for (const [f, bytes] of Object.entries(pkg.stlBytes)) stlsB64[f] = bytesToBase64(bytes);
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...pkg.payload, stls: stlsB64, preview_png: pkg.previewPng })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not submit order.');
    showConfirmation(pkg, data);
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not connect to server. Please try again.', true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit Order Request';
  }
}

function showConfirmation(pkg, serverData) {
  const { customer, design, colors, pricing } = pkg.payload;
  const nfc = design.nfc;
  $('confirmBody').innerHTML = `
    <div class="ok-banner">
      Thank you, <strong>${escapeHtml(customer.name)}</strong>! Your order request has been received.
    </div>
    <div class="summary-box">
      <div class="summary-row"><span class="lbl">Order ID</span><span class="val mono-sm">${escapeHtml(serverData.order_id || 'Received')}</span></div>
      <div class="summary-row"><span class="lbl">Name / Phone</span><span class="val">${escapeHtml(customer.name)} · ${escapeHtml(customer.phone)}</span></div>
      <div class="summary-row"><span class="lbl">Design</span><span class="val">${escapeHtml(design.name)} (${escapeHtml(design.font_label || design.font)}) · Qty ${design.qty}</span></div>
      <div class="summary-row"><span class="lbl">Colors</span><span class="val">${Object.entries(colors).filter(([, m]) => m.used).map(([k, m]) => `${k}: ${m.name}`).join(', ')}</span></div>
      ${nfc.enabled ? `<div class="summary-row"><span class="lbl">NFC Slot</span><span class="val">Yes (${escapeHtml(nfc.preset_label)})</span></div>` : ''}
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
  document.querySelectorAll('[data-cam]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('active', b === btn));
      viewer.setCameraPreset(btn.dataset.cam);
    });
  });

  $('toggleXrayBtn').addEventListener('click', () => {
    viewer.xray = !viewer.xray;
    $('toggleXrayBtn').classList.toggle('nfc-active', viewer.xray);
    viewer.render();
  });

  $('peekNfcBtn').addEventListener('click', () => {
    viewer.xray = true;
    $('toggleXrayBtn').classList.add('nfc-active');
    viewer.setCameraPreset('nfc');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('inputName').addEventListener('input', e => { state.name = e.target.value; scheduleRebuild(false); });
  $('textSizeSlider').addEventListener('input', e => {
    state.fontSize = Number(e.target.value);
    $('textSizeVal').textContent = `${state.fontSize.toFixed(1)} mm`;
    scheduleRebuild(false);
  });
  $('iconSizeSlider').addEventListener('input', e => {
    state.iconSize = Number(e.target.value);
    $('iconSizeVal').textContent = `${state.iconSize.toFixed(1)} mm`;
    scheduleRebuild(false);
  });
  $('iconGapSlider').addEventListener('input', e => {
    state.iconGap = Number(e.target.value);
    $('iconGapVal').textContent = `${state.iconGap.toFixed(1)} mm`;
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

  $('nfcToggle').addEventListener('change', e => {
    state.nfc.enabled = e.target.checked;
    syncUI();
    scheduleRebuild(true);
  });
  $('nfcPresetSelect').addEventListener('change', e => {
    const preset = NFC_PRESETS.find(p => p.id === e.target.value);
    if (!preset) return;
    state.nfc.preset = preset.id;
    state.nfc.tagDia = preset.tagDia;
    state.nfc.tagThick = preset.tagThick;
    state.nfc.clearance = preset.clearance;
    state.nfc.zClearance = preset.zClearance;
    scheduleRebuild(true);
  });
  $('nfcDataNote').addEventListener('input', e => { state.nfc.dataNote = e.target.value; });

  $('custName').addEventListener('input', () => updateReadouts());
  $('qtySelect').addEventListener('change', e => { state.qty = +e.target.value; updateReadouts(); });
  $('orderForm').addEventListener('submit', handleOrderSubmit);

  $('jumpOrderBtn').addEventListener('click', () => $('step-4').scrollIntoView({ behavior: 'smooth' }));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => $('bottomBar').classList.toggle('hidden-bar', entries[0].isIntersecting), { threshold: 0.15 }).observe($('step-4'));
  }

  $('closeConfirmBtn').addEventListener('click', () => $('confirmModal').classList.add('hidden'));
  $('confirmDoneBtn').addEventListener('click', () => $('confirmModal').classList.add('hidden'));
  $('confirmModal').addEventListener('click', e => { if (e.target === $('confirmModal')) $('confirmModal').classList.add('hidden'); });

  window.addEventListener('resize', () => viewer.resize());
}

renderStaticGrids();
syncUI();
bindEvents();
connectServer();
rebuildMesh();
preloadAllFonts();
