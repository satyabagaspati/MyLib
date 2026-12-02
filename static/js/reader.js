/**
 * MyLib - Immersive Reader Engine (Unified Native PDF.js Architecture)
 * Unified page navigation bar, real-time scroll sync, permanent highlights,
 * quote notes, page bookmarks, two-page spread view, and annotations hub.
 */

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/static/js/pdf.worker.min.js';
}

const readerState = {
  bookId: null,
  book: null,
  currentPage: 1,
  totalPages: 1,
  bookmarks: [],
  notes: [],
  highlights: [],
  activeTab: 'all',
  drawerOpen: true,
  selectedNoteColor: '#fef08a',
  saveDebounceTimer: null,
  currentSelection: null,
  editingNoteId: null,
  twoPageView: false
};

const pdfState = {
  doc: null,
  scale: 1.0,
  baseWidth: 595,
  baseHeight: 842,
  renderedPages: new Set(),
  renderingPages: new Set(),
  renderGeneration: 0,
  observer: null,
  scrollObserver: null,
  isProgrammaticScroll: false,
  scrollTimeout: null
};

const LEGACY_TAG_MAP = {
  'Catatan': 'Note',
  'Kutipan': 'Quote',
  'Ide': 'Idea',
  'Poin Penting': 'Key Point',
  'Ringkasan': 'Summary'
};

function normalizeNoteTag(tag) {
  const raw = String(tag || 'Note').trim();
  const mapped = LEGACY_TAG_MAP[raw] || raw;
  const valid = ['Note', 'Quote', 'Idea', 'Key Point', 'Summary'];
  return valid.includes(mapped) ? mapped : 'Note';
}

function setNoteColorSwatchUI(hexColor) {
  const norm = String(hexColor || '#fef08a').trim().toLowerCase();
  document.querySelectorAll('#noteColorSwatches .color-swatch').forEach(sw => {
    const styleAttr = (sw.getAttribute('style') || '').toLowerCase();
    const hexMatch = styleAttr.match(/#[0-9a-f]{6}/i);
    const swHex = hexMatch ? hexMatch[0].toLowerCase() : '';
    sw.classList.toggle('active', Boolean(norm && swHex === norm));
  });
}

function resetReaderForms() {
  readerState.editingNoteId = null;
  readerState.selectedNoteColor = '#fef08a';
  setNoteColorSwatchUI('#fef08a');

  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const tagEl = document.getElementById('selectNoteTag');
  const checkLink = document.getElementById('checkNoteLinkPage');
  const pageFilter = document.getElementById('selectNotePageFilter');
  const bmTitle = document.getElementById('inputBookmarkTitle');
  const btnSubmit = document.getElementById('btnSubmitNote');
  const btnCancel = document.getElementById('btnCancelEditNote');

  if (contentEl) contentEl.value = '';
  if (titleEl) titleEl.value = '';
  if (tagEl) tagEl.value = 'Note';
  if (checkLink) checkLink.checked = true;
  if (pageFilter) pageFilter.value = 'all';
  if (bmTitle) bmTitle.value = '';
  if (btnCancel) btnCancel.style.display = 'none';
  if (btnSubmit) {
    btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Save Note</span>`;
  }
}

// ============================================================================
// OPEN & CLOSE READER
// ============================================================================
async function openReader(bookId, targetPage = 1) {
  try {
    const res = await fetch(`/api/books/${bookId}`);
    const data = await res.json();
    if (!data.success || !data.book) {
      showToast('Failed to load book.', 'error');
      return;
    }

    readerState.bookId = bookId;
    readerState.book = data.book;
    readerState.bookmarks = data.book.bookmarks || [];
    readerState.notes = data.book.notes || [];
    readerState.highlights = data.book.highlights || [];
    readerState.editingNoteId = null;

    if (!readerState.highlights || readerState.highlights.length === 0) {
      try {
        const hlRes = await fetch(`/api/books/${bookId}/highlights`);
        const hlData = await hlRes.json();
        if (hlData.success) {
          readerState.highlights = hlData.highlights || [];
        }
      } catch (_) {}
    }

    document.getElementById('readerBookTitle').textContent = data.book.title;
    document.getElementById('readerBookAuthor').textContent = data.book.author;

    updateReaderStarIcon(data.book.is_favorite === 1);
    populateReaderBookInfo(data.book);

    const container = document.getElementById('readerContainer');
    container.classList.add('active');

    resetReaderForms();
    const spinnerEl = document.getElementById('pdfLoadingSpinner');
    if (spinnerEl) {
      spinnerEl.innerHTML = `
        <div class="spinner"></div>
        <div style="font-size:0.88rem; font-weight:600; margin-top:12px; color:#f8fafc;">Loading PDF Ebook...</div>
      `;
      spinnerEl.style.display = 'flex';
    }
    document.getElementById('pdfPagesWrapper').innerHTML = '';

    await loadPdfDocument(bookId, targetPage || data.book.current_page || 1);

    updateToolbarBadges();
    switchDrawerTab('all');
    setupReaderEventListeners();

  } catch (err) {
    console.error('Error opening reader:', err);
    showToast('An error occurred while opening the book.', 'error');
  }
}

async function closeReader() {
  const container = document.getElementById('readerContainer');
  if (!readerState.bookId && (!container || !container.classList.contains('active'))) {
    return;
  }
  cleanupReaderEventListeners();
  hideSelectionTooltip();

  if (pdfState.observer) pdfState.observer.disconnect();
  if (pdfState.scrollObserver) pdfState.scrollObserver.disconnect();

  await saveReadingProgress();

  container.classList.remove('active');

  pdfState.renderGeneration++;
  if (pdfState.doc) {
    try { pdfState.doc.destroy(); } catch (_) {}
    pdfState.doc = null;
  }
  pdfState.renderedPages.clear();
  pdfState.renderingPages.clear();
  document.getElementById('pdfPagesWrapper').innerHTML = '';

  readerState.bookId = null;
  readerState.book = null;
  readerState.highlights = [];
  readerState.notes = [];
  readerState.bookmarks = [];
  readerState.twoPageView = false;
  resetReaderForms();

  const btn2P = document.getElementById('btnToggleTwoPage');
  if (btn2P) btn2P.classList.remove('active');
  const lbl2P = document.getElementById('labelTwoPage');
  if (lbl2P) lbl2P.textContent = '2 Pgs';
  const pagesWrapper = document.getElementById('pdfPagesWrapper');
  if (pagesWrapper) {
    pagesWrapper.classList.remove('two-page-mode');
    pagesWrapper.style.maxWidth = '100%';
  }

  const allNotesView = document.getElementById('allNotesView');
  if (allNotesView && allNotesView.style.display !== 'none') {
    if (typeof loadAllAnnotations === 'function') loadAllAnnotations();
  }
  await Promise.all([loadBooks(), loadStats()]);
}

// ============================================================================
// PDF.JS DOCUMENT & PAGE RENDERING
// ============================================================================
async function loadPdfDocument(bookId, initialPage = 1) {
  pdfState.renderGeneration++;
  const loadGen = pdfState.renderGeneration;
  try {
    const loadingTask = pdfjsLib.getDocument({
      url: `/api/books/${bookId}/pdf`,
      disableAutoFetch: false,
      disableStream: false
    });

    pdfState.doc = await loadingTask.promise;
    if (loadGen !== pdfState.renderGeneration || !pdfState.doc) return;
    readerState.totalPages = pdfState.doc.numPages;

    if (readerState.book && readerState.book.total_pages !== readerState.totalPages) {
      readerState.book.total_pages = readerState.totalPages;
      const infoTotalEl = document.getElementById('infoTotalPages');
      if (infoTotalEl) infoTotalEl.textContent = `${readerState.totalPages} Pages`;
      fetch(`/api/books/${bookId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ total_pages: readerState.totalPages })
      }).catch(() => {});
    }

    document.getElementById('readerTotalPages').textContent = readerState.totalPages;
    document.getElementById('readerPageSlider').max = readerState.totalPages;

    const firstPage = await pdfState.doc.getPage(1);
    if (loadGen !== pdfState.renderGeneration || !pdfState.doc) return;
    const unscaledViewport = firstPage.getViewport({ scale: 1.0 });
    pdfState.baseWidth = unscaledViewport.width;
    pdfState.baseHeight = unscaledViewport.height;

    const scrollContainer = document.getElementById('pdfViewerScrollContainer');
    if (readerState.twoPageView) {
      const availableWidth = Math.max(600, (scrollContainer.clientWidth || 1000) - 72);
      pdfState.scale = Math.min(2.0, Math.max(0.4, (availableWidth / 2) / pdfState.baseWidth));
    } else {
      const availableWidth = Math.max(480, (scrollContainer.clientWidth || 900) - 64);
      pdfState.scale = Math.min(2.0, Math.max(0.6, availableWidth / pdfState.baseWidth));
    }
    updateZoomLabel();

    buildPageSlots();
    setupPageObservers();

    document.getElementById('pdfLoadingSpinner').style.display = 'none';

    const pageToOpen = Math.min(Math.max(1, parseInt(initialPage) || 1), readerState.totalPages);
    scrollToPage(pageToOpen, false);

  } catch (err) {
    console.error('Error in loadPdfDocument:', err);
    document.getElementById('pdfLoadingSpinner').innerHTML = `
      <div style="color:#ef4444; font-weight:700;">Failed to load PDF file</div>
      <div style="font-size:0.8rem; color:#94a3b8; margin-top:6px;">Please verify the PDF file or try opening via the 'Open App' button.</div>
    `;
  }
}

function buildPageSlots() {
  const wrapper = document.getElementById('pdfPagesWrapper');
  wrapper.innerHTML = '';

  const slotW = Math.floor(pdfState.baseWidth * pdfState.scale);
  const slotH = Math.floor(pdfState.baseHeight * pdfState.scale);

  if (readerState.twoPageView) {
    wrapper.classList.add('two-page-mode');
    wrapper.style.maxWidth = `${Math.floor(slotW * 2 + 40)}px`;
  } else {
    wrapper.classList.remove('two-page-mode');
    wrapper.style.maxWidth = '100%';
  }

  for (let num = 1; num <= readerState.totalPages; num++) {
    const slot = document.createElement('div');
    slot.id = `page-slot-${num}`;
    slot.className = 'pdf-page-slot';
    slot.dataset.pageNumber = num;
    slot.style.width = `${slotW}px`;
    slot.style.height = `${slotH}px`;
    slot.innerHTML = `<div style="font-size:0.75rem; color:#94a3b8; font-weight:600;">Page ${num}</div>`;
    wrapper.appendChild(slot);
  }
}

function setupPageObservers() {
  const scrollContainer = document.getElementById('pdfViewerScrollContainer');

  if (pdfState.observer) pdfState.observer.disconnect();
  pdfState.observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      const pageNum = parseInt(entry.target.dataset.pageNumber);
      if (entry.isIntersecting) {
        renderPage(pageNum);
      }
    });
  }, {
    root: scrollContainer,
    rootMargin: '400px 0px 400px 0px'
  });

  if (pdfState.scrollObserver) pdfState.scrollObserver.disconnect();
  pdfState.scrollObserver = new IntersectionObserver((entries) => {
    if (pdfState.isProgrammaticScroll) return;

    let bestEntry = null;
    let maxRatio = 0;

    entries.forEach(entry => {
      if (entry.isIntersecting && entry.intersectionRatio > maxRatio) {
        maxRatio = entry.intersectionRatio;
        bestEntry = entry;
      }
    });

    if (bestEntry && maxRatio > 0.15) {
      const pageNum = parseInt(bestEntry.target.dataset.pageNumber);
      if (pageNum && pageNum !== readerState.currentPage) {
        setCurrentPageUI(pageNum, true);
      }
    }
  }, {
    root: scrollContainer,
    threshold: [0.15, 0.4, 0.6, 0.8]
  });

  document.querySelectorAll('.pdf-page-slot').forEach(slot => {
    pdfState.observer.observe(slot);
    pdfState.scrollObserver.observe(slot);
  });
}

async function renderPage(pageNum) {
  if (!pdfState.doc) return;
  if (pdfState.renderedPages.has(pageNum) || pdfState.renderingPages.has(pageNum)) return;

  const gen = pdfState.renderGeneration;
  pdfState.renderingPages.add(pageNum);

  try {
    const page = await pdfState.doc.getPage(pageNum);
    if (gen !== pdfState.renderGeneration || !pdfState.doc) return;

    const viewport = page.getViewport({ scale: pdfState.scale });
    const slot = document.getElementById(`page-slot-${pageNum}`);
    if (!slot) return;

    const outputScale = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page-canvas';
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext('2d');
    ctx.scale(outputScale, outputScale);

    const renderContext = {
      canvasContext: ctx,
      viewport: viewport
    };

    await page.render(renderContext).promise;
    if (gen !== pdfState.renderGeneration || !pdfState.doc) return;

    slot.innerHTML = '';
    slot.appendChild(canvas);

    slot.style.width = `${Math.floor(viewport.width)}px`;
    slot.style.height = `${Math.floor(viewport.height)}px`;

    // 1. Transparent Text Layer
    const textLayerDiv = document.createElement('div');
    textLayerDiv.className = 'textLayer';
    textLayerDiv.style.width = `${Math.floor(viewport.width)}px`;
    textLayerDiv.style.height = `${Math.floor(viewport.height)}px`;
    textLayerDiv.style.setProperty('--scale-factor', viewport.scale);
    slot.appendChild(textLayerDiv);

    try {
      const textContent = await page.getTextContent();
      if (gen !== pdfState.renderGeneration || !pdfState.doc) return;
      await pdfjsLib.renderTextLayer({
        textContentSource: textContent,
        container: textLayerDiv,
        viewport: viewport,
        textDivs: []
      }).promise;
      if (gen !== pdfState.renderGeneration || !pdfState.doc) return;
    } catch (e) {
      console.warn(`TextLayer render warning on page ${pageNum}:`, e);
    }

    // 2. Highlight Overlay Layer
    const hlLayerDiv = document.createElement('div');
    hlLayerDiv.id = `hl-layer-${pageNum}`;
    hlLayerDiv.className = 'highlight-overlay-layer';
    hlLayerDiv.style.position = 'absolute';
    hlLayerDiv.style.left = '0';
    hlLayerDiv.style.top = '0';
    hlLayerDiv.style.width = '100%';
    hlLayerDiv.style.height = '100%';
    hlLayerDiv.style.pointerEvents = 'none';
    hlLayerDiv.style.mixBlendMode = 'multiply';
    hlLayerDiv.style.zIndex = '1';
    slot.appendChild(hlLayerDiv);

    applyPageHighlights(pageNum);

    pdfState.renderedPages.add(pageNum);
  } catch (err) {
    console.error(`Error rendering page ${pageNum}:`, err);
  } finally {
    if (gen === pdfState.renderGeneration) {
      pdfState.renderingPages.delete(pageNum);
    }
  }
}

// ============================================================================
// HIGHLIGHT OVERLAYS ON PAGE
// ============================================================================
function applyPageHighlights(pageNum) {
  const layer = document.getElementById(`hl-layer-${pageNum}`);
  const slot = document.getElementById(`page-slot-${pageNum}`);
  if (!layer || !slot) return;

  layer.innerHTML = '';

  const textLayer = slot.querySelector('.textLayer');
  if (textLayer) {
    textLayer.querySelectorAll('span').forEach(s => {
      if (s.style.backgroundColor) s.style.backgroundColor = '';
      if (s.style.opacity) s.style.opacity = '';
    });
  }

  const pageHighlights = (readerState.highlights || []).filter(h => h.page_number === pageNum);
  if (pageHighlights.length === 0) return;

  pageHighlights.forEach(hl => {
    let rendered = false;

    if (hl.position_data) {
      try {
        const rects = typeof hl.position_data === 'string' ? JSON.parse(hl.position_data) : hl.position_data;
        if (Array.isArray(rects) && rects.length > 0) {
          rects.forEach(r => {
            const mark = document.createElement('div');
            mark.className = 'pdf-highlight-mark';
            mark.style.position = 'absolute';
            mark.style.left = `${(r.x * 100).toFixed(2)}%`;
            mark.style.top = `${(r.y * 100).toFixed(2)}%`;
            mark.style.width = `${(r.w * 100).toFixed(2)}%`;
            mark.style.height = `${(r.h * 100).toFixed(2)}%`;
            mark.style.backgroundColor = hl.color || '#fef08a';
            mark.style.mixBlendMode = 'multiply';
            mark.style.borderRadius = '2px';
            mark.style.pointerEvents = 'none';
            mark.title = `Highlight: "${(hl.text_content || '').slice(0, 60)}..."`;
            layer.appendChild(mark);
          });
          rendered = true;
        }
      } catch (_) {}
    }

    if (!rendered && hl.text_content && textLayer) {
      const slotRect = slot.getBoundingClientRect();
      const spans = textLayer.querySelectorAll('span');
      const cleanContent = hl.text_content.trim().toLowerCase();

      spans.forEach(s => {
        const txt = (s.textContent || '').trim().toLowerCase();
        if (txt && (cleanContent.includes(txt) || txt.includes(cleanContent))) {
          const spanRect = s.getBoundingClientRect();
          if (spanRect.width > 2 && spanRect.height > 2 && slotRect.width > 0 && slotRect.height > 0) {
            const mark = document.createElement('div');
            mark.className = 'pdf-highlight-mark';
            mark.style.position = 'absolute';
            mark.style.left = `${((spanRect.left - slotRect.left) / slotRect.width * 100).toFixed(2)}%`;
            mark.style.top = `${((spanRect.top - slotRect.top) / slotRect.height * 100).toFixed(2)}%`;
            mark.style.width = `${(spanRect.width / slotRect.width * 100).toFixed(2)}%`;
            mark.style.height = `${(spanRect.height / slotRect.height * 100).toFixed(2)}%`;
            mark.style.backgroundColor = hl.color || '#fef08a';
            mark.style.mixBlendMode = 'multiply';
            mark.style.borderRadius = '2px';
            mark.style.pointerEvents = 'none';
            mark.title = `Highlight: "${(hl.text_content || '').slice(0, 60)}..."`;
            layer.appendChild(mark);
            rendered = true;
          }
        }
      });
    }
  });
}

function reapplyAllVisibleHighlights() {
  pdfState.renderedPages.forEach(p => {
    applyPageHighlights(p);
  });
}

// ============================================================================
// TEXT SELECTION & FLOATING HIGHLIGHT TOOLTIP
// ============================================================================
function setupReaderEventListeners() {
  window.removeEventListener('keydown', handleReaderKeydown);
  window.addEventListener('keydown', handleReaderKeydown);

  document.removeEventListener('mouseup', handleTextSelectionEnd);
  document.addEventListener('mouseup', handleTextSelectionEnd);
  document.removeEventListener('touchend', handleTextSelectionEnd);
  document.addEventListener('touchend', handleTextSelectionEnd);

  document.removeEventListener('mousedown', handleDismissTooltipOnOutsideClick);
  document.addEventListener('mousedown', handleDismissTooltipOnOutsideClick);
}

function cleanupReaderEventListeners() {
  window.removeEventListener('keydown', handleReaderKeydown);
  document.removeEventListener('mouseup', handleTextSelectionEnd);
  document.removeEventListener('touchend', handleTextSelectionEnd);
  document.removeEventListener('mousedown', handleDismissTooltipOnOutsideClick);
}

function handleDismissTooltipOnOutsideClick(e) {
  const tooltip = document.getElementById('textSelectionTooltip');
  if (!tooltip || !tooltip.classList.contains('active')) return;

  if (tooltip.contains(e.target)) {
    return;
  }

  setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      hideSelectionTooltip();
    }
  }, 60);
}

function handleTextSelectionEnd(e) {
  if (e && e.target && e.target.closest && e.target.closest('#textSelectionTooltip')) {
    return;
  }

  setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      hideSelectionTooltip();
      return;
    }

    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) {
      hideSelectionTooltip();
      return;
    }

    const range = sel.getRangeAt(0);
    let container = range.commonAncestorContainer;
    if (container.nodeType === Node.TEXT_NODE) {
      container = container.parentElement;
    }
    const slot = container.closest('.pdf-page-slot') ||
      (sel.anchorNode && (sel.anchorNode.closest ? sel.anchorNode.closest('.pdf-page-slot') : sel.anchorNode.parentElement?.closest('.pdf-page-slot')));

    if (!slot) return;

    const pageNum = parseInt(slot.dataset.pageNumber);
    if (!pageNum) return;

    const clientRects = range.getClientRects();
    const slotRect = slot.getBoundingClientRect();
    const rects = [];

    for (let i = 0; i < clientRects.length; i++) {
      const cr = clientRects[i];
      if (cr.width > 2 && cr.height > 2) {
        rects.push({
          x: (cr.left - slotRect.left) / slotRect.width,
          y: (cr.top - slotRect.top) / slotRect.height,
          w: cr.width / slotRect.width,
          h: cr.height / slotRect.height
        });
      }
    }

    if (rects.length === 0) {
      const br = range.getBoundingClientRect();
      if (br.width > 2 && br.height > 2) {
        rects.push({
          x: (br.left - slotRect.left) / slotRect.width,
          y: (br.top - slotRect.top) / slotRect.height,
          w: br.width / slotRect.width,
          h: br.height / slotRect.height
        });
      }
    }

    readerState.currentSelection = {
      pageNum: pageNum,
      text: selectedText,
      rects: rects
    };

    const boundRect = range.getBoundingClientRect();
    const tooltip = document.getElementById('textSelectionTooltip');
    if (!tooltip) return;

    let left = boundRect.left + (boundRect.width / 2) - 130;
    left = Math.max(14, Math.min(window.innerWidth - 310, left));

    let top = boundRect.top - 46;
    if (top < 65) {
      top = boundRect.bottom + 8;
    }

    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
    tooltip.classList.add('active');
  }, 30);
}

function hideSelectionTooltip() {
  const tooltip = document.getElementById('textSelectionTooltip');
  if (tooltip) {
    tooltip.classList.remove('active');
  }
  readerState.currentSelection = null;
}

async function applyHighlightFromSelection(color = '#fef08a') {
  if (!readerState.currentSelection || !readerState.bookId) {
    hideSelectionTooltip();
    return;
  }

  const { pageNum, text, rects } = readerState.currentSelection;

  try {
    const res = await fetch(`/api/books/${readerState.bookId}/highlights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_number: pageNum,
        text_content: text,
        color: color,
        position_data: JSON.stringify(rects),
        note: ''
      })
    });
    const data = await res.json();
    if (data.success && data.highlight) {
      readerState.highlights.unshift(data.highlight);
      applyPageHighlights(pageNum);

      if (window.getSelection) {
        window.getSelection().removeAllRanges();
      }
      hideSelectionTooltip();

      updateToolbarBadges();
      renderDrawerAllAnnotations();
      renderDrawerHighlights();

      showToast('Highlight saved 🖍️', 'success');
      loadStats();
    } else {
      showToast(data.error || 'Failed to save highlight.', 'error');
    }
  } catch (err) {
    console.error('Error saving highlight:', err);
    showToast('Error saving highlight.', 'error');
  }
}

// User clicks "Quote Note" on the floating tooltip (Pastel Pink #fbcfe8)
async function createNoteFromSelection() {
  if (!readerState.currentSelection || !readerState.bookId) {
    hideSelectionTooltip();
    return;
  }

  const { pageNum, text, rects } = readerState.currentSelection;
  const quoteHlColor = '#fbcfe8';

  try {
    const res = await fetch(`/api/books/${readerState.bookId}/highlights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_number: pageNum,
        text_content: text,
        color: quoteHlColor,
        position_data: JSON.stringify(rects || []),
        note: 'Quoted to note'
      })
    });
    const data = await res.json();
    if (data.success && data.highlight) {
      readerState.highlights.unshift(data.highlight);
      applyPageHighlights(pageNum);
      updateToolbarBadges();
      renderDrawerHighlights();
      renderDrawerAllAnnotations();
      loadStats();
    }
  } catch (err) {
    console.error('Error auto-highlighting quote on ebook:', err);
  }

  if (window.getSelection) {
    window.getSelection().removeAllRanges();
  }
  hideSelectionTooltip();

  openReaderNotes();

  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const tagEl = document.getElementById('selectNoteTag');
  const checkLink = document.getElementById('checkNoteLinkPage');
  const labelPage = document.getElementById('noteCurrentPageLabel');

  readerState.editingNoteId = null;
  readerState.selectedNoteColor = quoteHlColor;
  setNoteColorSwatchUI(quoteHlColor);

  const btnSubmit = document.getElementById('btnSubmitNote');
  if (btnSubmit) {
    btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Save Note</span>`;
  }
  const btnCancel = document.getElementById('btnCancelEditNote');
  if (btnCancel) btnCancel.style.display = 'none';

  if (contentEl) {
    contentEl.value = `"${text}"\n\n`;
    contentEl.focus();
  }
  if (titleEl) {
    titleEl.value = `Quote Page ${pageNum}`;
  }
  if (tagEl) {
    tagEl.value = 'Quote';
  }
  if (checkLink) {
    checkLink.checked = true;
  }
  if (labelPage) {
    labelPage.textContent = pageNum;
  }

  showToast('Text highlighted in pastel pink & copied to note 🌸📝', 'success');
}

// ============================================================================
// SINGLE UNIFIED NAVIGATION & REAL-TIME SYNCHRONIZATION
// ============================================================================
function setCurrentPageUI(pageNum, updateSlider = true, scheduleSave = true) {
  pageNum = Math.max(1, Math.min(parseInt(pageNum) || 1, readerState.totalPages));
  readerState.currentPage = pageNum;

  const inputEl = document.getElementById('readerPageInput');
  const sliderEl = document.getElementById('readerPageSlider');
  if (inputEl && document.activeElement !== inputEl) inputEl.value = pageNum;
  if (updateSlider && sliderEl) sliderEl.value = pageNum;

  const bmBadge = document.getElementById('badgeCurrentPageBookmark');
  const hlBadge = document.getElementById('badgeCurrentPageHighlight');
  const noteLabel = document.getElementById('noteCurrentPageLabel');
  if (bmBadge) bmBadge.textContent = `Page ${pageNum}`;
  if (hlBadge) hlBadge.textContent = `Page ${pageNum}`;
  if (noteLabel && !readerState.editingNoteId) {
    const contentEl = document.getElementById('inputNoteContent');
    if (!contentEl || !contentEl.value.trim()) {
      noteLabel.textContent = pageNum;
    }
  }

  if (document.getElementById('selectNotePageFilter')?.value === 'current') {
    renderDrawerNotes();
  }

  if (scheduleSave) {
    clearTimeout(readerState.saveDebounceTimer);
    readerState.saveDebounceTimer = setTimeout(() => {
      saveReadingProgress();
    }, 1000);
  }
}

function scrollToPage(pageNum, smooth = false) {
  pageNum = Math.max(1, Math.min(parseInt(pageNum) || 1, readerState.totalPages));
  setCurrentPageUI(pageNum, true, false);
  clearTimeout(readerState.saveDebounceTimer);

  const slot = document.getElementById(`page-slot-${pageNum}`);
  const scrollContainer = document.getElementById('pdfViewerScrollContainer');

  if (slot && scrollContainer) {
    pdfState.isProgrammaticScroll = true;
    clearTimeout(pdfState.scrollTimeout);

    if (smooth) {
      slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      scrollContainer.addEventListener('scrollend', () => {
        pdfState.isProgrammaticScroll = false;
        clearTimeout(pdfState.scrollTimeout);
      }, { once: true });
    } else {
      scrollContainer.scrollTop = slot.offsetTop - 20;
    }

    pdfState.scrollTimeout = setTimeout(() => {
      pdfState.isProgrammaticScroll = false;
    }, smooth ? 900 : 250);
  }

  renderPage(pageNum);
  if (pageNum > 1) renderPage(pageNum - 1);
  if (pageNum < readerState.totalPages) renderPage(pageNum + 1);
  if (readerState.twoPageView && pageNum + 2 <= readerState.totalPages) {
    renderPage(pageNum + 2);
  }

  saveReadingProgress();
}

function readerJumpPages(step) {
  scrollToPage(readerState.currentPage + step, true);
}

function readerPrevPage() {
  const step = readerState.twoPageView ? 2 : 1;
  if (readerState.currentPage > 1) {
    scrollToPage(Math.max(1, readerState.currentPage - step), true);
  }
}

function readerNextPage() {
  const step = readerState.twoPageView ? 2 : 1;
  if (readerState.currentPage < readerState.totalPages) {
    scrollToPage(Math.min(readerState.totalPages, readerState.currentPage + step), true);
  }
}

function readerOnPageInputChange(val) {
  scrollToPage(val, false);
}

function readerOnSliderDrag(val) {
  const pageNum = Math.max(1, Math.min(parseInt(val) || 1, readerState.totalPages));
  setCurrentPageUI(pageNum, false);

  const slot = document.getElementById(`page-slot-${pageNum}`);
  const scrollContainer = document.getElementById('pdfViewerScrollContainer');
  if (slot && scrollContainer) {
    pdfState.isProgrammaticScroll = true;
    scrollContainer.scrollTop = slot.offsetTop - 20;
    renderPage(pageNum);
    if (readerState.twoPageView && pageNum + 1 <= readerState.totalPages) {
      renderPage(pageNum + 1);
    }
    clearTimeout(pdfState.scrollTimeout);
    pdfState.scrollTimeout = setTimeout(() => {
      pdfState.isProgrammaticScroll = false;
    }, 200);
  }
}

// ============================================================================
// ZOOM & VIEW MODE CONTROLS
// ============================================================================
function updateZoomLabel() {
  const zoomInput = document.getElementById('readerZoomInput');
  if (zoomInput && document.activeElement !== zoomInput) {
    zoomInput.value = `${Math.round(pdfState.scale * 100)}%`;
  }
}

function readerOnZoomInputSubmit(val) {
  if (!val) return;
  const cleaned = String(val).replace(/[^0-9.]/g, '');
  const percent = parseFloat(cleaned);
  if (isNaN(percent) || percent <= 0) {
    updateZoomLabel();
    return;
  }
  const clampedScale = Math.min(3.0, Math.max(0.35, percent / 100));
  applyNewScale(clampedScale);
}

function applyNewScale(newScale) {
  pdfState.scale = Math.min(3.0, Math.max(0.35, newScale));
  updateZoomLabel();

  pdfState.renderGeneration++;

  const slotW = Math.floor(pdfState.baseWidth * pdfState.scale);
  const slotH = Math.floor(pdfState.baseHeight * pdfState.scale);

  const wrapper = document.getElementById('pdfPagesWrapper');
  if (wrapper) {
    if (readerState.twoPageView) {
      wrapper.style.maxWidth = `${Math.floor(slotW * 2 + 40)}px`;
    } else {
      wrapper.style.maxWidth = '100%';
    }
  }

  document.querySelectorAll('.pdf-page-slot').forEach(slot => {
    slot.style.width = `${slotW}px`;
    slot.style.height = `${slotH}px`;
  });

  pdfState.renderedPages.clear();
  pdfState.renderingPages.clear();
  document.querySelectorAll('.pdf-page-slot').forEach(slot => {
    const num = slot.dataset.pageNumber;
    slot.innerHTML = `<div style="font-size:0.75rem; color:#94a3b8; font-weight:600;">Page ${num}</div>`;
  });

  scrollToPage(readerState.currentPage, false);
}

function readerZoomIn() {
  applyNewScale(pdfState.scale + 0.15);
}

function readerZoomOut() {
  applyNewScale(pdfState.scale - 0.15);
}

function readerResetZoom() {
  applyNewScale(1.0);
}

function readerFitWidth() {
  const scrollContainer = document.getElementById('pdfViewerScrollContainer');
  if (!scrollContainer || !pdfState.baseWidth) return;

  if (readerState.twoPageView) {
    const availableWidth = Math.max(600, (scrollContainer.clientWidth || 1000) - 72);
    const fitScale = (availableWidth / 2) / pdfState.baseWidth;
    applyNewScale(fitScale);
  } else {
    const availableWidth = Math.max(480, (scrollContainer.clientWidth || 900) - 64);
    const fitScale = availableWidth / pdfState.baseWidth;
    applyNewScale(fitScale);
  }
}

function toggleTwoPageView() {
  readerState.twoPageView = !readerState.twoPageView;
  const btn = document.getElementById('btnToggleTwoPage');
  const lbl = document.getElementById('labelTwoPage');
  const wrapper = document.getElementById('pdfPagesWrapper');

  if (readerState.twoPageView) {
    if (btn) btn.classList.add('active');
    if (lbl) lbl.textContent = '1 Pg';
    if (wrapper) wrapper.classList.add('two-page-mode');
    showToast('Two-page spread view enabled 📖📖', 'info');
  } else {
    if (btn) btn.classList.remove('active');
    if (lbl) lbl.textContent = '2 Pgs';
    if (wrapper) {
      wrapper.classList.remove('two-page-mode');
      wrapper.style.maxWidth = '100%';
    }
    showToast('Single-page view enabled 📄', 'info');
  }

  readerFitWidth();
}

// Auto-save reading progress
async function saveReadingProgress() {
  if (!readerState.bookId) return;
  try {
    await fetch(`/api/books/${readerState.bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_page: readerState.currentPage })
    });
  } catch (err) {
    console.error('Error auto-saving progress:', err);
  }
}

// Keyboard Navigation in Reader
function handleReaderKeydown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
    return;
  }

  if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    readerPrevPage();
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault();
    readerNextPage();
  } else if (e.key === 'Escape') {
    const tooltip = document.getElementById('textSelectionTooltip');
    if (tooltip && tooltip.classList.contains('active')) {
      hideSelectionTooltip();
      return;
    }
    closeReader();
  } else if (e.key === 'h' || e.key === 'H') {
    openReaderHighlights();
  } else if (e.key === 'n' || e.key === 'N') {
    openReaderNotes();
  } else if (e.key === 'b' || e.key === 'B') {
    openReaderBookmarks();
  } else if (e.key === 'f' || e.key === 'F') {
    toggleFullscreen();
  } else if (e.key === 'd' || e.key === 'D') {
    toggleTwoPageView();
  } else if (e.key === '+' || e.key === '=') {
    readerZoomIn();
  } else if (e.key === '-') {
    readerZoomOut();
  }
}

// ============================================================================
// DRAWER & TAB MANAGEMENT
// ============================================================================
function toggleReaderDrawer() {
  const drawer = document.getElementById('readerDrawer');
  readerState.drawerOpen = !readerState.drawerOpen;
  if (readerState.drawerOpen) {
    drawer.classList.remove('hidden');
  } else {
    drawer.classList.add('hidden');
  }
}

function switchDrawerTab(tab) {
  readerState.activeTab = tab;
  if (!readerState.drawerOpen) {
    toggleReaderDrawer();
  }

  document.querySelectorAll('.drawer-tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tabContentAll').style.display = 'none';
  document.getElementById('tabContentHighlights').style.display = 'none';
  document.getElementById('tabContentBookmarks').style.display = 'none';
  document.getElementById('tabContentNotes').style.display = 'none';
  document.getElementById('tabContentInfo').style.display = 'none';

  if (tab === 'all') {
    document.getElementById('tabAll').classList.add('active');
    document.getElementById('tabContentAll').style.display = 'flex';
    renderDrawerAllAnnotations();
  } else if (tab === 'highlights') {
    document.getElementById('tabHighlights').classList.add('active');
    document.getElementById('tabContentHighlights').style.display = 'flex';
    renderDrawerHighlights();
  } else if (tab === 'notes') {
    document.getElementById('tabNotes').classList.add('active');
    document.getElementById('tabContentNotes').style.display = 'flex';
    renderDrawerNotes();
  } else if (tab === 'bookmarks') {
    document.getElementById('tabBookmarks').classList.add('active');
    document.getElementById('tabContentBookmarks').style.display = 'flex';
    renderBookmarks();
  } else if (tab === 'info') {
    document.getElementById('tabInfo').classList.add('active');
    document.getElementById('tabContentInfo').style.display = 'flex';
  }
}

function openReaderAllAnnotations() {
  const drawer = document.getElementById('readerDrawer');
  readerState.drawerOpen = true;
  drawer.classList.remove('hidden');
  switchDrawerTab('all');
}

function openReaderHighlights() {
  const drawer = document.getElementById('readerDrawer');
  readerState.drawerOpen = true;
  drawer.classList.remove('hidden');
  switchDrawerTab('highlights');
}

function openReaderNotes() {
  const drawer = document.getElementById('readerDrawer');
  readerState.drawerOpen = true;
  drawer.classList.remove('hidden');
  switchDrawerTab('notes');
  setTimeout(() => {
    const noteInput = document.getElementById('inputNoteContent');
    if (noteInput) noteInput.focus();
  }, 120);
}

function openReaderBookmarks() {
  const drawer = document.getElementById('readerDrawer');
  readerState.drawerOpen = true;
  drawer.classList.remove('hidden');
  switchDrawerTab('bookmarks');
  setTimeout(() => {
    const bInput = document.getElementById('inputBookmarkTitle');
    if (bInput) bInput.focus();
  }, 120);
}

function updateToolbarBadges() {
  const hlCount = (readerState.highlights || []).length;
  const ntCount = (readerState.notes || []).length;
  const bmCount = (readerState.bookmarks || []).length;
  const totalAll = hlCount + ntCount + bmCount;

  const aBadge = document.getElementById('barAllCount');
  const hBadge = document.getElementById('barHighlightsCount');
  const nBadge = document.getElementById('barNotesCount');
  const bBadge = document.getElementById('barBookmarksCount');

  const drawerAll = document.getElementById('drawerAllCount');
  const drawerHl = document.getElementById('drawerHighlightsCount');
  const drawerNt = document.getElementById('drawerNotesCount');
  const drawerBm = document.getElementById('drawerBookmarksCount');

  if (aBadge) aBadge.textContent = totalAll;
  if (hBadge) hBadge.textContent = hlCount;
  if (nBadge) nBadge.textContent = ntCount;
  if (bBadge) bBadge.textContent = bmCount;

  if (drawerAll) drawerAll.textContent = totalAll;
  if (drawerHl) drawerHl.textContent = hlCount;
  if (drawerNt) drawerNt.textContent = ntCount;
  if (drawerBm) drawerBm.textContent = bmCount;
}

// ============================================================================
// TAB: ALL ANNOTATIONS FOR THIS BOOK (DRAWER ALL)
// ============================================================================
function renderDrawerAllAnnotations() {
  const listEl = document.getElementById('drawerAllAnnotationsList');
  if (!listEl) return;

  const hls = (readerState.highlights || []).map(h => ({
    id: h.id,
    type: 'highlight',
    page_number: h.page_number,
    content: h.text_content,
    extra: h.note,
    color: h.color || '#fef08a',
    created_at: h.created_at
  }));

  const nts = (readerState.notes || []).map(n => ({
    id: n.id,
    type: 'note',
    page_number: n.page_number,
    content: n.content,
    extra: n.title,
    tag: normalizeNoteTag(n.tag),
    color: n.color || '#fef08a',
    created_at: n.created_at
  }));

  const bms = (readerState.bookmarks || []).map(b => ({
    id: b.id,
    type: 'bookmark',
    page_number: b.page_number,
    content: b.title,
    extra: b.note,
    color: b.color || '#3b82f6',
    created_at: b.created_at
  }));

  const allItems = [...hls, ...nts, ...bms];
  allItems.sort((a, b) => {
    const pageA = a.page_number || 99999;
    const pageB = b.page_number || 99999;
    if (pageA !== pageB) return pageA - pageB;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  updateToolbarBadges();

  if (allItems.length === 0) {
    listEl.innerHTML = `
      <div style="font-size:0.8rem; color:#64748b; text-align:center; padding:2rem 1rem; line-height:1.5;">
        <div style="font-size:1.8rem; margin-bottom:8px;">🖍️ 📝 📑</div>
        No annotations in this book yet.<br>
        <span style="font-size:0.75rem; color:#94a3b8; display:block; margin-top:6px;">
          Select text on any page to highlight it or turn it into a quote note!
        </span>
      </div>
    `;
    return;
  }

  listEl.innerHTML = allItems.map(item => {
    let typeBadge = '';
    const borderLeft = `border-left: 3px solid ${item.color || '#3b82f6'};`;

    if (item.type === 'highlight') {
      typeBadge = `<span style="background:rgba(234, 179, 8, 0.2); color:#facc15; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;">🖍️ Highlight</span>`;
    } else if (item.type === 'note') {
      typeBadge = `<span style="background:rgba(198, 244, 50, 0.16); color:#c6f432; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;">📝 ${escapeHtml(item.tag || 'Note')}</span>`;
    } else if (item.type === 'bookmark') {
      typeBadge = `<span style="background:rgba(16, 185, 129, 0.2); color:#34d399; font-size:0.68rem; font-weight:700; padding:2px 6px; border-radius:4px;">📑 Bookmark</span>`;
    }

    const pageBadge = item.page_number
      ? `<span class="bookmark-page-badge" onclick="scrollToPage(${item.page_number}, true)" title="Jump to page">Pg ${item.page_number}</span>`
      : `<span style="font-size:0.7rem; color:#64748b;">General</span>`;

    return `
      <div class="drawer-action-card" style="${borderLeft} padding:0.75rem; transition:border-color 0.15s ease;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          ${typeBadge}
          ${pageBadge}
        </div>
        ${item.extra ? `<div style="font-size:0.8rem; font-weight:700; color:#f8fafc; margin-bottom:2px;">${escapeHtml(item.extra)}</div>` : ''}
        <div style="font-size:0.8rem; color:#cbd5e1; line-height:1.45; word-break:break-word; max-height:140px; overflow-y:auto; white-space:pre-wrap;">${item.type === 'highlight' ? `<em>"${escapeHtml(item.content)}"</em>` : escapeHtml(item.content)}</div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px; font-size:0.7rem; color:#64748b;">
          <span>${item.created_at ? item.created_at.slice(0, 16) : ''}</span>
          <div style="display:flex; gap:4px;">
            <button class="btn btn-sm" style="padding:1px 8px; font-size:0.68rem; background:rgba(255,255,255,0.08); color:#f8fafc; border:none; border-radius:9999px; cursor:pointer;"
                    onclick="copyReaderAnnotationById('${item.type}', ${item.id})">Copy</button>
            <button class="btn btn-sm" style="padding:1px 8px; font-size:0.68rem; background:rgba(239, 68, 68, 0.15); color:#ef4444; border:none; border-radius:9999px; cursor:pointer;"
                    onclick="deleteAnnotationItem('${item.type}', ${item.id})">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// Safe Copy Helpers
function copyReaderHighlightById(id) {
  const hl = (readerState.highlights || []).find(h => h.id === id);
  if (hl && hl.text_content) {
    copyNoteText(hl.text_content);
  }
}

function copyReaderNoteById(id) {
  const note = (readerState.notes || []).find(n => n.id === id);
  if (note && note.content) {
    copyNoteText(note.content);
  }
}

function copyReaderAnnotationById(type, id) {
  if (type === 'highlight') {
    copyReaderHighlightById(id);
  } else if (type === 'note') {
    copyReaderNoteById(id);
  } else if (type === 'bookmark') {
    const bm = (readerState.bookmarks || []).find(b => b.id === id);
    if (bm && bm.title) {
      copyNoteText(bm.title);
    }
  }
}

function convertHighlightToNoteById(id) {
  const hl = (readerState.highlights || []).find(h => h.id === id);
  if (!hl) return;

  openReaderNotes();
  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const tagEl = document.getElementById('selectNoteTag');
  const checkLink = document.getElementById('checkNoteLinkPage');
  const labelPage = document.getElementById('noteCurrentPageLabel');

  readerState.editingNoteId = null;
  const btnSubmit = document.getElementById('btnSubmitNote');
  if (btnSubmit) {
    btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Save Note</span>`;
  }
  const btnCancel = document.getElementById('btnCancelEditNote');
  if (btnCancel) btnCancel.style.display = 'none';

  if (contentEl) contentEl.value = `"${hl.text_content}"\n\n`;
  if (titleEl) titleEl.value = `Quote Page ${hl.page_number}`;
  if (tagEl) tagEl.value = 'Quote';
  if (checkLink) checkLink.checked = true;
  if (labelPage) labelPage.textContent = hl.page_number;
  if (contentEl) contentEl.focus();
  showToast('Quote copied to note form 📝', 'info');
}

function editReaderNoteById(id) {
  const note = (readerState.notes || []).find(n => n.id === id);
  if (!note) return;

  readerState.editingNoteId = id;
  switchDrawerTab('notes');

  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const tagEl = document.getElementById('selectNoteTag');
  const checkLink = document.getElementById('checkNoteLinkPage');
  const labelPage = document.getElementById('noteCurrentPageLabel');

  if (contentEl) contentEl.value = note.content || '';
  if (titleEl) titleEl.value = note.title || '';
  if (tagEl) tagEl.value = normalizeNoteTag(note.tag);
  if (checkLink) checkLink.checked = !!note.page_number;
  if (labelPage) labelPage.textContent = note.page_number || readerState.currentPage;

  if (note.color) {
    readerState.selectedNoteColor = note.color;
    setNoteColorSwatchUI(note.color);
  }

  const btnSubmit = document.getElementById('btnSubmitNote');
  if (btnSubmit) {
    btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Update Note</span>`;
  }
  const btnCancel = document.getElementById('btnCancelEditNote');
  if (btnCancel) btnCancel.style.display = 'inline-flex';

  if (contentEl) contentEl.focus();
}

function cancelEditNote() {
  readerState.editingNoteId = null;
  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const labelPage = document.getElementById('noteCurrentPageLabel');
  const btnSubmit = document.getElementById('btnSubmitNote');
  const btnCancel = document.getElementById('btnCancelEditNote');

  if (contentEl) contentEl.value = '';
  if (titleEl) titleEl.value = '';
  if (labelPage) labelPage.textContent = readerState.currentPage;
  if (btnSubmit) {
    btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Save Note</span>`;
  }
  if (btnCancel) btnCancel.style.display = 'none';
}

async function deleteAnnotationItem(type, id) {
  if (type === 'highlight') {
    await deleteHighlightItem(id);
  } else if (type === 'note') {
    await deleteNoteItem(id);
  } else if (type === 'bookmark') {
    await deleteBookmarkItem(id);
  }
}

// Export All Annotations for the Current Book to Markdown (.md)
function exportCurrentBookAnnotations() {
  if (!readerState.book) return;

  const bTitle = readerState.book.title || 'Book';
  const bAuthor = readerState.book.author || 'Author';

  const hls = readerState.highlights || [];
  const nts = readerState.notes || [];
  const bms = readerState.bookmarks || [];
  const total = hls.length + nts.length + bms.length;

  if (total === 0) {
    showToast('No annotations or notes in this book to export.', 'error');
    return;
  }

  let md = `# 📖 Annotations & Notes Summary\n`;
  md += `**Title:** ${bTitle}\n`;
  md += `**Author:** ${bAuthor}\n`;
  md += `**Exported:** ${new Date().toLocaleString('en-US')}\n`;
  md += `**Total Annotations:** ${total} (🖍️ ${hls.length} Highlights, 📝 ${nts.length} Notes, 📑 ${bms.length} Bookmarks)\n\n`;
  md += `---\n\n`;

  if (hls.length > 0) {
    md += `## 🖍️ Highlights\n\n`;
    hls.forEach((h, idx) => {
      md += `${idx + 1}. **Page ${h.page_number}**: "${h.text_content}"\n`;
      if (h.note) md += `   - *Note*: ${h.note}\n`;
    });
    md += `\n`;
  }

  if (nts.length > 0) {
    md += `## 📝 Notes\n\n`;
    nts.forEach((n, idx) => {
      const pageStr = n.page_number ? `Page ${n.page_number}` : 'General';
      const titleStr = n.title ? `**${n.title}** - ` : '';
      md += `${idx + 1}. [${pageStr}] (${normalizeNoteTag(n.tag)}) ${titleStr}\n`;
      md += `   > ${n.content.replace(/\n/g, '\n   > ')}\n\n`;
    });
  }

  if (bms.length > 0) {
    md += `## 📑 Bookmarks\n\n`;
    bms.forEach((b, idx) => {
      md += `${idx + 1}. **Page ${b.page_number}**: ${b.title}${b.note ? ` - *${b.note}*` : ''}\n`;
    });
    md += `\n`;
  }

  const cleanFilename = bTitle.replace(/[\\\/:\*\?"<>\|]/g, '').slice(0, 40);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `MyLib_Annotations_${cleanFilename}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showToast('Annotations summary (.md) downloaded! 📥', 'success');
}

// ============================================================================
// TAB: HIGHLIGHTS
// ============================================================================
async function reloadHighlights() {
  if (!readerState.bookId) return;
  try {
    const res = await fetch(`/api/books/${readerState.bookId}/highlights`);
    const data = await res.json();
    if (data.success) {
      readerState.highlights = data.highlights || [];
      renderDrawerHighlights();
      renderDrawerAllAnnotations();
      updateToolbarBadges();
      reapplyAllVisibleHighlights();
    }
  } catch (err) {
    console.error(err);
  }
}

function renderDrawerHighlights() {
  const listEl = document.getElementById('drawerHighlightsList');
  const countEl = document.getElementById('drawerHighlightsCount');
  if (!listEl || !countEl) return;

  const hls = readerState.highlights || [];
  countEl.textContent = hls.length;
  updateToolbarBadges();

  if (hls.length === 0) {
    listEl.innerHTML = `
      <div style="font-size:0.8rem; color:#64748b; text-align:center; padding:1.5rem 0; line-height:1.5;">
        No highlights in this book yet.<br>
        <span style="font-size:0.75rem; color:#94a3b8; display:block; margin-top:4px;">
          Select any text on a page to highlight it!
        </span>
      </div>
    `;
    return;
  }

  listEl.innerHTML = hls.map(h => `
    <div class="highlight-item" style="--hl-color: ${h.color || '#fef08a'};" onclick="scrollToPage(${h.page_number}, true)">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span class="bookmark-page-badge">Page ${h.page_number}</span>
        <div style="display:flex; align-items:center; gap:4px;">
          <span style="width:12px; height:12px; border-radius:50%; background-color:${h.color || '#fef08a'}; display:inline-block;"></span>
        </div>
      </div>
      <div class="highlight-quote">"${escapeHtml(h.text_content)}"</div>
      ${h.note ? `<div class="highlight-note">${escapeHtml(h.note)}</div>` : ''}
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px; font-size:0.7rem; color:#64748b;">
        <span>${h.created_at ? h.created_at.slice(0, 16) : ''}</span>
        <div style="display:flex; gap:6px;">
          <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(255,255,255,0.08); color:#f8fafc; border:none; border-radius:9999px; cursor:pointer;"
                  onclick="event.stopPropagation(); copyReaderHighlightById(${h.id})">Copy</button>
          <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(255,255,255,0.08); color:#fbbf24; border:none; border-radius:9999px; cursor:pointer;"
                  onclick="event.stopPropagation(); convertHighlightToNoteById(${h.id})">📝 Note</button>
          <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(239, 68, 68, 0.15); color:#ef4444; border:none; border-radius:9999px; cursor:pointer;"
                  onclick="event.stopPropagation(); deleteHighlightItem(${h.id})">Delete</button>
        </div>
      </div>
    </div>
  `).join('');
}

async function deleteHighlightItem(highlightId) {
  try {
    const res = await fetch(`/api/highlights/${highlightId}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Highlight removed.', 'info');
      readerState.highlights = readerState.highlights.filter(h => h.id !== highlightId);
      reapplyAllVisibleHighlights();
      renderDrawerHighlights();
      renderDrawerAllAnnotations();
      updateToolbarBadges();
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

// ============================================================================
// TAB: BOOKMARKS
// ============================================================================
async function reloadBookmarks() {
  if (!readerState.bookId) return;
  try {
    const res = await fetch(`/api/books/${readerState.bookId}/bookmarks`);
    const data = await res.json();
    if (data.success) {
      readerState.bookmarks = data.bookmarks || [];
      renderBookmarks();
      renderDrawerAllAnnotations();
    }
  } catch (err) {
    console.error(err);
  }
}

function renderBookmarks() {
  const listEl = document.getElementById('drawerBookmarksList');
  const countEl = document.getElementById('drawerBookmarksCount');
  if (!listEl || !countEl) return;

  const bms = readerState.bookmarks || [];
  countEl.textContent = bms.length;
  updateToolbarBadges();

  if (bms.length === 0) {
    listEl.innerHTML = `<div style="font-size:0.78rem; color:#64748b; text-align:center; padding:1.5rem 0;">No bookmarks in this book yet.<br>Save important pages for quick access!</div>`;
    return;
  }

  listEl.innerHTML = bms.map(b => `
    <div class="bookmark-item" onclick="scrollToPage(${b.page_number}, true)">
      <span class="bookmark-page-badge">Page ${b.page_number}</span>
      <div class="bookmark-info">
        <div class="bookmark-title">${escapeHtml(b.title)}</div>
        ${b.note ? `<div class="bookmark-note">${escapeHtml(b.note)}</div>` : ''}
        <div class="bookmark-time">${b.created_at ? b.created_at.slice(0, 16) : ''}</div>
      </div>
      <button class="btn btn-icon btn-sm" style="width:24px; height:24px; background:transparent; border:none; color:#ef4444;"
              onclick="event.stopPropagation(); deleteBookmarkItem(${b.id})" title="Delete Bookmark">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  `).join('');
}

async function saveCurrentBookmark() {
  if (!readerState.bookId) return;

  const titleInput = document.getElementById('inputBookmarkTitle');
  const title = titleInput.value.trim() || `Bookmark Page ${readerState.currentPage}`;

  try {
    const res = await fetch(`/api/books/${readerState.bookId}/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_number: readerState.currentPage,
        title: title
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Bookmark saved!', 'success');
      titleInput.value = '';
      await reloadBookmarks();
      renderDrawerAllAnnotations();
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

async function deleteBookmarkItem(bookmarkId) {
  try {
    const res = await fetch(`/api/bookmarks/${bookmarkId}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Bookmark deleted', 'info');
      await reloadBookmarks();
      renderDrawerAllAnnotations();
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

// ============================================================================
// TAB: NOTES
// ============================================================================
async function reloadNotes() {
  if (!readerState.bookId) return;
  try {
    const res = await fetch(`/api/notes?book_id=${readerState.bookId}`);
    const data = await res.json();
    if (data.success) {
      readerState.notes = data.notes || [];
      renderDrawerNotes();
      renderDrawerAllAnnotations();
    }
  } catch (err) {
    console.error(err);
  }
}

function selectNoteColor(color, el) {
  readerState.selectedNoteColor = color;
  document.querySelectorAll('#noteColorSwatches .color-swatch').forEach(sw => sw.classList.remove('active'));
  if (el) el.classList.add('active');
}

function renderDrawerNotes() {
  const listEl = document.getElementById('drawerNotesList');
  const countEl = document.getElementById('drawerNotesCount');
  const filterType = document.getElementById('selectNotePageFilter')?.value || 'all';
  if (!listEl || !countEl) return;

  let notes = readerState.notes || [];
  countEl.textContent = notes.length;
  updateToolbarBadges();

  if (filterType === 'current') {
    notes = notes.filter(n => n.page_number === readerState.currentPage);
  }

  if (notes.length === 0) {
    listEl.innerHTML = `<div style="font-size:0.78rem; color:#64748b; text-align:center; padding:1.5rem 0;">No notes${filterType === 'current' ? ' on this page' : ''} yet.<br>Jot down your key thoughts and takeaways!</div>`;
    return;
  }

  listEl.innerHTML = notes.map(n => {
    const pageBadge = n.page_number
      ? `<span class="note-page-link" onclick="scrollToPage(${n.page_number}, true)">Page ${n.page_number}</span>`
      : `<span style="font-size:0.72rem; color:#475569;">General</span>`;

    return `
      <div class="note-item" style="background-color: ${n.color || '#fef08a'};">
        <div class="note-header">
          <span class="note-tag">${escapeHtml(normalizeNoteTag(n.tag))}</span>
          ${pageBadge}
        </div>
        ${n.title ? `<div class="note-title">${escapeHtml(n.title)}</div>` : ''}
        <div class="note-content" style="white-space:pre-wrap; word-break:break-word;">${escapeHtml(n.content)}</div>
        <div class="note-footer">
          <span>${n.created_at ? n.created_at.slice(0, 16) : ''}</span>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(0,0,0,0.1); border:none; border-radius:9999px; cursor:pointer;"
                    onclick="copyReaderNoteById(${n.id})">Copy</button>
            <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(0,0,0,0.1); border:none; border-radius:9999px; cursor:pointer;"
                    onclick="editReaderNoteById(${n.id})">Edit</button>
            <button class="btn btn-sm" style="padding:2px 8px; font-size:0.7rem; background:rgba(0,0,0,0.1); border:none; border-radius:9999px; cursor:pointer; color:#b91c1c;"
                    onclick="deleteNoteItem(${n.id})">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function saveCurrentNote() {
  if (!readerState.bookId) return;

  const contentEl = document.getElementById('inputNoteContent');
  const titleEl = document.getElementById('inputNoteTitle');
  const tagEl = document.getElementById('selectNoteTag');
  const linkPageEl = document.getElementById('checkNoteLinkPage');

  const content = contentEl.value.trim();
  if (!content) {
    showToast('Note content cannot be empty!', 'error');
    return;
  }

  const title = titleEl.value.trim();
  const tag = tagEl.value;
  let page_number = null;
  if (linkPageEl && linkPageEl.checked) {
    const labelPage = document.getElementById('noteCurrentPageLabel');
    const parsed = labelPage ? parseInt(labelPage.textContent) : NaN;
    page_number = !isNaN(parsed) && parsed > 0 ? parsed : readerState.currentPage;
  }

  try {
    let url = `/api/books/${readerState.bookId}/notes`;
    let method = 'POST';

    if (readerState.editingNoteId) {
      url = `/api/notes/${readerState.editingNoteId}`;
      method = 'PUT';
    }

    const res = await fetch(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        title,
        tag,
        page_number,
        color: readerState.selectedNoteColor
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast(readerState.editingNoteId ? 'Note updated!' : 'Note saved!', 'success');
      contentEl.value = '';
      titleEl.value = '';
      readerState.editingNoteId = null;

      const btnSubmit = document.getElementById('btnSubmitNote');
      if (btnSubmit) {
        btnSubmit.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg><span>Save Note</span>`;
      }
      const btnCancel = document.getElementById('btnCancelEditNote');
      if (btnCancel) btnCancel.style.display = 'none';

      await reloadNotes();
      renderDrawerAllAnnotations();
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

async function deleteNoteItem(noteId) {
  if (readerState.editingNoteId === noteId) {
    cancelEditNote();
  }
  try {
    const res = await fetch(`/api/notes/${noteId}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Note deleted', 'info');
      await reloadNotes();
      renderDrawerAllAnnotations();
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

function copyNoteText(text) {
  navigator.clipboard.writeText(text).then(() => {
    showToast('Copied to clipboard!', 'info');
  }).catch(() => {
    showToast('Failed to copy text.', 'error');
  });
}

// ============================================================================
// TAB: BOOK INFO & DETAILS
// ============================================================================
function populateReaderBookInfo(book) {
  document.getElementById('infoTitle').textContent = book.title;
  document.getElementById('infoAuthor').textContent = book.author;
  document.getElementById('infoTotalPages').textContent = `${book.total_pages} Pages`;
  document.getElementById('infoFileSize').textContent = formatBytes(book.file_size);
  document.getElementById('infoFileName').textContent = book.file_name;

  const collContainer = document.getElementById('infoCollectionsList');
  if (book.collections && book.collections.length > 0) {
    collContainer.innerHTML = book.collections.map(c => `
      <span class="chip-tag" style="background:rgba(255,255,255,0.08); color:#f5f6f7; border-radius:9999px;"><span class="collection-color-dot" style="background:${c.color}; width:7px; height:7px;"></span>${escapeHtml(c.name)}</span>
    `).join('');
  } else {
    collContainer.innerHTML = `<span style="font-size:0.75rem; color:#64748b;">Not assigned to any collection yet.</span>`;
  }

  updateFinishedButtonUI(book.is_finished === 1);
}

function updateFinishedButtonUI(isFinished) {
  const btn = document.getElementById('btnToggleFinished');
  const label = document.getElementById('labelToggleFinished');
  if (!btn || !label) return;

  if (isFinished) {
    btn.className = 'btn btn-primary btn-sm';
    label.textContent = 'Finished Reading (Click to Reset)';
  } else {
    btn.className = 'btn btn-secondary btn-sm';
    label.textContent = 'Mark as Finished';
  }
}

async function toggleBookFinished() {
  if (!readerState.bookId || !readerState.book) return;
  const nextStatus = readerState.book.is_finished === 1 ? 0 : 1;

  try {
    const res = await fetch(`/api/books/${readerState.bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_finished: nextStatus })
    });
    const data = await res.json();
    if (data.success) {
      readerState.book.is_finished = nextStatus;
      updateFinishedButtonUI(nextStatus === 1);
      showToast(nextStatus === 1 ? 'Awesome! Book marked as finished 🎉' : 'Book marked as unfinished', 'success');
      loadStats();
    }
  } catch (err) {
    console.error(err);
  }
}

function updateReaderStarIcon(isFav) {
  const btn = document.getElementById('btnToggleStar');
  if (!btn) return;
  if (isFav) {
    btn.style.color = '#c6f432';
  } else {
    btn.style.color = '#a1a6b0';
  }
}

async function toggleReaderBookFavorite() {
  if (!readerState.bookId || !readerState.book) return;
  const nextFav = readerState.book.is_favorite === 1 ? 0 : 1;

  try {
    const res = await fetch(`/api/books/${readerState.bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_favorite: nextFav })
    });
    const data = await res.json();
    if (data.success) {
      readerState.book.is_favorite = nextFav;
      updateReaderStarIcon(nextFav === 1);
      showToast(nextFav === 1 ? 'Added to Favorites ⭐' : 'Removed from Favorites', 'info');
    }
  } catch (err) {
    console.error(err);
  }
}

async function openInExternalViewer() {
  if (!readerState.bookId) return;
  try {
    const res = await fetch(`/api/books/${readerState.bookId}/open_external`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Opening in Windows default viewer...', 'info');
    } else {
      showToast(data.error || 'Failed to open external app', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => console.log(err));
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Security Helper (defined in app.js; fallback if reader.js loads standalone)
if (typeof window.escapeHtml !== 'function') {
  window.escapeHtml = function(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };
}
