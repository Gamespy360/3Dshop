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
  buildZipBlob,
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
let lastConfirmedOrder = null;
let adminPassword = sessionStorage.getItem('kf-admin-pw') || '';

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
      refreshOrdersCount();
      return;
    }
  } catch { /* offline fallback */ }
  serverOnline = false;
  renderQtyOptions();
  updateReadouts();
}

async function refreshOrdersCount() {
  if (!serverOnline || !adminPassword) {
    $('ordersCount').style.display = 'none';
    return;
  }
  try {
    const res = await fetch('/api/orders', {
      cache: 'no-store',
      headers: { 'X-Admin-Password': adminPassword }
    });
    if (!res.ok) {
      $('ordersCount').style.display = 'none';
      return;
    }
    const data = await res.json();
    $('ordersCount').textContent = String((data.orders || []).length);
    $('ordersCount').style.display = 'inline-flex';
  } catch { /* ignore */ }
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
  $('baseHeightSlider').value = String(state.baseThick);
  $('baseHeightVal').textContent = `${Number(state.baseThick).toFixed(1)} mm`;
  $('raiseHeightSlider').value = String(state.raiseHeight);
  $('raiseHeightVal').textContent = `${Number(state.raiseHeight).toFixed(1)} mm`;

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
  $('baseHeightVal').textContent = `${L.baseThick.toFixed(1)} mm${L.nfcEnabled && L.baseThick > state.baseThick ? ' (NFC min)' : ''}`;
  $('iconPriceHint').textContent = pricingCfg.icon_addon > 0 ? `+${p.currency}${Number(pricingCfg.icon_addon).toFixed(2)}` : 'optional';
  $('borderPriceHint').textContent = pricingCfg.border_addon > 0 ? `raised rim · +${p.currency}${Number(pricingCfg.border_addon).toFixed(2)}` : 'raised rim · free';

  if (L.nfcEnabled) {
    $('nfcPauseLine').innerHTML = `<strong>Pause print at Z = ${L.nfcSpec.pauseZ.toFixed(2)} mm</strong> (Layer ${L.nfcSpec.pauseLayer})`;
    $('nfcSub').textContent = `${L.nfcSpec.presetLabel} pocket inside base.stl`;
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
  $('sumNfc').textContent = L.nfcEnabled ? `Yes (pause Z=${L.nfcSpec.pauseZ.toFixed(2)} mm)` : 'No';
  $('folderPreview').textContent = `orders/${sanitizeFolderName($('custName').value)}_${todayStr()}/`;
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

function formatClientOrderTxt(pkg) {
  const { customer, design, dimensions_mm: d, colors, pricing } = pkg.payload;
  const nfc = design.nfc;
  return [
    '====================================================',
    '  KEYFORGE — CUSTOM KEYCHAIN ORDER SHEET',
    '====================================================',
    `Folder       : ${pkg.folderName}`,
    `Customer     : ${customer.name} (${customer.phone || '—'})`,
    `Quantity     : ${design.qty}`,
    `Est. Price   : ${pricing.currency}${pricing.total_price.toFixed(2)} (placeholder)`,
    `Notes        : ${customer.notes || '—'}`,
    `Design       : ${design.name} (${design.font_label || design.font}, ${design.fontSize} mm) | Icon: ${design.icon} | Shape: ${design.shape} (${design.roundness ?? 50}% round) | Base: ${design.baseThick} mm | Border: ${design.rimEnabled ? 'Yes' : 'No'} | Raised Height: ${design.raiseHeight} mm | Hole: ${design.holePos}`,
    `Size         : ${d.width.toFixed(1)} x ${d.height.toFixed(1)} x ${d.depth.toFixed(1)} mm`,
    '',
    '--- COLORS ---',
    ...Object.entries(colors).filter(([, m]) => m.used).map(([k, m]) => `  * ${k.padEnd(6)} -> ${m.name} (${m.hex}) [${m.file}]`),
    '',
    '--- NFC TAG SLOT ---',
    nfc.enabled
      ? `  ENABLED (${nfc.preset_label}) — PAUSE AT Z = ${nfc.pause_z.toFixed(2)} mm (Layer ${nfc.pause_layer}) | Note: ${nfc.data_note || '—'}`
      : '  None',
    '===================================================='
  ].join('\n');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadPackageZip(pkg) {
  const enc = new TextEncoder();
  const entries = Object.entries(pkg.stlBytes).map(([fname, data]) => ({ name: `${pkg.folderName}/${fname}`, data }));
  entries.push({ name: `${pkg.folderName}/order_details.txt`, data: enc.encode(formatClientOrderTxt(pkg)) });
  entries.push({ name: `${pkg.folderName}/order_details.json`, data: enc.encode(JSON.stringify(pkg.payload, null, 2)) });
  if (pkg.previewPng && pkg.previewPng.startsWith('data:image/png;base64,')) {
    const raw = atob(pkg.previewPng.split(',', 2)[1]);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    entries.push({ name: `${pkg.folderName}/preview.png`, data: arr });
  }
  triggerDownload(buildZipBlob(entries), `${pkg.folderName}.zip`);
}

async function handleOrderSubmit(e) {
  e.preventDefault();
  const name = $('custName').value.trim();
  const phone = $('custPhone').value.trim();
  if (!name || !phone) { toast('Enter your name and phone number.', true); return; }

  const btn = $('submitOrderBtn');
  btn.disabled = true;
  btn.textContent = 'Saving STLs…';

  try {
    await new Promise(r => setTimeout(r, 20));
    const pkg = buildExportPackage({ name, phone, notes: $('custNotes').value.trim() });
    lastConfirmedOrder = pkg;

    if (serverOnline) {
      const stlsB64 = {};
      for (const [f, bytes] of Object.entries(pkg.stlBytes)) stlsB64[f] = bytesToBase64(bytes);
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...pkg.payload, stls: stlsB64, preview_png: pkg.previewPng })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save order.');
      lastConfirmedOrder.serverResult = data;
      showConfirmation(pkg, data);
      refreshOrdersCount();
    } else {
      downloadPackageZip(pkg);
      showConfirmation(pkg, null);
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not save order.', true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Submit Order Request';
  }
}

function showConfirmation(pkg, serverData) {
  const nfc = pkg.payload.design.nfc;
  const files = serverData ? serverData.saved_files : Object.keys(pkg.stlBytes).concat(['order_details.txt', 'order_details.json']);
  $('confirmBody').innerHTML = `
    <div class="ok-banner">
      ${serverData ? `Saved folder: <strong>${escapeHtml(serverData.folder_name)}</strong>` : `Downloaded <strong>${escapeHtml(pkg.folderName)}.zip</strong>`}
    </div>
    <div class="summary-box">
      <div class="summary-row"><span class="lbl">Customer</span><span class="val">${escapeHtml(pkg.payload.customer.name)} · ${escapeHtml(pkg.payload.customer.phone)}</span></div>
      <div class="summary-row"><span class="lbl">Colors</span><span class="val">${Object.entries(pkg.payload.colors).filter(([, m]) => m.used).map(([k, m]) => `${k}: ${m.name}`).join(', ')}</span></div>
      ${nfc.enabled ? `<div class="summary-row"><span class="lbl" style="color:var(--nfc);font-weight:700;">NFC Pause</span><span class="val" style="color:var(--nfc);">Z = ${nfc.pause_z.toFixed(2)} mm (Layer ${nfc.pause_layer})</span></div>` : ''}
    </div>
    <div class="file-chip-list">
      ${files.map(f => `<span class="file-chip">${escapeHtml(f)}</span>`).join('')}
    </div>
  `;
  $('confirmModal').classList.remove('hidden');
}

function renderOrdersLogin(box, errorMsg = '') {
  box.innerHTML = `
    <form id="adminLoginForm" style="display:flex;flex-direction:column;gap:10px;">
      <div class="field-hint">Enter the owner password (from <code>config/admin.json</code>) to view saved customer orders.</div>
      <input id="adminPwInput" class="text-input" type="password" required placeholder="Owner password" autocomplete="current-password" />
      ${errorMsg ? `<div style="color:var(--err);font-size:0.78rem;font-weight:700;">${escapeHtml(errorMsg)}</div>` : ''}
      <button type="submit" class="btn-primary">Unlock Orders</button>
    </form>
  `;
  $('adminLoginForm').addEventListener('submit', e => {
    e.preventDefault();
    adminPassword = $('adminPwInput').value.trim();
    if (!adminPassword) return;
    sessionStorage.setItem('kf-admin-pw', adminPassword);
    openOrdersModal();
  });
}

async function openOrdersModal() {
  $('ordersModal').classList.remove('hidden');
  const box = $('ordersList');
  if (!serverOnline) {
    box.innerHTML = `<div class="field-hint" style="text-align:center;padding:24px;">Start <code>start_server.bat</code> to save and browse order folders.</div>`;
    return;
  }
  if (!adminPassword) {
    renderOrdersLogin(box);
    return;
  }
  box.innerHTML = `<div class="field-hint" style="text-align:center;padding:18px;">Loading…</div>`;
  try {
    const res = await fetch('/api/orders', {
      cache: 'no-store',
      headers: { 'X-Admin-Password': adminPassword }
    });
    if (res.status === 401) {
      adminPassword = '';
      sessionStorage.removeItem('kf-admin-pw');
      $('ordersCount').style.display = 'none';
      renderOrdersLogin(box, 'Wrong password. Check config/admin.json on your PC.');
      return;
    }
    const data = await res.json();
    const orders = data.orders || [];
    $('ordersCount').textContent = String(orders.length);
    $('ordersCount').style.display = 'inline-flex';
    const q = encodeURIComponent(adminPassword);
    const lockBar = `<div style="display:flex;justify-content:flex-end;"><button id="lockOrdersBtn" type="button" class="close-btn">Lock Orders</button></div>`;
    if (!orders.length) {
      box.innerHTML = `${lockBar}<div class="field-hint" style="text-align:center;padding:24px;">No orders yet.</div>`;
      $('lockOrdersBtn').addEventListener('click', () => {
        adminPassword = '';
        sessionStorage.removeItem('kf-admin-pw');
        $('ordersCount').style.display = 'none';
        renderOrdersLogin(box);
      });
      return;
    }
    box.innerHTML = lockBar + orders.map(o => {
      const cust = o.customer || {};
      const nfc = (o.design || {}).nfc || {};
      const colors = Object.entries(o.colors || {}).filter(([, m]) => m && m.used);
      return `
        <div class="order-item-card">
          <div class="order-item-top">
            ${o.has_preview ? `<img class="order-thumb" src="/api/orders/${encodeURIComponent(o.folder_name)}/preview.png?key=${q}" alt="" />` : ''}
            <div style="flex:1;min-width:0;">
              <div style="font-size:0.86rem;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(o.folder_name)}</div>
              <div class="field-hint">${escapeHtml(cust.name || '')} · ${escapeHtml(cust.phone || '')} · Qty ${(o.design || {}).qty || 1}</div>
              ${nfc.enabled ? `<span class="nfc-pill" style="margin-top:4px;">NFC Z=${Number(nfc.pause_z).toFixed(2)}mm</span>` : ''}
            </div>
          </div>
          <div style="font-size:0.75rem;color:var(--muted);display:flex;flex-wrap:wrap;gap:8px;">
            ${colors.map(([k, m]) => `<span><span class="color-dot-inline" style="background:${escapeHtml(m.hex)}"></span>${escapeHtml(k)}: ${escapeHtml(m.name)}</span>`).join('')}
          </div>
          <div class="file-chip-list">
            <a class="file-chip" href="/api/orders/${encodeURIComponent(o.folder_name)}/zip?key=${q}"><strong>.ZIP</strong></a>
            <a class="file-chip" href="/api/orders/${encodeURIComponent(o.folder_name)}/order_details.txt?key=${q}" download>order_details.txt</a>
            <a class="file-chip" href="/api/orders/${encodeURIComponent(o.folder_name)}/base.stl?key=${q}" download>base.stl</a>
          </div>
        </div>`;
    }).join('');
    $('lockOrdersBtn').addEventListener('click', () => {
      adminPassword = '';
      sessionStorage.removeItem('kf-admin-pw');
      $('ordersCount').style.display = 'none';
      renderOrdersLogin(box);
    });
  } catch (err) {
    box.innerHTML = `<div class="field-hint" style="color:var(--err);padding:16px;">${escapeHtml(err.message)}</div>`;
  }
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
  $('baseHeightSlider').addEventListener('input', e => {
    state.baseThick = Number(e.target.value);
    scheduleRebuild(false);
  });
  $('raiseHeightSlider').addEventListener('input', e => {
    state.raiseHeight = Number(e.target.value);
    $('raiseHeightVal').textContent = `${state.raiseHeight.toFixed(1)} mm`;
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
  $('downloadZipBtn').addEventListener('click', () => {
    const pkg = buildExportPackage({ name: $('custName').value.trim() || 'Customer', phone: $('custPhone').value.trim(), notes: $('custNotes').value.trim() });
    downloadPackageZip(pkg);
    toast(`Downloaded ${pkg.folderName}.zip`);
  });

  $('jumpOrderBtn').addEventListener('click', () => $('step-4').scrollIntoView({ behavior: 'smooth' }));
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => $('bottomBar').classList.toggle('hidden-bar', entries[0].isIntersecting), { threshold: 0.15 }).observe($('step-4'));
  }

  $('ordersBtn').addEventListener('click', openOrdersModal);
  $('closeOrdersBtn').addEventListener('click', () => $('ordersModal').classList.add('hidden'));
  $('ordersModal').addEventListener('click', e => { if (e.target === $('ordersModal')) $('ordersModal').classList.add('hidden'); });

  $('closeConfirmBtn').addEventListener('click', () => $('confirmModal').classList.add('hidden'));
  $('confirmModal').addEventListener('click', e => { if (e.target === $('confirmModal')) $('confirmModal').classList.add('hidden'); });
  $('confirmZipBtn').addEventListener('click', () => {
    if (!lastConfirmedOrder) return;
    downloadPackageZip(lastConfirmedOrder);
  });
  $('confirmOrdersBtn').addEventListener('click', () => { $('confirmModal').classList.add('hidden'); openOrdersModal(); });

  window.addEventListener('resize', () => viewer.resize());
}

renderStaticGrids();
syncUI();
bindEvents();
connectServer();
rebuildMesh();
preloadAllFonts();
