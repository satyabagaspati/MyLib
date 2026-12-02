/**
 * MyLib - Main Application Script
 */

let state = {
  books: [],
  collections: [],
  stats: {},
  filterType: 'all', // 'all', 'reading', 'favorite', 'finished', 'collection'
  activeCollectionId: null,
  sortOption: 'recent',
  searchQuery: '',
  selectedFile: null,
  collectionColor: '#3b82f6',
  editBookColor: '#2563eb'
};

// Initialize on DOM Ready
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  setupGlobalDragAndDrop();
  const sortSelect = document.getElementById('sortSelect');
  if (sortSelect) {
    state.sortOption = sortSelect.value;
  }
  await loadAll();
  await handleInitialQueryParams();
});

// Optional deep-link query params (?theme=light|dark, ?view=annotations, ?book=1&page=1&twoPage=1&tab=all)
async function handleInitialQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const themeParam = params.get('theme');
  if (themeParam === 'light' || themeParam === 'dark') {
    document.documentElement.setAttribute('data-theme', themeParam);
    updateThemeIcon(themeParam);
  }

  const viewParam = params.get('view');
  if (viewParam === 'annotations') {
    await showAllNotesView();
    return;
  }

  const bookParam = params.get('book');
  if (bookParam && /^\d+$/.test(bookParam) && typeof openReader === 'function') {
    const pageParam = parseInt(params.get('page') || '1', 10) || 1;
    await openReader(parseInt(bookParam, 10), pageParam);
    if (params.get('twoPage') === '1' && typeof toggleTwoPageView === 'function' && !readerState.twoPageView) {
      toggleTwoPageView();
    }
    const tabParam = params.get('tab');
    if (tabParam && typeof switchDrawerTab === 'function') {
      switchDrawerTab(tabParam);
    }
  }
}

// Theme Management
function initTheme() {
  const saved = localStorage.getItem('mylib_theme') || localStorage.getItem('pustakaku_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('mylib_theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const icon = document.getElementById('themeIcon');
  if (!icon) return;
  if (theme === 'dark') {
    icon.innerHTML = `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`;
  } else {
    icon.innerHTML = `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
  }
}

// Global Drag and Drop support
function setupGlobalDragAndDrop() {
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.name.toLowerCase().endsWith('.pdf')) {
        openUploadModal();
        handleFileSelected(file);
      } else {
        showToast('Only PDF files are supported.', 'error');
      }
    }
  });

  const dropzone = document.getElementById('uploadDropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-active');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('drag-active');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-active');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFileSelected(e.dataTransfer.files[0]);
      }
    });
  }
}

// Data Fetching
async function loadAll() {
  await Promise.all([
    loadCollections(),
    loadBooks(),
    loadStats()
  ]);
}

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    const data = await res.json();
    if (data.success && data.stats) {
      state.stats = data.stats;
      document.getElementById('statTotalBooks').textContent = data.stats.total_books;
      document.getElementById('statReading').textContent = data.stats.reading_books;
      document.getElementById('statBookmarks').textContent = data.stats.total_bookmarks;
      document.getElementById('statNotes').textContent = data.stats.total_notes;

      document.getElementById('countAll').textContent = data.stats.total_books;
      document.getElementById('countReading').textContent = data.stats.reading_books;
      document.getElementById('countFavorite').textContent = data.stats.favorite_books || 0;
      document.getElementById('countFinished').textContent = data.stats.finished_books;

      const totalAnns = (data.stats.total_highlights || 0) + (data.stats.total_notes || 0) + (data.stats.total_bookmarks || 0);
      const countAnnsEl = document.getElementById('countAnnotations');
      if (countAnnsEl) countAnnsEl.textContent = totalAnns;

      document.getElementById('footerTotalBooks').textContent = data.stats.total_books;

      // Update proportional meter bars on Bento KPI cards
      const tBooks = data.stats.total_books || 0;
      const rBooks = data.stats.reading_books || 0;
      const tBm = data.stats.total_bookmarks || 0;
      const tNotes = data.stats.total_notes || 0;
      const annBase = Math.max(tBm + tNotes, 1);

      const mTotal = document.getElementById('meterTotalBooks');
      const mRead = document.getElementById('meterReading');
      const mBm = document.getElementById('meterBookmarks');
      const mNotes = document.getElementById('meterNotes');
      if (mTotal) mTotal.style.width = tBooks > 0 ? '100%' : '0%';
      if (mRead) mRead.style.width = tBooks > 0 ? `${Math.round((rBooks / tBooks) * 100)}%` : '0%';
      if (mBm) mBm.style.width = tBm > 0 ? `${Math.max(12, Math.round((tBm / annBase) * 100))}%` : '0%';
      if (mNotes) mNotes.style.width = tNotes > 0 ? `${Math.max(12, Math.round((tNotes / annBase) * 100))}%` : '0%';
    }
  } catch (err) {
    console.error('Error loading stats:', err);
  }
}

async function loadCollections() {
  try {
    const res = await fetch('/api/collections');
    const data = await res.json();
    if (data.success) {
      state.collections = data.collections || [];
      renderCollectionsNav();
      populateCollectionsCheckboxes();
    }
  } catch (err) {
    console.error('Error loading collections:', err);
  }
}

async function loadBooks() {
  try {
    const sortSelect = document.getElementById('sortSelect');
    if (sortSelect) {
      state.sortOption = sortSelect.value;
    }

    let url = `/api/books?sort=${encodeURIComponent(state.sortOption)}&_t=${Date.now()}`;
    if (state.searchQuery) {
      url += `&q=${encodeURIComponent(state.searchQuery)}`;
    }
    if (state.filterType === 'collection' && state.activeCollectionId) {
      url += `&collection_id=${state.activeCollectionId}`;
    } else if (state.filterType !== 'all') {
      url += `&status=${state.filterType}`;
    }

    const res = await fetch(url, { cache: 'no-cache' });
    const data = await res.json();
    if (data.success) {
      state.books = data.books || [];

      // Deterministic sort guarantee
      if (state.sortOption === 'recent') {
        state.books.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '') || (b.id - a.id));
      } else if (state.sortOption === 'oldest') {
        state.books.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || (a.id - b.id));
      } else if (state.sortOption === 'title') {
        state.books.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }) || (a.id - b.id));
      } else if (state.sortOption === 'title_desc') {
        state.books.sort((a, b) => (b.title || '').localeCompare(a.title || '', undefined, { sensitivity: 'base' }) || (b.id - a.id));
      } else if (state.sortOption === 'last_read') {
        state.books.sort((a, b) => (b.last_read_at || '').localeCompare(a.last_read_at || '') || (b.id - a.id));
      } else if (state.sortOption === 'progress') {
        state.books.sort((a, b) => (b.progress_percent || 0) - (a.progress_percent || 0) || (b.id - a.id));
      }

      renderBooksGrid(state.books);
      updateSectionHeading();
    }
  } catch (err) {
    console.error('Error loading books:', err);
    showToast('Failed to load books.', 'error');
  }
}

// Rendering UI
function renderCollectionsNav() {
  const container = document.getElementById('collectionsNavList');
  if (!container) return;

  if (state.collections.length === 0) {
    container.innerHTML = `<div style="font-size:0.78rem; color:var(--text-muted); padding:0.5rem 0.75rem;">No collections yet</div>`;
    return;
  }

  container.innerHTML = state.collections.map(c => `
    <div class="nav-item ${state.filterType === 'collection' && state.activeCollectionId === c.id ? 'active' : ''}"
         data-collection-id="${c.id}"
         onclick="setCollectionFilter(${c.id}, this)">
      <span class="collection-color-dot" style="background-color: ${c.color};"></span>
      <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;">${escapeHtml(c.name)}</span>
      <span class="count has-hover-actions">${c.book_count || 0}</span>
      <div class="collection-nav-actions" onclick="event.stopPropagation()">
        <button class="btn-collection-action" title="Edit Collection" onclick="openEditCollectionModal(${c.id}, event)">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        </button>
        <button class="btn-collection-action delete" title="Delete Collection Folder (Books stay safe)" onclick="deleteCollectionSafe(${c.id}, event)">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    </div>
  `).join('');
}

function renderBooksGrid(books) {
  const grid = document.getElementById('booksGrid');
  const emptyState = document.getElementById('emptyState');
  if (!grid || !emptyState) return;

  if (!books || books.length === 0) {
    grid.innerHTML = '';
    emptyState.style.display = 'block';
    return;
  }

  emptyState.style.display = 'none';
  const circumference = 113.1;
  grid.innerHTML = books.map(book => {
    const isFav = book.is_favorite === 1;
    const isFin = book.is_finished === 1;
    const progress = book.progress_percent || 0;
    const ringPct = isFin ? 100 : Math.min(100, Math.max(0, progress));
    const dashOffset = (circumference * (1 - ringPct / 100)).toFixed(1);
    const statusLabel = isFin ? 'Finished' : (book.current_page > 1 ? 'Reading' : 'New');

    const coverHtml = book.cover_image
      ? `<img src="${book.cover_image}" class="book-cover-img" alt="${escapeHtml(book.title)}">`
      : `<div class="procedural-cover" style="background: linear-gradient(145deg, ${book.cover_color}, #0d0f12);">
           <div class="cover-badge-top">
             <svg width="8" height="8" viewBox="0 0 24 24" fill="#c6f432"><circle cx="12" cy="12" r="10"/></svg>
             <span>PDF Ebook</span>
           </div>
           <div class="cover-meta">
             <div class="cover-book-title">${escapeHtml(book.title)}</div>
             <div class="cover-book-author">${escapeHtml(book.author)}</div>
           </div>
         </div>`;

    const chipsHtml = (book.collections || []).slice(0, 2).map(c =>
      `<span class="chip-tag"><span class="collection-color-dot" style="background:${c.color}; width:7px; height:7px;"></span>${escapeHtml(c.name)}</span>`
    ).join('');

    return `
      <div class="book-card" onclick="openReader(${book.id}, ${book.current_page})">
        <div class="book-cover-container">
          ${coverHtml}
          <div class="cover-overlay-actions ${isFav ? 'is-favorited' : ''}" onclick="event.stopPropagation()">
            <button class="btn-float ${isFav ? 'active-star' : ''}" title="${isFav ? 'Remove from Favorites' : 'Add to Favorites'}" onclick="toggleFavorite(${book.id}, ${isFav}, event)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </button>
            <button class="btn-float" title="Edit Ebook" onclick="openEditBookModal(${book.id}, event)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </button>
          </div>
        </div>

        <div class="book-info-body">
          <div class="book-title-main" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</div>
          <div class="book-author-main" title="${escapeHtml(book.author)}">${escapeHtml(book.author)}</div>

          ${chipsHtml ? `<div class="book-collections-chips">${chipsHtml}</div>` : ''}

          <div class="book-card-footer">
            <div class="book-footer-meta">
              <div class="book-page-status">
                <span>Page ${book.current_page} / ${book.total_pages}</span>
                <span class="book-status-pill ${isFin ? 'finished' : ''}">${statusLabel}</span>
              </div>
              <div class="book-mini-stats">
                <span>📝 ${book.notes_count || 0}</span>
                <span>•</span>
                <span>📑 ${book.bookmarks_count || 0}</span>
              </div>
            </div>
            <div class="progress-ring-wrap" title="Progress: ${isFin ? 'Finished 100%' : progress + '%'}">
              <svg class="progress-ring-svg" viewBox="0 0 44 44">
                <circle class="progress-ring-bg" cx="22" cy="22" r="18"></circle>
                <circle class="progress-ring-fill" cx="22" cy="22" r="18"
                        stroke-dasharray="113.1"
                        stroke-dashoffset="${dashOffset}"></circle>
              </svg>
              <span class="progress-ring-text">${isFin ? '✓' : Math.round(progress) + '%'}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function updateSectionHeading() {
  const titleEl = document.getElementById('activeSectionTitle');
  const countEl = document.getElementById('activeSectionCount');
  if (!titleEl || !countEl) return;

  let title = 'All Ebooks';
  if (state.filterType === 'reading') title = 'Currently Reading';
  else if (state.filterType === 'favorite') title = 'Favorite Books';
  else if (state.filterType === 'finished') title = 'Finished Books';
  else if (state.filterType === 'collection') {
    const coll = state.collections.find(c => c.id === state.activeCollectionId);
    title = coll ? `Collection: ${coll.name}` : 'Collection';
  }

  if (state.searchQuery) {
    title += ` (Search: "${state.searchQuery}")`;
  }

  titleEl.textContent = title;
  countEl.textContent = `${state.books.length} ${state.books.length === 1 ? 'book' : 'books'}`;
}

// Navigation & Filters
function syncSidebarActiveState() {
  document.querySelectorAll('.sidebar .nav-item').forEach(item => item.classList.remove('active'));
  if (state.filterType === 'collection' && state.activeCollectionId) {
    document.querySelector(`.sidebar .nav-item[data-collection-id="${state.activeCollectionId}"]`)?.classList.add('active');
  } else {
    document.querySelector(`.sidebar .nav-item[data-filter="${state.filterType || 'all'}"]`)?.classList.add('active');
  }
}

function setMainFilter(filter, el) {
  state.filterType = filter;
  state.activeCollectionId = null;

  backToLibraryView();
  if (el) {
    document.querySelectorAll('.sidebar .nav-item').forEach(item => item.classList.remove('active'));
    el.classList.add('active');
  }
  loadBooks();
}

function setCollectionFilter(collId, el) {
  state.filterType = 'collection';
  state.activeCollectionId = collId;

  backToLibraryView();
  if (el) {
    document.querySelectorAll('.sidebar .nav-item').forEach(item => item.classList.remove('active'));
    el.classList.add('active');
  }
  loadBooks();
}

let searchDebounceTimeout = null;
function handleSearch(val) {
  clearTimeout(searchDebounceTimeout);
  searchDebounceTimeout = setTimeout(() => {
    state.searchQuery = val.trim();
    loadBooks();
  }, 250);
}

function handleSortChange(sort) {
  state.sortOption = sort;
  loadBooks();
}

// Favorite Toggle
async function toggleFavorite(bookId, currentStatus, e) {
  if (e) e.stopPropagation();
  try {
    const res = await fetch(`/api/books/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_favorite: !currentStatus })
    });
    const data = await res.json();
    if (data.success) {
      showToast(currentStatus ? 'Removed from favorites' : 'Added to favorites ⭐', 'info');
      await Promise.all([loadBooks(), loadStats()]);
    }
  } catch (err) {
    console.error(err);
  }
}

function backToLibraryView() {
  document.getElementById('allNotesView').style.display = 'none';
  document.getElementById('libraryView').style.display = 'block';
  syncSidebarActiveState();
}

let annotationState = {
  type: 'all',
  bookId: 'all',
  search: '',
  items: []
};

async function showAllNotesView(el) {
  document.querySelectorAll('.sidebar .nav-item').forEach(item => item.classList.remove('active'));
  if (el) {
    el.classList.add('active');
  } else {
    document.querySelector('.sidebar .nav-item[data-filter="all-notes"]')?.classList.add('active');
  }

  document.getElementById('libraryView').style.display = 'none';
  document.getElementById('allNotesView').style.display = 'block';

  await populateAnnotationBookDropdown();
  await loadAllAnnotations();
}

async function populateAnnotationBookDropdown() {
  const sel = document.getElementById('annotationBookFilter');
  if (!sel) return;
  const currVal = annotationState.bookId || 'all';
  let allBooks = state.books || [];
  try {
    const res = await fetch(`/api/books?sort=title&_t=${Date.now()}`, { cache: 'no-cache' });
    const data = await res.json();
    if (data.success && Array.isArray(data.books)) {
      allBooks = data.books;
    }
  } catch (_) {}

  sel.innerHTML = `<option value="all">All Ebooks</option>` +
    allBooks.map(b => `<option value="${b.id}">${escapeHtml(b.title)}</option>`).join('');
  sel.value = Array.from(sel.options).some(o => o.value === String(currVal)) ? String(currVal) : 'all';
  annotationState.bookId = sel.value;
}

async function loadAllAnnotations() {
  try {
    let url = `/api/annotations?type=${annotationState.type}`;
    if (annotationState.bookId && annotationState.bookId !== 'all') {
      url += `&book_id=${annotationState.bookId}`;
    }
    if (annotationState.search) {
      url += `&q=${encodeURIComponent(annotationState.search)}`;
    }

    const res = await fetch(url);
    const data = await res.json();
    if (data.success) {
      annotationState.items = data.annotations || [];
      updateAnnotationPillsCount();
      renderAllAnnotations(annotationState.items);
    }
  } catch (err) {
    console.error('Error loading annotations:', err);
  }
}

function updateAnnotationPillsCount() {
  const items = annotationState.items || [];

  if (annotationState.type !== 'all') {
    const params = new URLSearchParams();
    if (annotationState.bookId && annotationState.bookId !== 'all') {
      params.set('book_id', annotationState.bookId);
    }
    if (annotationState.search) {
      params.set('q', annotationState.search);
    }
    const qs = params.toString();
    const url = qs ? `/api/annotations?${qs}` : '/api/annotations';
    fetch(url, { cache: 'no-cache' }).then(r => r.json()).then(data => {
      if (data.success && data.annotations) {
        const all = data.annotations;
        document.getElementById('pillCountAll').textContent = all.length;
        document.getElementById('pillCountHighlights').textContent = all.filter(a => a.type === 'highlight').length;
        document.getElementById('pillCountNotes').textContent = all.filter(a => a.type === 'note').length;
        document.getElementById('pillCountBookmarks').textContent = all.filter(a => a.type === 'bookmark').length;
        document.getElementById('allNotesCount').textContent = `${all.length} ${all.length === 1 ? 'item' : 'items'}`;
      }
    }).catch(() => {});
  } else {
    document.getElementById('pillCountAll').textContent = items.length;
    document.getElementById('pillCountHighlights').textContent = items.filter(a => a.type === 'highlight').length;
    document.getElementById('pillCountNotes').textContent = items.filter(a => a.type === 'note').length;
    document.getElementById('pillCountBookmarks').textContent = items.filter(a => a.type === 'bookmark').length;
    document.getElementById('allNotesCount').textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
  }
}

function setAnnotationTypeFilter(type, el) {
  annotationState.type = type;
  document.querySelectorAll('#annotationTypeFilterPills .pill-btn').forEach(p => p.classList.remove('active'));
  if (el) el.classList.add('active');
  loadAllAnnotations();
}

function handleAnnotationBookFilterChange(bookId) {
  annotationState.bookId = bookId;
  loadAllAnnotations();
}

let annotationSearchTimer = null;
function handleAnnotationSearch(kw) {
  clearTimeout(annotationSearchTimer);
  annotationSearchTimer = setTimeout(() => {
    annotationState.search = kw.trim();
    loadAllAnnotations();
  }, 250);
}

function renderAllAnnotations(items) {
  const container = document.getElementById('allNotesGrid');
  const emptyEl = document.getElementById('allNotesEmpty');
  if (!container) return;

  if (items.length === 0) {
    container.innerHTML = '';
    emptyEl.style.display = 'block';
    return;
  }

  emptyEl.style.display = 'none';
  container.innerHTML = items.map(item => {
    let typeBadge = '';
    let bodyHtml = '';

    if (item.type === 'highlight') {
      typeBadge = `<span class="note-tag" style="background:${item.color || '#fef08a'}; color:#0f172a; font-weight:700;">🖍️ HIGHLIGHT</span>`;
      bodyHtml = `
        <div class="highlight-quote" style="border-left: 3px solid ${item.color || '#fef08a'}; font-size:0.86rem; color:var(--text-primary); margin:4px 0; white-space:pre-wrap; word-break:break-word;">
          "${escapeHtml(item.content)}"
        </div>
        ${item.extra_text ? `<div style="font-size:0.78rem; color:var(--text-muted); margin-top:3px;">Note: ${escapeHtml(item.extra_text)}</div>` : ''}
      `;
    } else if (item.type === 'note') {
      typeBadge = `<span class="note-tag" style="background:var(--accent-light); color:var(--accent-primary); font-weight:700;">📝 ${escapeHtml(item.tag || 'Note')}</span>`;
      bodyHtml = `
        ${item.extra_text ? `<div class="note-title" style="margin-bottom:3px; color:var(--text-primary); font-weight:700;">${escapeHtml(item.extra_text)}</div>` : ''}
        <div class="note-content" style="font-size:0.84rem; color:var(--text-secondary); line-height:1.45; white-space:pre-wrap; word-break:break-word;">${escapeHtml(item.content)}</div>
      `;
    } else if (item.type === 'bookmark') {
      typeBadge = `<span class="note-tag" style="background:rgba(245,158,11,0.15); color:#fbbf24; font-weight:700;">📑 BOOKMARK</span>`;
      bodyHtml = `
        <div style="font-size:0.9rem; font-weight:700; color:var(--text-primary);">${escapeHtml(item.content)}</div>
        ${item.extra_text ? `<div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(item.extra_text)}</div>` : ''}
      `;
    }

    const pageBadge = item.page_number
      ? `<span class="note-page-link" onclick="openReader(${item.book_id}, ${item.page_number})">Page ${item.page_number}</span>`
      : `<span style="font-size:0.75rem; color:var(--text-muted);">General</span>`;

    return `
      <div class="annotation-card">
        <div class="note-header">
          ${typeBadge}
          ${pageBadge}
        </div>
        <div style="font-size:0.8rem; font-weight:700; color:var(--accent-primary); cursor:pointer; text-overflow:ellipsis; overflow:hidden; white-space:nowrap;"
             onclick="openReader(${item.book_id}, ${item.page_number || 1})" title="Open book">
          📖 ${escapeHtml(item.book_title)}
        </div>
        ${bodyHtml}
        <div class="note-footer" style="margin-top:auto; padding-top:6px; border-top:1px solid var(--border-color); display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:0.7rem; color:var(--text-muted);">${item.created_at ? item.created_at.slice(0, 10) : ''}</span>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-sm" style="padding:2px 9px; font-size:0.72rem; background:var(--bg-tertiary); color:var(--text-primary); border:none; border-radius:9999px; cursor:pointer;"
                    onclick="copyAnnotationById('${item.type}', ${item.id})">Copy</button>
            <button class="btn btn-sm" style="padding:2px 9px; font-size:0.72rem; background:var(--danger-bg); color:var(--danger); border:none; border-radius:9999px; cursor:pointer;"
                    onclick="deleteAnnotationGlobal('${item.type}', ${item.id})">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function copyAnnotationById(type, id) {
  const item = (annotationState.items || []).find(a => a.type === type && a.id === id);
  if (item && item.content) {
    navigator.clipboard.writeText(item.content).then(() => {
      showToast('Copied to clipboard! 📋', 'info');
    }).catch(() => {
      showToast('Failed to copy text.', 'error');
    });
  }
}

function copyAnnotationContent(text) {
  navigator.clipboard.writeText(text).then(() => {
    showToast('Copied to clipboard!', 'info');
  }).catch(() => {
    showToast('Failed to copy text.', 'error');
  });
}

async function deleteAnnotationGlobal(type, id) {
  const label = type === 'highlight' ? 'highlight' : type === 'note' ? 'note' : 'bookmark';
  if (!confirm(`Are you sure you want to delete this ${label}?`)) return;

  let url = '';
  if (type === 'highlight') url = `/api/highlights/${id}`;
  else if (type === 'note') url = `/api/notes/${id}`;
  else if (type === 'bookmark') url = `/api/bookmarks/${id}`;

  try {
    const res = await fetch(url, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Item deleted.', 'info');
      await Promise.all([loadAllAnnotations(), loadStats()]);
    } else {
      showToast(data.error || 'Failed to delete item', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

// Export All Annotations to Markdown
function exportAnnotationsMarkdown() {
  const items = annotationState.items;
  if (!items || items.length === 0) {
    showToast('No annotations available to export.', 'error');
    return;
  }

  const byBook = {};
  items.forEach(item => {
    const bTitle = item.book_title || 'Unknown Book';
    if (!byBook[bTitle]) byBook[bTitle] = [];
    byBook[bTitle].push(item);
  });

  let md = `# 📑 MyLib Library Annotations Summary\n`;
  md += `*Exported from MyLib on: ${new Date().toLocaleString('en-US')}*\n\n`;

  for (const [title, list] of Object.entries(byBook)) {
    md += `## 📖 ${title}\n\n`;

    const highlights = list.filter(i => i.type === 'highlight');
    if (highlights.length > 0) {
      md += `### 🖍️ Highlights:\n`;
      highlights.forEach(h => {
        md += `- **Page ${h.page_number}**: "${h.content}"\n`;
        if (h.extra_text) md += `  - *Note*: ${h.extra_text}\n`;
      });
      md += `\n`;
    }

    const notes = list.filter(i => i.type === 'note');
    if (notes.length > 0) {
      md += `### 📝 Notes (${notes.length}):\n`;
      notes.forEach(n => {
        md += `- **Page ${n.page_number || 'General'}** [${n.tag || 'Note'}]: ${n.extra_text ? `**${n.extra_text}** - ` : ''}${n.content}\n`;
      });
      md += `\n`;
    }

    const bookmarks = list.filter(i => i.type === 'bookmark');
    if (bookmarks.length > 0) {
      md += `### 📑 Bookmarks (${bookmarks.length}):\n`;
      bookmarks.forEach(b => {
        md += `- **Page ${b.page_number}**: ${b.content}${b.extra_text ? ` (${b.extra_text})` : ''}\n`;
      });
      md += `\n`;
    }

    md += `---\n\n`;
  }

  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `MyLib_Annotations_${new Date().toISOString().slice(0, 10)}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showToast('Markdown annotations exported!', 'success');
}

// Upload Modal Logic
function openUploadModal() {
  state.selectedFile = null;
  document.getElementById('pdfFileInput').value = '';
  document.getElementById('dropzoneLabel').textContent = 'Click or Drag & Drop a PDF file here';
  document.getElementById('uploadCustomTitle').value = '';
  document.getElementById('uploadCustomAuthor').value = '';
  document.getElementById('uploadProgressContainer').style.display = 'none';
  document.getElementById('uploadProgressBar').style.width = '0%';
  document.getElementById('btnSubmitUpload').disabled = false;

  populateCollectionsCheckboxes();
  openModal('uploadModal');
}

function handleFileSelected(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    showToast('Only PDF files are allowed!', 'error');
    return;
  }
  state.selectedFile = file;
  document.getElementById('dropzoneLabel').textContent = `📄 ${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;

  const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_\-]+/g, ' ').trim();
  document.getElementById('uploadCustomTitle').value = cleanTitle;
}

function populateCollectionsCheckboxes() {
  const container = document.getElementById('uploadCollectionsCheckboxes');
  if (!container) return;
  if (state.collections.length === 0) {
    container.innerHTML = `<span style="font-size:0.8rem; color:var(--text-muted);">No collections created yet.</span>`;
    return;
  }
  container.innerHTML = state.collections.map(c => `
    <label style="font-size:0.82rem; display:flex; align-items:center; gap:6px; cursor:pointer;">
      <input type="checkbox" name="upload_collection" value="${c.id}">
      <span class="collection-color-dot" style="background:${c.color};"></span>
      <span>${escapeHtml(c.name)}</span>
    </label>
  `).join('');
}

async function submitUpload() {
  if (!state.selectedFile) {
    showToast('Please select a PDF file first!', 'error');
    return;
  }

  const title = document.getElementById('uploadCustomTitle').value.trim();
  const author = document.getElementById('uploadCustomAuthor').value.trim();
  const checkedColls = Array.from(document.querySelectorAll('input[name="upload_collection"]:checked')).map(cb => parseInt(cb.value));

  const formData = new FormData();
  formData.append('file', state.selectedFile);
  if (title) formData.append('title', title);
  if (author) formData.append('author', author);
  if (checkedColls.length > 0) formData.append('collections', JSON.stringify(checkedColls));

  const submitBtn = document.getElementById('btnSubmitUpload');
  submitBtn.disabled = true;

  const progressContainer = document.getElementById('uploadProgressContainer');
  const progressBar = document.getElementById('uploadProgressBar');
  const progressPercent = document.getElementById('uploadProgressPercent');
  progressContainer.style.display = 'block';

  try {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/books/upload', true);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const percent = Math.round((e.loaded / e.total) * 90);
        progressBar.style.width = percent + '%';
        progressPercent.textContent = percent + '%';
      }
    };

    xhr.onload = async () => {
      if (xhr.status === 200) {
        progressBar.style.width = '100%';
        progressPercent.textContent = '100%';
        const resp = JSON.parse(xhr.responseText);
        showToast(resp.message || 'Ebook added successfully!', 'success');
        closeModal('uploadModal');
        await Promise.all([loadBooks(), loadCollections(), loadStats()]);
      } else {
        let err = 'Failed to upload file';
        try {
          const resp = JSON.parse(xhr.responseText);
          if (resp.error) err = resp.error;
        } catch (_) {}
        showToast(err, 'error');
        submitBtn.disabled = false;
      }
    };

    xhr.onerror = () => {
      showToast('Connection lost during upload.', 'error');
      submitBtn.disabled = false;
    };

    xhr.send(formData);
  } catch (err) {
    console.error(err);
    showToast('Upload error occurred.', 'error');
    submitBtn.disabled = false;
  }
}

// Collections Modal Logic
function openCreateCollectionModal() {
  document.getElementById('collectionModalTitle').textContent = 'Create New Collection';
  document.getElementById('collectionEditId').value = '';
  document.getElementById('collectionNameInput').value = '';
  document.getElementById('collectionDescInput').value = '';
  state.collectionColor = '#3b82f6';
  selectCollectionColor('#3b82f6');
  openModal('collectionModal');
}

function openEditCollectionModal(collId, e) {
  if (e) e.stopPropagation();
  const coll = state.collections.find(c => c.id === collId);
  if (!coll) return;

  document.getElementById('collectionModalTitle').textContent = 'Edit Collection';
  document.getElementById('collectionEditId').value = coll.id;
  document.getElementById('collectionNameInput').value = coll.name;
  document.getElementById('collectionDescInput').value = coll.description || '';
  state.collectionColor = coll.color || '#3b82f6';
  selectCollectionColor(state.collectionColor);
  openModal('collectionModal');
}

async function deleteCollectionSafe(collId, e) {
  if (e) e.stopPropagation();
  const coll = (state.collections || []).find(c => c.id === collId);
  const collName = coll ? coll.name : 'Collection';
  const confirmed = confirm(
    `Are you sure you want to delete the collection folder "${collName}"?\n\n` +
    `IMPORTANT NOTE:\n` +
    `All PDF files and ebooks inside will NOT be deleted. ` +
    `Only this collection category will be removed from the library.`
  );
  if (!confirmed) return;

  try {
    const res = await fetch(`/api/collections/${collId}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Collection folder deleted.', 'info');
      if (state.filterType === 'collection' && state.activeCollectionId === collId) {
        state.filterType = 'all';
        state.activeCollectionId = null;
        syncSidebarActiveState();
      }
      await Promise.all([loadCollections(), loadBooks(), loadStats()]);
      renderSettingsCollections();
    } else {
      showToast(data.error || 'Failed to delete collection', 'error');
    }
  } catch (err) {
    console.error(err);
    showToast('Error deleting collection.', 'error');
  }
}

// Settings Modal Logic
function openSettingsModal(tab = 'collections') {
  switchSettingsTab(tab);
  renderSettingsCollections();
  openModal('settingsModal');
}

function switchSettingsTab(tab) {
  const tabColls = document.getElementById('tabSettingsCollections');
  const tabStorage = document.getElementById('tabSettingsStorage');
  const contentColls = document.getElementById('settingsTabContentCollections');
  const contentStorage = document.getElementById('settingsTabContentStorage');

  if (tab === 'collections') {
    tabColls.classList.add('active');
    tabStorage.classList.remove('active');
    contentColls.style.display = 'block';
    contentStorage.style.display = 'none';
  } else {
    tabStorage.classList.add('active');
    tabColls.classList.remove('active');
    contentStorage.style.display = 'block';
    contentColls.style.display = 'none';
  }
}

function renderSettingsCollections() {
  const container = document.getElementById('settingsCollectionsList');
  if (!container) return;

  if (state.collections.length === 0) {
    container.innerHTML = `<div style="font-size:0.85rem; color:var(--text-muted); text-align:center; padding:1.5rem 0;">No collection folders yet. Create one to group your books.</div>`;
    return;
  }

  container.innerHTML = state.collections.map(c => `
    <div class="settings-collection-item">
      <div class="settings-coll-info">
        <span class="collection-color-dot" style="background-color: ${c.color}; width:14px; height:14px;"></span>
        <div style="overflow:hidden;">
          <div class="settings-coll-title">${escapeHtml(c.name)}</div>
          <div class="settings-coll-count">${c.book_count || 0} ${c.book_count === 1 ? 'book' : 'books'} in this folder</div>
        </div>
      </div>
      <div class="settings-coll-actions">
        <button class="btn btn-secondary btn-sm" onclick="openEditCollectionModal(${c.id})" title="Rename / Change Color">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          <span>Edit</span>
        </button>
        <button class="btn btn-sm" style="color:var(--danger); border:1px solid rgba(239,68,68,0.3); background:var(--danger-bg);"
                onclick="deleteCollectionSafe(${c.id}, event)" title="Delete folder (books remain safe)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          <span>Remove Folder</span>
        </button>
      </div>
    </div>
  `).join('');
}

async function openStorageFolder(type = 'ebooks') {
  try {
    const res = await fetch(`/api/open_folder?type=${type}`);
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Opening folder in Windows Explorer...', 'info');
    } else {
      showToast(data.error || 'Failed to open folder', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

function matchColorSwatch(containerSelector, targetHex) {
  const normTarget = String(targetHex || '').trim().toLowerCase();
  document.querySelectorAll(`${containerSelector} .color-swatch`).forEach(sw => {
    const styleAttr = (sw.getAttribute('style') || '').toLowerCase();
    const hexMatch = styleAttr.match(/#[0-9a-f]{6}/i);
    const swHex = hexMatch ? hexMatch[0].toLowerCase() : '';
    sw.classList.toggle('active', Boolean(normTarget && swHex === normTarget));
  });
}

function selectCollectionColor(color, el) {
  state.collectionColor = color;
  if (el) {
    document.querySelectorAll('#collectionColorSwatches .color-swatch').forEach(sw => sw.classList.remove('active'));
    el.classList.add('active');
  } else {
    matchColorSwatch('#collectionColorSwatches', color);
  }
}

async function submitCollection() {
  const name = document.getElementById('collectionNameInput').value.trim();
  if (!name) {
    showToast('Collection name is required!', 'error');
    return;
  }
  const desc = document.getElementById('collectionDescInput').value.trim();
  const editId = document.getElementById('collectionEditId').value;

  try {
    const url = editId ? `/api/collections/${editId}` : '/api/collections';
    const method = editId ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        description: desc,
        color: state.collectionColor
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message || 'Collection saved', 'success');
      closeModal('collectionModal');
      await Promise.all([loadCollections(), loadBooks(), loadStats()]);
      renderSettingsCollections();
    } else {
      showToast(data.error || 'Failed to save collection', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

// Edit Book Modal Logic
let currentEditingBook = null;
async function openEditBookModal(bookId, e) {
  if (e) e.stopPropagation();
  try {
    const res = await fetch(`/api/books/${bookId}`);
    const data = await res.json();
    if (!data.success || !data.book) return;

    const book = data.book;
    currentEditingBook = book;

    document.getElementById('editBookId').value = book.id;
    document.getElementById('editBookTitle').value = book.title;
    document.getElementById('editBookAuthor').value = book.author;
    state.editBookColor = book.cover_color || '#2563eb';
    selectEditBookColor(state.editBookColor);

    const activeCollIds = (book.collections || []).map(c => c.id);
    const container = document.getElementById('editBookCollectionsCheckboxes');
    container.innerHTML = state.collections.map(c => `
      <label style="font-size:0.82rem; display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" name="edit_collection" value="${c.id}" ${activeCollIds.includes(c.id) ? 'checked' : ''}>
        <span class="collection-color-dot" style="background:${c.color};"></span>
        <span>${escapeHtml(c.name)}</span>
      </label>
    `).join('');

    openModal('editBookModal');
  } catch (err) {
    console.error(err);
  }
}

function selectEditBookColor(color, el) {
  state.editBookColor = color;
  if (el) {
    document.querySelectorAll('#editBookColorSwatches .color-swatch').forEach(sw => sw.classList.remove('active'));
    el.classList.add('active');
  } else {
    matchColorSwatch('#editBookColorSwatches', color);
  }
}

async function submitEditBook() {
  if (!currentEditingBook) return;
  const bookId = currentEditingBook.id;
  const title = document.getElementById('editBookTitle').value.trim();
  if (!title) {
    showToast('Book title cannot be empty!', 'error');
    return;
  }
  const author = document.getElementById('editBookAuthor').value.trim();
  const collIds = Array.from(document.querySelectorAll('input[name="edit_collection"]:checked')).map(cb => parseInt(cb.value));

  try {
    const res = await fetch(`/api/books/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        author,
        collection_ids: collIds,
        cover_color: state.editBookColor
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast('Book details updated!', 'success');
      closeModal('editBookModal');
      await Promise.all([loadBooks(), loadCollections(), loadStats()]);
    } else {
      showToast(data.error || 'Failed to update book', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

async function deleteCurrentEditBook() {
  if (!currentEditingBook) return;
  if (!confirm(`Are you sure you want to delete "${currentEditingBook.title}" along with all its bookmarks, highlights, and notes?`)) return;

  try {
    const res = await fetch(`/api/books/${currentEditingBook.id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showToast('Book removed from library.', 'info');
      closeModal('editBookModal');
      await Promise.all([loadBooks(), loadCollections(), loadStats()]);
    } else {
      showToast(data.error || 'Failed to delete book', 'error');
    }
  } catch (err) {
    console.error(err);
  }
}

// Modal Helpers
function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.add('active');
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.remove('active');
}

// Toast Notifications
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Security Helper
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
