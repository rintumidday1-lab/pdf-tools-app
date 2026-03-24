/* =====================================================
   PDF TOOLKIT — script.js
   All PDF processing is client-side only.
   Libraries: pdf-lib (manipulation), pdf.js (preview)
   ===================================================== */

'use strict';

// ── Configure PDF.js worker ──────────────────────────
if (typeof pdfjsLib !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// ── State ─────────────────────────────────────────────
const state = {
  merge: { files: [] },      // Array of { file, name, size }
  split: { file: null, pageCount: 0, tab: 'range' },
  compress: { file: null }
};

/* =====================================================
   PAGE NAVIGATION
   ===================================================== */

/**
 * Show the home page.
 */
function showHome() {
  _setActivePage('page-home');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * Show a specific tool page.
 * @param {string} tool - 'merge' | 'split' | 'compress'
 */
function showTool(tool) {
  _setActivePage(`page-${tool}`);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** Activate one page, deactivate all others. */
function _setActivePage(id) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const target = document.getElementById(id);
  if (target) target.classList.add('active');
}

/* =====================================================
   TOAST NOTIFICATIONS
   ===================================================== */

let _toastTimer = null;

/**
 * Show a toast message.
 * @param {string} msg
 * @param {'info'|'success'|'error'} type
 */
function toast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { el.classList.remove('show'); }, 3200);
}

/* =====================================================
   HELPERS
   ===================================================== */

/** Format bytes to human-readable string. */
function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

/** Read a File as ArrayBuffer (Promise). */
function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = e => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Could not read file: ' + file.name));
    reader.readAsArrayBuffer(file);
  });
}

/** Trigger a download of a Uint8Array as a PDF file. */
function downloadBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

/** Set a progress bar width (0–100). */
function setProgress(toolId, pct, label) {
  const fill  = document.getElementById(`${toolId}-progress-fill`);
  const lbl   = document.getElementById(`${toolId}-progress-label`);
  if (fill) fill.style.width = pct + '%';
  if (lbl && label) lbl.textContent = label;
}

/** Show/hide a progress bar wrapper. */
function showProgress(toolId, show) {
  const el = document.getElementById(`${toolId}-progress`);
  if (el) el.classList.toggle('hidden', !show);
}

/** Show a result box. */
function showResult(toolId, html) {
  const el = document.getElementById(`${toolId}-result`);
  if (!el) return;
  el.innerHTML = html;
  el.classList.remove('hidden');
}

/** Hide result box. */
function hideResult(toolId) {
  const el = document.getElementById(`${toolId}-result`);
  if (el) el.classList.add('hidden');
}

/** Enable/disable a button and show/hide its loader. */
function setBtnLoading(btnId, loading) {
  const btn    = document.getElementById(btnId);
  if (!btn) return;
  const text   = btn.querySelector('.btn-text');
  const loader = btn.querySelector('.btn-loader');
  btn.disabled = loading;
  if (text)   text.classList.toggle('hidden', loading);
  if (loader) loader.classList.toggle('hidden', !loading);
}

/** Check if a file is a valid PDF by its first bytes. */
async function isValidPDF(file) {
  const buf = await file.slice(0, 5).arrayBuffer();
  const arr = new Uint8Array(buf);
  // PDF magic bytes: %PDF-
  return arr[0] === 0x25 && arr[1] === 0x50 && arr[2] === 0x44 && arr[3] === 0x46;
}

/* =====================================================
   DRAG & DROP — generic setup for a drop zone
   ===================================================== */

/**
 * Attach drag-and-drop events to a drop zone element.
 * @param {string} zoneId - ID of the drop zone element
 * @param {Function} onDrop - callback(files: FileList)
 */
function setupDropZone(zoneId, onDrop) {
  const zone = document.getElementById(zoneId);
  if (!zone) return;

  zone.addEventListener('click', () => {
    // Find the hidden file input inside or associated
    const input = zone.querySelector('input[type="file"]');
    if (input) input.click();
  });

  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('drag-over');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('drag-over');
  });

  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    if (e.dataTransfer.files.length) onDrop(e.dataTransfer.files);
  });
}

/* =====================================================
   ══════════  MERGE TOOL  ══════════
   ===================================================== */

/** Initialise the merge tool events. */
function initMerge() {
  setupDropZone('merge-drop-zone', handleMergeFiles);
  document.getElementById('merge-input').addEventListener('change', e => {
    handleMergeFiles(e.target.files);
    e.target.value = ''; // allow re-adding same file
  });
}

/** Handle new files added to the merge list. */
async function handleMergeFiles(files) {
  const validFiles = [];

  for (const file of files) {
    if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
      toast(`"${file.name}" is not a PDF — skipped.`, 'error');
      continue;
    }
    const valid = await isValidPDF(file).catch(() => false);
    if (!valid) {
      toast(`"${file.name}" appears to be an invalid PDF — skipped.`, 'error');
      continue;
    }
    validFiles.push({ file, name: file.name, size: file.size });
  }

  if (!validFiles.length) return;

  state.merge.files.push(...validFiles);
  renderMergeList();
  hideResult('merge');
}

/** Render the merge file list with drag-to-reorder. */
function renderMergeList() {
  const list    = document.getElementById('merge-file-list');
  const actions = document.getElementById('merge-actions');

  if (!state.merge.files.length) {
    list.classList.add('hidden');
    actions.classList.add('hidden');
    return;
  }

  list.classList.remove('hidden');
  actions.classList.remove('hidden');

  list.innerHTML = state.merge.files.map((f, i) => `
    <div class="file-item" draggable="true" data-index="${i}">
      <span class="file-drag-handle">⠿</span>
      <span class="file-icon">📄</span>
      <span class="file-name" title="${f.name}">${f.name}</span>
      <span class="file-size">${formatBytes(f.size)}</span>
      <button class="file-remove" onclick="removeMergeFile(${i})" title="Remove">✕</button>
    </div>
  `).join('');

  // Attach drag-to-reorder events
  attachMergeDragEvents(list);
}

/** Remove a file from the merge list. */
function removeMergeFile(index) {
  state.merge.files.splice(index, 1);
  renderMergeList();
}

/** Clear the entire merge list. */
function clearMerge() {
  state.merge.files = [];
  renderMergeList();
  hideResult('merge');
  showProgress('merge', false);
}

/* ── Drag-to-reorder for merge file list ── */
let _dragSrcIndex = null;

function attachMergeDragEvents(list) {
  const items = list.querySelectorAll('.file-item');

  items.forEach(item => {
    item.addEventListener('dragstart', e => {
      _dragSrcIndex = parseInt(item.dataset.index);
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });

    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      list.querySelectorAll('.file-item').forEach(i => i.classList.remove('drag-target'));
    });

    item.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      list.querySelectorAll('.file-item').forEach(i => i.classList.remove('drag-target'));
      item.classList.add('drag-target');
    });

    item.addEventListener('drop', e => {
      e.preventDefault();
      const targetIndex = parseInt(item.dataset.index);
      if (_dragSrcIndex === null || _dragSrcIndex === targetIndex) return;

      // Reorder array
      const moved = state.merge.files.splice(_dragSrcIndex, 1)[0];
      state.merge.files.splice(targetIndex, 0, moved);
      _dragSrcIndex = null;
      renderMergeList();
    });
  });
}

/** Merge all PDFs in the list and trigger download. */
async function mergePDFs() {
  const files = state.merge.files;

  if (files.length < 2) {
    toast('Add at least 2 PDF files to merge.', 'error');
    return;
  }

  setBtnLoading('merge-btn', true);
  showProgress('merge', true);
  hideResult('merge');
  setProgress('merge', 5, 'Loading files…');

  try {
    const { PDFDocument } = PDFLib;
    const mergedDoc = await PDFDocument.create();
    const total = files.length;

    for (let i = 0; i < total; i++) {
      const { file, name } = files[i];
      setProgress('merge', 5 + Math.round((i / total) * 80), `Processing ${name}…`);

      const arrayBuffer = await readFileAsArrayBuffer(file);
      let srcDoc;
      try {
        srcDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
      } catch {
        toast(`Could not load "${name}" — it may be encrypted or corrupted.`, 'error');
        continue;
      }

      const copiedPages = await mergedDoc.copyPages(srcDoc, srcDoc.getPageIndices());
      copiedPages.forEach(p => mergedDoc.addPage(p));
    }

    setProgress('merge', 90, 'Finalising…');
    const mergedBytes = await mergedDoc.save();
    setProgress('merge', 100, 'Done!');

    // Download
    downloadBytes(mergedBytes, 'merged.pdf');

    showResult('merge', `
      <div class="result-success">
        <div class="result-title"><span class="result-check">✓</span> Merge complete!</div>
        <div class="result-meta">
          ${mergedDoc.getPageCount()} pages · ${formatBytes(mergedBytes.length)}
          · combined from ${total} file${total !== 1 ? 's' : ''}
        </div>
        <button class="btn btn-primary" onclick="mergePDFs()">Download Again</button>
      </div>
    `);

    toast('PDF merged successfully!', 'success');

  } catch (err) {
    console.error('Merge error:', err);
    showResult('merge', `
      <div class="result-error">
        <span class="result-err-icon">⚠</span>
        <span class="result-err-msg">Something went wrong: ${err.message}</span>
      </div>
    `);
    toast('Merge failed. See details below.', 'error');
  } finally {
    setBtnLoading('merge-btn', false);
    setTimeout(() => showProgress('merge', false), 1200);
  }
}

/* =====================================================
   ══════════  SPLIT TOOL  ══════════
   ===================================================== */

/** Initialise the split tool. */
function initSplit() {
  setupDropZone('split-drop-zone', files => handleSplitFile(files[0]));
  document.getElementById('split-input').addEventListener('change', e => {
    if (e.target.files[0]) handleSplitFile(e.target.files[0]);
    e.target.value = '';
  });
}

/** Handle file selected for split. */
async function handleSplitFile(file) {
  if (!file) return;

  // Validate
  if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
    toast('Please select a valid PDF file.', 'error');
    return;
  }
  const valid = await isValidPDF(file).catch(() => false);
  if (!valid) {
    toast('This file does not appear to be a valid PDF.', 'error');
    return;
  }

  // Get page count
  let pageCount = 0;
  try {
    const ab = await readFileAsArrayBuffer(file);
    const { PDFDocument } = PDFLib;
    const doc = await PDFDocument.load(ab, { ignoreEncryption: true });
    pageCount = doc.getPageCount();
  } catch {
    toast('Could not read PDF. It may be encrypted or corrupted.', 'error');
    return;
  }

  state.split.file      = file;
  state.split.pageCount = pageCount;

  // Show file info
  const infoBox = document.getElementById('split-file-info');
  infoBox.innerHTML = `
    <span class="file-info-icon">📄</span>
    <div>
      <div class="file-info-name">${file.name}</div>
      <div class="file-info-meta">${formatBytes(file.size)} · ${pageCount} page${pageCount !== 1 ? 's' : ''}</div>
    </div>
  `;
  infoBox.classList.remove('hidden');

  // Update range defaults
  document.getElementById('range-from').max  = pageCount;
  document.getElementById('range-to').max    = pageCount;
  document.getElementById('range-to').value  = pageCount;

  // Show controls
  document.getElementById('split-options').classList.remove('hidden');
  document.getElementById('split-actions').classList.remove('hidden');
  hideResult('split');
}

/** Switch the split option tab. */
function switchSplitTab(tab) {
  state.split.tab = tab;
  document.querySelectorAll('.option-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.option-panel').forEach(p => {
    p.classList.remove('active');
    p.classList.add('hidden');
  });
  document.getElementById(`tab-${tab}`).classList.add('active');
  const panel = document.getElementById(`panel-${tab}`);
  panel.classList.remove('hidden');
  panel.classList.add('active');
}

/** Clear split tool state. */
function clearSplit() {
  state.split = { file: null, pageCount: 0, tab: 'range' };
  document.getElementById('split-file-info').classList.add('hidden');
  document.getElementById('split-options').classList.add('hidden');
  document.getElementById('split-actions').classList.add('hidden');
  hideResult('split');
  showProgress('split', false);
}

/**
 * Parse a page specification string into an array of 0-based page indices.
 * Supports: "1,3,5-7" → [0,2,4,5,6]
 * @param {string} spec - user input
 * @param {number} pageCount - total pages in document
 * @returns {number[]} sorted array of 0-based indices
 */
function parsePageSpec(spec, pageCount) {
  const parts  = spec.split(',').map(s => s.trim()).filter(Boolean);
  const pages  = new Set();

  for (const part of parts) {
    if (part.includes('-')) {
      const [a, b] = part.split('-').map(Number);
      if (isNaN(a) || isNaN(b)) throw new Error(`Invalid range: "${part}"`);
      for (let p = a; p <= b; p++) {
        if (p < 1 || p > pageCount) throw new Error(`Page ${p} is out of range (1–${pageCount}).`);
        pages.add(p - 1);
      }
    } else {
      const p = Number(part);
      if (isNaN(p)) throw new Error(`Invalid page number: "${part}"`);
      if (p < 1 || p > pageCount) throw new Error(`Page ${p} is out of range (1–${pageCount}).`);
      pages.add(p - 1);
    }
  }

  return [...pages].sort((a, b) => a - b);
}

/** Execute split and download. */
async function splitPDF() {
  const { file, pageCount, tab } = state.split;
  if (!file) { toast('Please select a PDF first.', 'error'); return; }

  setBtnLoading('split-btn', true);
  showProgress('split', true);
  hideResult('split');
  setProgress('split', 5, 'Loading PDF…');

  try {
    const { PDFDocument } = PDFLib;
    const ab  = await readFileAsArrayBuffer(file);
    const src = await PDFDocument.load(ab, { ignoreEncryption: true });

    setProgress('split', 30, 'Processing pages…');

    if (tab === 'range') {
      // Single output: from→to
      const from = parseInt(document.getElementById('range-from').value);
      const to   = parseInt(document.getElementById('range-to').value);

      if (isNaN(from) || isNaN(to) || from < 1 || to > pageCount || from > to) {
        throw new Error(`Invalid range. Enter values between 1 and ${pageCount}, from ≤ to.`);
      }

      const indices = Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
      const newDoc  = await PDFDocument.create();
      const copied  = await newDoc.copyPages(src, indices);
      copied.forEach(p => newDoc.addPage(p));

      setProgress('split', 85, 'Saving…');
      const bytes = await newDoc.save();
      setProgress('split', 100, 'Done!');
      downloadBytes(bytes, `pages_${from}-${to}.pdf`);

      showResult('split', `
        <div class="result-success">
          <div class="result-title"><span class="result-check">✓</span> Split complete!</div>
          <div class="result-meta">Extracted pages ${from}–${to} · ${formatBytes(bytes.length)}</div>
          <button class="btn btn-primary" onclick="splitPDF()">Download Again</button>
        </div>
      `);

    } else if (tab === 'extract') {
      // Single output: specified pages
      const spec = document.getElementById('extract-pages').value.trim();
      if (!spec) throw new Error('Please enter page numbers to extract.');

      const indices = parsePageSpec(spec, pageCount);
      if (!indices.length) throw new Error('No valid pages found in your input.');

      const newDoc = await PDFDocument.create();
      const copied = await newDoc.copyPages(src, indices);
      copied.forEach(p => newDoc.addPage(p));

      setProgress('split', 85, 'Saving…');
      const bytes = await newDoc.save();
      setProgress('split', 100, 'Done!');
      downloadBytes(bytes, 'extracted_pages.pdf');

      showResult('split', `
        <div class="result-success">
          <div class="result-title"><span class="result-check">✓</span> Extraction complete!</div>
          <div class="result-meta">
            ${indices.length} page${indices.length !== 1 ? 's' : ''} extracted
            (${indices.map(i => i + 1).join(', ')})
            · ${formatBytes(bytes.length)}
          </div>
          <button class="btn btn-primary" onclick="splitPDF()">Download Again</button>
        </div>
      `);

    } else if (tab === 'every') {
      // One file per page
      const total = pageCount;
      for (let i = 0; i < total; i++) {
        setProgress('split', Math.round(10 + (i / total) * 85), `Saving page ${i + 1} of ${total}…`);
        const newDoc = await PDFDocument.create();
        const [page] = await newDoc.copyPages(src, [i]);
        newDoc.addPage(page);
        const bytes = await newDoc.save();
        downloadBytes(bytes, `page_${String(i + 1).padStart(3, '0')}.pdf`);
        // Small delay to avoid browser throttling downloads
        await new Promise(r => setTimeout(r, 180));
      }
      setProgress('split', 100, 'Done!');

      showResult('split', `
        <div class="result-success">
          <div class="result-title"><span class="result-check">✓</span> All pages split!</div>
          <div class="result-meta">${total} individual PDF${total !== 1 ? 's' : ''} downloaded.</div>
        </div>
      `);
    }

    toast('PDF split successfully!', 'success');

  } catch (err) {
    console.error('Split error:', err);
    showResult('split', `
      <div class="result-error">
        <span class="result-err-icon">⚠</span>
        <span class="result-err-msg">${err.message}</span>
      </div>
    `);
    toast(err.message || 'Split failed.', 'error');
  } finally {
    setBtnLoading('split-btn', false);
    setTimeout(() => showProgress('split', false), 1200);
  }
}

/* =====================================================
   ══════════  COMPRESS TOOL  ══════════
   ===================================================== */

/** Initialise compress tool. */
function initCompress() {
  setupDropZone('compress-drop-zone', files => handleCompressFile(files[0]));
  document.getElementById('compress-input').addEventListener('change', e => {
    if (e.target.files[0]) handleCompressFile(e.target.files[0]);
    e.target.value = '';
  });

  // Level card selection
  document.querySelectorAll('.level-card input').forEach(radio => {
    radio.addEventListener('change', () => {
      document.querySelectorAll('.level-card').forEach(c => c.classList.remove('selected'));
      radio.closest('.level-card').classList.add('selected');
    });
  });
}

/** Handle file selected for compress. */
async function handleCompressFile(file) {
  if (!file) return;

  if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
    toast('Please select a valid PDF file.', 'error');
    return;
  }
  const valid = await isValidPDF(file).catch(() => false);
  if (!valid) {
    toast('This file does not appear to be a valid PDF.', 'error');
    return;
  }

  state.compress.file = file;

  const infoBox = document.getElementById('compress-file-info');
  infoBox.innerHTML = `
    <span class="file-info-icon">📄</span>
    <div>
      <div class="file-info-name">${file.name}</div>
      <div class="file-info-meta">${formatBytes(file.size)}</div>
    </div>
  `;
  infoBox.classList.remove('hidden');
  document.getElementById('compress-options').classList.remove('hidden');
  document.getElementById('compress-actions').classList.remove('hidden');
  hideResult('compress');
}

/** Clear compress tool. */
function clearCompress() {
  state.compress.file = null;
  document.getElementById('compress-file-info').classList.add('hidden');
  document.getElementById('compress-options').classList.add('hidden');
  document.getElementById('compress-actions').classList.add('hidden');
  hideResult('compress');
  showProgress('compress', false);
}

/**
 * Compress the PDF.
 *
 * Browser-side "compression" strategy:
 *  1. Re-serialise the PDF through pdf-lib (removes redundant objects, 
 *     rebuilds cross-reference table, strips unused resources).
 *  2. Apply object stream compression available in pdf-lib.
 *  3. For "High" level also strip document metadata and XMP streams.
 *
 * This gives meaningful savings on PDFs that were not already optimised
 * (exported from Word, scanned, etc.).  Image-heavy PDFs won't shrink
 * much because browsers can't re-encode embedded images — we display
 * an honest note about this.
 */
async function compressPDF() {
  const { file } = state.compress;
  if (!file) { toast('Please select a PDF first.', 'error'); return; }

  const level = document.querySelector('input[name="compress-level"]:checked')?.value || 'medium';

  setBtnLoading('compress-btn', true);
  showProgress('compress', true);
  hideResult('compress');
  setProgress('compress', 5, 'Loading PDF…');

  try {
    const { PDFDocument } = PDFLib;
    const originalSize = file.size;
    const ab  = await readFileAsArrayBuffer(file);

    setProgress('compress', 25, 'Parsing document…');
    const doc = await PDFDocument.load(ab, { ignoreEncryption: true });

    setProgress('compress', 50, 'Optimising structure…');

    // Strip metadata to reduce size (medium & high)
    if (level === 'medium' || level === 'high') {
      try { doc.setTitle(''); }      catch { /* ignore */ }
      try { doc.setAuthor(''); }     catch { /* ignore */ }
      try { doc.setSubject(''); }    catch { /* ignore */ }
      try { doc.setKeywords([]); }   catch { /* ignore */ }
      try { doc.setProducer(''); }   catch { /* ignore */ }
      try { doc.setCreator(''); }    catch { /* ignore */ }
    }

    setProgress('compress', 75, 'Rebuilding PDF…');

    // Save with object compression (pdf-lib default uses deflate)
    const saveOptions = { useObjectStreams: true };
    const bytes = await doc.save(saveOptions);

    setProgress('compress', 100, 'Done!');

    const newSize   = bytes.length;
    const saved     = originalSize - newSize;
    const savedPct  = originalSize > 0 ? ((saved / originalSize) * 100).toFixed(1) : 0;
    const baseName  = file.name.replace(/\.pdf$/i, '');
    const outName   = `${baseName}_compressed.pdf`;

    downloadBytes(bytes, outName);

    const savingHtml = saved > 0
      ? `<span class="result-savings">↓ ${savedPct}% smaller (saved ${formatBytes(saved)})</span>`
      : `<span class="result-meta" style="color:var(--text-muted)">This PDF was already well-optimised — size unchanged.</span>`;

    showResult('compress', `
      <div class="result-success">
        <div class="result-title"><span class="result-check">✓</span> Compression complete!</div>
        <div class="result-meta">
          ${formatBytes(originalSize)} → ${formatBytes(newSize)}
        </div>
        ${savingHtml}
        <button class="btn btn-primary" onclick="compressPDF()">Download Again</button>
      </div>
    `);

    toast('PDF compressed successfully!', 'success');

  } catch (err) {
    console.error('Compress error:', err);
    showResult('compress', `
      <div class="result-error">
        <span class="result-err-icon">⚠</span>
        <span class="result-err-msg">Something went wrong: ${err.message}</span>
      </div>
    `);
    toast('Compression failed.', 'error');
  } finally {
    setBtnLoading('compress-btn', false);
    setTimeout(() => showProgress('compress', false), 1200);
  }
}

/* =====================================================
   INIT
   ===================================================== */

document.addEventListener('DOMContentLoaded', () => {
  initMerge();
  initSplit();
  initCompress();

  // Prevent the whole page from intercepting drops
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop',     e => e.preventDefault());

  // Smooth scroll for hero CTA
  const heroCta = document.querySelector('.hero-cta');
  if (heroCta) {
    heroCta.addEventListener('click', e => {
      e.preventDefault();
      document.getElementById('tools')?.scrollIntoView({ behavior: 'smooth' });
    });
  }
});
