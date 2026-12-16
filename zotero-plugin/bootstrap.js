/* 3D_brain for Zotero 7–11 — Official Bootstrapped Extension (Zero .jsm imports) */

var ThreeDBrainPlugin = {
  id: '3d-brain@3d-brain.pages.dev',
  version: '1.1.5',
  rootURI: '',
  chromeHandle: null,
  BrainQuery: null,
  sectionID: null,
  readerPopupHandler: null,
  readerAnnotationHandler: null,
  readerContextMenuHandler: null,
  companionWindow: null,
  preferredAtlasId: 'anatomical-mni152',
  preferredHumanAtlasId: 'anatomical-mni152',
  selectionsByItem: new Map(),
  paneStates: new WeakMap(),
  activeInlineBrowsers: new Set(),
  paneAtlasSyncCallbacks: new Set(),
  addedElementIDs: new Set(),

  getLang() {
    try {
      const locale = String(Zotero.locale || Services.locale?.appLocaleAsBCP47 || 'en').toLowerCase();
      return locale.startsWith('zh') ? 'zh' : 'en';
    } catch {
      return 'en';
    }
  },

  detectTheme(win = null) {
    try {
      const targetWin = win || Zotero.getMainWindow?.();
      const prefScheme = Zotero.Prefs?.get?.('colorScheme', true) || Zotero.Prefs?.get?.('extensions.zotero.colorScheme', true);
      if (prefScheme === 'dark' || prefScheme === 'light') return prefScheme;
      if (targetWin?.document?.documentElement?.getAttribute?.('data-color-scheme') === 'dark') return 'dark';
      if (targetWin?.matchMedia?.('(prefers-color-scheme: dark)')?.matches) return 'dark';
    } catch { /* ignore */ }
    return 'light';
  },

  loadPreferredAtlas() {
    try {
      const saved = Zotero.Prefs.get('extensions.3d-brain.atlas', true);
      if (saved && this.BrainQuery?.ATLAS_OPTIONS?.some(a => a.id === saved)) {
        this.preferredAtlasId = saved;
      }
      const savedHuman = Zotero.Prefs.get('extensions.3d-brain.humanAtlas', true);
      const meta = this.BrainQuery.getAtlasMeta(savedHuman || this.preferredAtlasId);
      if (meta.edition === 'human' && meta.tissue === 'gray-matter') {
        this.preferredHumanAtlasId = meta.id;
      }
    } catch { /* ignore */ }
  },

  savePreferredAtlas(atlasId) {
    if (!atlasId) return;
    const meta = this.BrainQuery.getAtlasMeta(atlasId);
    if (meta.id === atlasId && meta.edition === 'human' && meta.tissue === 'gray-matter') {
      this.preferredHumanAtlasId = atlasId;
      try {
        Zotero.Prefs.set('extensions.3d-brain.humanAtlas', atlasId, true);
      } catch { /* Keep the session preference if preferences are read-only. */ }
    }
    if (this.preferredAtlasId === atlasId) return;
    this.preferredAtlasId = atlasId;
    try { Zotero.Prefs.set('extensions.3d-brain.atlas', atlasId, true); }
    catch { /* ignore */ }
    for (const syncFn of this.paneAtlasSyncCallbacks) {
      try { syncFn(atlasId); } catch { /* ignore */ }
    }
  },

  isCompanionAlive() {
    try {
      if (!this.companionWindow) return false;
      if (typeof Components !== 'undefined' && Components.utils?.isDeadWrapper?.(this.companionWindow)) {
        this.companionWindow = null;
        return false;
      }
      if (this.companionWindow.closed) {
        this.companionWindow = null;
        return false;
      }
      return true;
    } catch {
      this.companionWindow = null;
      return false;
    }
  },

  resolveParentItem(rawItemOrId) {
    try {
      let item = rawItemOrId;
      if (typeof item === 'number') item = Zotero.Items.get(item);
      if (!item) {
        const win = Zotero.getMainWindow?.();
        const selected = win?.ZoteroPane?.getSelectedItems?.();
        if (selected && selected.length) item = selected[0];
      }
      if (!item) return null;
      if ((item.isAttachment?.() || item.isNote?.()) && item.parentID) {
        return Zotero.Items.get(item.parentID) || item;
      }
      return item;
    } catch {
      return null;
    }
  },

  resolveParentItemID(rawItemOrId) {
    return this.resolveParentItem(rawItemOrId)?.id || null;
  },

  getActivePaperMeta(rawItemOrId = null) {
    const item = this.resolveParentItem(rawItemOrId);
    if (!item) return { parentItemID: null, title: '' };
    let title = '';
    try {
      title = String(item.getField?.('title') || item.getDisplayTitle?.() || '').trim();
    } catch { /* ignore */ }
    if (title.length > 48) title = `${title.slice(0, 47)}…`;
    return { parentItemID: item.id || null, title };
  },

  buildPdfOpenUrl(readerOrItemId, pageIndex, pageLabel) {
    try {
      const attachmentID = typeof readerOrItemId === 'number' ? readerOrItemId : readerOrItemId?.itemID;
      if (!attachmentID) return '';
      const attachment = Zotero.Items.get(attachmentID);
      if (!attachment?.key) return '';
      const lib = Zotero.Libraries.get(attachment.libraryID);
      const libPath = lib?.libraryType === 'group' && lib.groupID
        ? `groups/${lib.groupID}`
        : 'library';
      const pageNum = Number.isInteger(pageIndex) && pageIndex >= 0
        ? pageIndex + 1
        : (/^\d+$/.test(String(pageLabel || '').trim()) ? Number(pageLabel) : null);
      const pageSuffix = pageNum ? `?page=${pageNum}` : '';
      return `zotero://open-pdf/${libPath}/items/${attachment.key}${pageSuffix}`;
    } catch {
      return '';
    }
  },

  async saveToZoteroNote(opts = {}) {
    const parentItem = this.resolveParentItem(opts.parentItemID);
    const lang = this.getLang();
    const en = lang === 'en';
    const rawEntries = Array.isArray(opts.entries) && opts.entries.length
      ? opts.entries
      : [opts];

    const entryHtmlList = rawEntries
      .filter(e => e && (e.coordinate || e.regionName || e.query))
      .map(e => this.BrainQuery.buildZoteroNoteEntryHtml({
        coordinate: e.coordinate || null,
        query: e.query || '',
        regionName: e.regionName || '',
        regionIds: e.regionIds || null,
        yeo7: e.yeo7 || '',
        atlasId: e.atlasId || this.preferredAtlasId,
        space: e.space || '',
        memo: e.memo || '',
        pageLabel: e.pageLabel || '',
        pdfOpenUrl: e.pdfOpenUrl || '',
        lang,
      }));
    if (!entryHtmlList.length) return { saved: false, addedCount: 0 };

    const activePane = Zotero.getActiveZoteroPane?.() || Zotero.getMainWindow?.()?.ZoteroPane;
    const libraryID = parentItem?.libraryID || activePane?.getSelectedLibraryID?.() || Zotero.Libraries.userLibraryID;
    const library = Zotero.Libraries.get?.(libraryID);
    if (library && library.editable === false) {
      return { saved: false, readOnly: true, addedCount: 0 };
    }

    const marker = 'data-3d-brain-notes="true"';
    const noteTag = '3D_brain';
    const heading = en ? '3D_brain Coordinates & Regions' : '3D_brain 坐标与脑区笔记';

    const appendEntries = (existingContent) => {
      const fresh = entryHtmlList.filter(html => !existingContent.includes(html));
      if (!fresh.length) return { updated: existingContent, addedCount: 0 };
      const joined = fresh.join('');
      const lastCloseUl = existingContent.lastIndexOf('</ul>');
      const updated = lastCloseUl >= 0
        ? `${existingContent.slice(0, lastCloseUl)}${joined}${existingContent.slice(lastCloseUl)}`
        : `${existingContent}<ul>${joined}</ul>`;
      return { updated, addedCount: fresh.length };
    };

    if (parentItem && parentItem.isRegularItem?.()) {
      const noteIDs = parentItem.getNotes?.() || [];
      for (const noteID of noteIDs) {
        const existing = Zotero.Items.get(noteID);
        const content = existing?.getNote?.() || '';
        const isManaged = content.includes(marker) || existing?.hasTag?.(noteTag);
        if (!isManaged) continue;
        const { updated, addedCount } = appendEntries(content);
        if (!addedCount) return { saved: true, duplicate: true, addedCount: 0 };
        existing.setNote(updated);
        if (typeof existing.addTag === 'function' && !existing.hasTag?.(noteTag)) {
          existing.addTag(noteTag);
        }
        await existing.saveTx();
        return { saved: true, duplicate: false, addedCount };
      }
      const note = new Zotero.Item('note');
      note.libraryID = parentItem.libraryID;
      note.parentID = parentItem.id;
      note.setNote(`<div ${marker}><h2>${heading}</h2><ul>${entryHtmlList.join('')}</ul></div>`);
      if (typeof note.addTag === 'function') note.addTag(noteTag);
      await note.saveTx();
      return { saved: true, duplicate: false, addedCount: entryHtmlList.length };
    }

    const note = new Zotero.Item('note');
    note.libraryID = libraryID;
    note.setNote(`<div ${marker}><h2>${heading}</h2><ul>${entryHtmlList.join('')}</ul></div>`);
    if (typeof note.addTag === 'function') note.addTag(noteTag);
    await note.saveTx();
    return { saved: true, duplicate: false, addedCount: entryHtmlList.length };
  },

  openCompanion(payload = {}) {
    if (payload.focusOnly && this.isCompanionAlive()) {
      try {
        if (this.companionWindow.windowState === this.companionWindow.STATE_MINIMIZED) {
          this.companionWindow.restore();
        }
        this.companionWindow.updateBrainQuery?.({ focusOnly: true });
        this.companionWindow.focus();
        return;
      } catch {
        this.companionWindow = null;
      }
    }

    const paper = this.getActivePaperMeta(payload.parentItemID);
    const merged = {
      atlasId: payload.atlasId || this.preferredAtlasId,
      coordinate: payload.coordinate || null,
      coordinates: payload.coordinates || (payload.coordinate ? [payload.coordinate] : []),
      coordinateItems: payload.coordinateItems || (payload.coordinate ? [{ point: payload.coordinate, label: '' }] : []),
      space: payload.space || 'MNI152',
      query: payload.query !== undefined ? payload.query : '',
      parentItemID: paper.parentItemID,
      parentTitle: payload.parentTitle || paper.title,
      pageLabel: payload.pageLabel || '',
      pdfOpenUrl: payload.pdfOpenUrl || '',
    };
    if (merged.parentItemID && (merged.coordinate || merged.query)) {
      this.selectionsByItem.set(merged.parentItemID, merged);
    }

    if (this.isCompanionAlive()) {
      try {
        if (this.companionWindow.windowState === this.companionWindow.STATE_MINIMIZED) {
          this.companionWindow.restore();
        }
        if (typeof this.companionWindow.updateBrainQuery === 'function') {
          this.companionWindow.updateBrainQuery(merged);
        } else if (this.companionWindow.arguments?.[0]) {
          this.companionWindow.arguments[0].payload = merged;
        }
        this.companionWindow.focus();
        return;
      } catch {
        this.companionWindow = null;
      }
    }

    const mainWin = Zotero.getMainWindow?.() || Services.wm.getMostRecentWindow('navigator:browser');
    if (!mainWin) {
      const meta = this.BrainQuery.getAtlasMeta(merged.atlasId);
      const fallbackUrl = this.BrainQuery.buildAppUrl({
        edition: meta.edition,
        atlasId: merged.atlasId,
        coordinate: merged.coordinate,
        query: merged.query,
        lang: this.getLang(),
        embed: false,
      });
      Zotero.launchURL(fallbackUrl);
      return;
    }

    const dialogArgs = {
      Zotero,
      BrainQuery: this.BrainQuery,
      pluginVersion: this.version,
      payload: merged,
      getLang: () => this.getLang(),
      getTheme: () => this.detectTheme(mainWin),
      getActivePaper: () => this.getActivePaperMeta(),
      getPreferredHumanAtlas: () => this.preferredHumanAtlasId,
      onAtlasChanged: id => this.savePreferredAtlas(id),
      onSaveNote: opts => this.saveToZoteroNote(opts),
      onClose: () => { this.companionWindow = null; },
    };

    // Omit hardcoded width/height so XUL <window persist="screenX screenY width height sizemode"> works.
    const windowFeatures = 'chrome,dialog=no,resizable=yes,minimizable=yes,titlebar=yes,close=yes,centerscreen=yes';

    try {
      this.companionWindow = mainWin.openDialog(
        'chrome://3d-brain/content/companion.xhtml',
        'three-d-brain-companion',
        windowFeatures,
        dialogArgs,
      );
    } catch (chromeErr) {
      Zotero.logError(chromeErr);
      try {
        this.companionWindow = mainWin.openDialog(
          this.rootURI + 'content/companion.xhtml',
          'three-d-brain-companion',
          windowFeatures,
          dialogArgs,
        );
      } catch (rootErr) {
        Zotero.logError(rootErr);
        const meta = this.BrainQuery.getAtlasMeta(merged.atlasId);
        const fallbackUrl = this.BrainQuery.buildAppUrl({
          edition: meta.edition,
          atlasId: merged.atlasId,
          coordinate: merged.coordinate,
          query: merged.query,
          lang: this.getLang(),
          embed: false,
        });
        Zotero.launchURL(fallbackUrl);
      }
    }
  },

  injectReaderStyle(doc) {
    if (!doc || doc.getElementById('three-d-brain-reader-css')) return;
    const style = doc.createElement('style');
    style.id = 'three-d-brain-reader-css';
    style.textContent = `
      .three-d-brain-selection-row {
        display: flex;
        align-items: center;
        margin-top: 6px;
        padding-top: 6px;
        border-top: 1px solid rgba(128, 128, 128, 0.2);
      }
      .three-d-brain-popup-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 26px;
        padding: 0 10px;
        border-radius: 7px;
        border: 1px solid rgba(59, 108, 246, 0.28);
        background: rgba(59, 108, 246, 0.09);
        color: #244dc7;
        font-size: 12px;
        font-weight: 560;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 120ms ease, border-color 120ms ease;
      }
      .three-d-brain-popup-btn:hover {
        background: rgba(59, 108, 246, 0.16);
        border-color: rgba(59, 108, 246, 0.45);
      }
      .three-d-brain-popup-btn[data-kind="region"] {
        border-color: rgba(128, 128, 128, 0.26);
        background: rgba(128, 128, 128, 0.08);
        color: inherit;
      }
      .three-d-brain-popup-btn[data-kind="region"]:hover {
        border-color: rgba(59, 108, 246, 0.38);
        background: rgba(59, 108, 246, 0.10);
      }
      @media (prefers-color-scheme: dark) {
        .three-d-brain-popup-btn {
          border-color: rgba(99, 144, 255, 0.38);
          background: rgba(99, 144, 255, 0.18);
          color: #9ec0ff;
        }
        .three-d-brain-popup-btn:hover {
          background: rgba(99, 144, 255, 0.26);
        }
      }
    `;
    (doc.head || doc.documentElement)?.appendChild(style);
  },

  renderReaderLookupRow({ reader, doc, params, append }) {
    const selectedText = String(
      params?.annotation?.text ||
      params?.text ||
      reader?._iframeWindow?.getSelection?.()?.toString?.() ||
      '',
    ).trim();
    if (!selectedText || !doc || typeof append !== 'function') return;

    const parsed = this.BrainQuery.extractBrainQueryFromSelection(selectedText, { mode: 'popup' });
    if (!parsed) return;

    this.injectReaderStyle(doc);
    const en = this.getLang() === 'en';
    const row = doc.createElement('div');
    row.className = 'three-d-brain-selection-row';

    const mainBtn = doc.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'three-d-brain-popup-btn';
    mainBtn.dataset.kind = parsed.kind;

    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 20 20');
    icon.setAttribute('width', '13');
    icon.setAttribute('height', '13');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.7');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    const p1 = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M3.2 10.6C2.6 6.8 5.8 3.6 9.8 3.6M11.6 3.9C15.2 4.6 17.4 7.8 16.8 11.4M5.6 9.8C4.6 7.4 6.8 5.6 9 5.8C10.4 6 10.2 8.8 8.4 9.8M4.2 12.6C6.5 14.4 11 14.4 14 13.6');
    icon.appendChild(p1);

    const textSpan = doc.createElement('span');
    if (parsed.kind === 'coordinate') {
      const ptStr = this.BrainQuery.formatCoord(parsed.coordinate);
      const prefix = parsed.edition === 'animal'
        ? (en ? 'Animal 3D' : '动物脑定位')
        : (en ? 'Locate' : '定位');
      textSpan.textContent = parsed.coordinates.length > 1
        ? (en ? `${prefix} (${parsed.coordinates.length} coords)` : `${prefix} (${parsed.coordinates.length} 个坐标)`)
        : `${prefix} (${ptStr})`;
    } else {
      const shortQ = parsed.query.length > 22 ? `${parsed.query.slice(0, 22)}…` : parsed.query;
      textSpan.textContent = en ? `3D Atlas: "${shortQ}"` : `脑图谱查「${shortQ}」`;
    }

    mainBtn.appendChild(icon);
    mainBtn.appendChild(textSpan);

    mainBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const pageLabel = params?.annotation?.pageLabel || '';
      const pageIndex = params?.annotation?.position?.pageIndex;
      const pdfOpenUrl = this.buildPdfOpenUrl(reader, pageIndex, pageLabel);
      this.openCompanion({
        atlasId: this.BrainQuery.resolveTargetAtlasId(
          parsed,
          this.preferredAtlasId,
          this.preferredHumanAtlasId,
        ),
        coordinate: parsed.coordinate,
        coordinates: parsed.coordinates,
        coordinateItems: parsed.coordinateItems,
        space: parsed.space || 'MNI152',
        query: parsed.query || '',
        parentItemID: reader?.itemID,
        pageLabel,
        pdfOpenUrl,
      });
    });

    row.appendChild(mainBtn);
    append(row);
  },

  registerReaderPopup() {
    if (!Zotero.Reader?.registerEventListener) return;

    this.readerPopupHandler = event => {
      try { this.renderReaderLookupRow(event || {}); }
      catch (err) { Zotero.logError(err); }
    };
    Zotero.Reader.registerEventListener('renderTextSelectionPopup', this.readerPopupHandler, this.id);

    this.readerAnnotationHandler = event => {
      try { this.renderReaderLookupRow(event || {}); }
      catch (err) { Zotero.logError(err); }
    };
    try {
      Zotero.Reader.registerEventListener('renderAnnotationPopup', this.readerAnnotationHandler, this.id);
    } catch { /* older Zotero builds may not expose this hook */ }

    this.readerContextMenuHandler = event => {
      try {
        const { reader, params, append } = event || {};
        if (typeof append !== 'function') return;
        const selectedText = String(
          params?.text ||
          params?.annotation?.text ||
          reader?._iframeWindow?.getSelection?.()?.toString?.() ||
          '',
        ).trim();
        if (!selectedText || selectedText.length > 140) return;
        const parsed = this.BrainQuery.extractBrainQueryFromSelection(selectedText, { mode: 'manual' });
        if (!parsed) return;
        const en = this.getLang() === 'en';
        const shortLabel = selectedText.length > 26 ? `${selectedText.slice(0, 26)}…` : selectedText;
        append({
          label: en ? `Look up "${shortLabel}" in 3D_brain` : `在 3D_brain 中查询「${shortLabel}」`,
          onCommand: () => {
            const pageLabel = params?.annotation?.pageLabel || '';
            const pageIndex = params?.annotation?.position?.pageIndex;
            this.openCompanion({
              atlasId: this.BrainQuery.resolveTargetAtlasId(
                parsed,
                this.preferredAtlasId,
                this.preferredHumanAtlasId,
              ),
              coordinate: parsed.coordinate,
              coordinates: parsed.coordinates,
              coordinateItems: parsed.coordinateItems,
              space: parsed.space || 'MNI152',
              query: parsed.query || '',
              parentItemID: reader?.itemID,
              pageLabel,
              pdfOpenUrl: this.buildPdfOpenUrl(reader, pageIndex, pageLabel),
            });
          },
        });
      } catch (err) {
        Zotero.logError(err);
      }
    };
    try {
      Zotero.Reader.registerEventListener('renderContextMenu', this.readerContextMenuHandler, this.id);
    } catch { /* ignore if unsupported */ }
  },

  injectWindowStyle(win) {
    try {
      const doc = win?.document;
      if (!doc || doc.getElementById('three-d-brain-zotero-css')) return;
      const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
      style.id = 'three-d-brain-zotero-css';
      style.textContent = `
        #three-d-brain-item-section .icon,
        [data-pane-id="three-d-brain-item-section"] .icon {
          -moz-context-properties: fill, stroke;
          fill: currentColor;
          stroke: currentColor;
        }
        .tdb-pane {
          --tdb-surface: var(--material-control, #ffffff);
          --tdb-sub: var(--material-sidepane, #f4f6f8);
          --tdb-text: var(--fill-primary, #151a1d);
          --tdb-muted: var(--fill-secondary, #5a6670);
          --tdb-border: var(--fill-quinary, rgba(15, 23, 42, 0.14));
          --tdb-accent: #3b6cf6;
          --tdb-accent-hover: #2958e0;
          --tdb-accent-soft: rgba(59, 108, 246, 0.11);
          --tdb-accent-ring: rgba(59, 108, 246, 0.30);
          --tdb-accent-ink: #244dc7;
          --tdb-jade: #179b73;
          --tdb-jade-soft: rgba(34, 154, 111, 0.11);
          --tdb-jade-border: rgba(34, 154, 111, 0.34);
          --tdb-jade-ink: #156e4d;
          --tdb-amber: #c77d1a;
          --tdb-danger-ink: #c92a2a;
          --tdb-popover: #ffffff;
          display: flex;
          flex-direction: column;
          gap: 7px;
          padding: 4px 0 2px;
          font-size: 12px;
          color: var(--tdb-text);
        }
        @media (prefers-color-scheme: dark) {
          .tdb-pane {
            --tdb-surface: var(--material-control, #1d232a);
            --tdb-sub: var(--material-sidepane, #171d24);
            --tdb-text: var(--fill-primary, #eef3f7);
            --tdb-muted: var(--fill-secondary, #9aa8b4);
            --tdb-border: var(--fill-quinary, rgba(255, 255, 255, 0.14));
            --tdb-accent-soft: rgba(99, 144, 255, 0.22);
            --tdb-accent-ring: rgba(99, 144, 255, 0.42);
            --tdb-accent-ink: #9ec0ff;
            --tdb-jade: #34d399;
            --tdb-jade-soft: rgba(54, 194, 142, 0.18);
            --tdb-jade-border: rgba(52, 211, 153, 0.36);
            --tdb-jade-ink: #6ee7b7;
            --tdb-amber: #fbbf24;
            --tdb-danger-ink: #ff9494;
            --tdb-popover: #1b2229;
          }
        }
        .tdb-row { display: flex; align-items: center; gap: 5px; flex-wrap: nowrap; }
        .tdb-input {
          flex: 1 1 auto;
          min-width: 0;
          height: 27px;
          padding: 0 8px;
          border-radius: 7px;
          border: 1px solid var(--tdb-border);
          background: var(--tdb-surface);
          color: var(--tdb-text);
          font-size: 12px;
        }
        .tdb-input:focus-visible { outline: 2px solid var(--tdb-accent); outline-offset: 0; }
        .tdb-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          height: 27px;
          padding: 0 9px;
          border-radius: 7px;
          border: 1px solid var(--tdb-border);
          background: var(--tdb-surface);
          color: var(--tdb-text);
          font-size: 11.5px;
          font-weight: 550;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .tdb-btn:hover { border-color: var(--tdb-accent-ring); }
        .tdb-btn.primary {
          background: var(--tdb-accent);
          border-color: var(--tdb-accent-hover);
          color: #ffffff;
          font-weight: 600;
        }
        .tdb-btn.primary:hover { background: var(--tdb-accent-hover); }
        .tdb-btn.flex { flex: 1 1 0; min-width: 0; padding: 0 6px; }
        .tdb-btn.active {
          background: var(--tdb-accent-soft);
          border-color: var(--tdb-accent-ring);
          color: var(--tdb-accent-ink);
        }
        .tdb-btn.note {
          background: var(--tdb-jade-soft);
          border-color: var(--tdb-jade-border);
          color: var(--tdb-jade-ink);
          font-weight: 600;
        }
        .tdb-btn.icon { width: 27px; padding: 0; }
        .tdb-atlas-row {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .tdb-atlas-caption {
          font-size: 11px;
          color: var(--tdb-muted);
          white-space: nowrap;
        }
        .tdb-atlas-trigger {
          flex: 1 1 auto;
          min-width: 0;
          justify-content: space-between;
          height: 25px;
          padding: 0 8px;
          font-size: 11.5px;
        }
        .tdb-atlas-trigger-main {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
          overflow: hidden;
        }
        .tdb-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          flex-shrink: 0;
          background: var(--tdb-accent);
        }
        .tdb-atlas-trigger[data-tissue="white-matter"] .tdb-dot { background: var(--tdb-jade); }
        .tdb-atlas-trigger[data-tissue="animal"] .tdb-dot { background: var(--tdb-amber); }
        .tdb-ellipsis {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .tdb-atlas-menu {
          position: fixed;
          z-index: 9999;
          width: 262px;
          max-height: 340px;
          overflow-y: auto;
          padding: 5px;
          border-radius: 11px;
          background: var(--tdb-popover);
          border: 1px solid var(--tdb-border);
          box-shadow: 0 12px 32px -8px rgba(0, 0, 0, 0.28);
          color: var(--tdb-text);
        }
        .tdb-atlas-menu[hidden] { display: none; }
        .tdb-menu-group {
          padding: 4px 8px 2px;
          font-size: 10px;
          font-weight: 700;
          color: var(--tdb-muted);
        }
        .tdb-menu-div {
          height: 1px;
          margin: 4px 6px;
          background: var(--tdb-border);
          opacity: 0.6;
        }
        .tdb-menu-opt {
          display: grid;
          grid-template-columns: 14px minmax(0, 1fr) auto;
          align-items: center;
          gap: 6px;
          width: 100%;
          min-height: 28px;
          padding: 3px 8px;
          border: 1px solid transparent;
          border-radius: 7px;
          background: transparent;
          color: inherit;
          font-size: 11.5px;
          text-align: left;
          cursor: pointer;
        }
        .tdb-menu-opt:hover { background: var(--tdb-accent-soft); }
        .tdb-menu-opt[aria-selected="true"] {
          background: var(--tdb-accent-soft);
          border-color: var(--tdb-accent-ring);
          color: var(--tdb-accent-ink);
          font-weight: 600;
        }
        .tdb-menu-count {
          font-size: 10.5px;
          color: var(--tdb-muted);
          font-variant-numeric: tabular-nums;
        }
        .tdb-status {
          font-size: 11px;
          color: var(--tdb-muted);
          min-height: 0;
        }
        .tdb-status:empty { display: none; }
        .tdb-status[data-tone="ok"] { color: var(--tdb-jade-ink); }
        .tdb-status[data-tone="error"] { color: var(--tdb-danger-ink); }
        .tdb-inline-host {
          display: none;
          width: 100%;
          height: 320px;
          border-radius: 9px;
          overflow: hidden;
          border: 1px solid var(--tdb-border);
          background: var(--tdb-sub);
        }
      `;
      (doc.head || doc.documentElement)?.appendChild(style);
      this.addedElementIDs.add(style.id);
    } catch (err) {
      Zotero.logError(err);
    }
  },

  ensureSelectDropdownForDoc(doc) {
    try {
      if (doc.getElementById('ContentSelectDropdown')) return 'ContentSelectDropdown';
      const customId = 'three-d-brain-select-dropdown';
      if (doc.getElementById(customId)) return customId;
      const popupset = doc.createXULElement('popupset');
      popupset.id = 'three-d-brain-popupset';
      const menulist = doc.createXULElement('menulist');
      menulist.id = customId;
      menulist.setAttribute('popuponly', 'true');
      menulist.setAttribute('hidden', 'true');
      const popup = doc.createXULElement('menupopup');
      popup.setAttribute('rolluponmousewheel', 'true');
      popup.setAttribute('activateontab', 'true');
      popup.setAttribute('position', 'after_start');
      popup.setAttribute('level', 'parent');
      menulist.appendChild(popup);
      popupset.appendChild(menulist);
      doc.documentElement?.appendChild(popupset);
      this.addedElementIDs.add(popupset.id);
      return customId;
    } catch {
      return '';
    }
  },

  navigateXulBrowser(browser, url) {
    const allowedPrefix = 'https://sonia1maslova.github.io/3D-brain/';
    const rawUrl = String(url || '');
    const candidatePath = rawUrl.startsWith(allowedPrefix)
      ? rawUrl.slice(allowedPrefix.length)
      : '';
    const safePath = /^\/\/|[\r\n\0]/.test(candidatePath) ? '' : candidatePath;
    try {
      const principal = Services.scriptSecurityManager.createNullPrincipal
        ? Services.scriptSecurityManager.createNullPrincipal({})
        : Services.scriptSecurityManager.getSystemPrincipal();
      if (typeof browser.fixupAndLoadURIString === 'function') {
        browser.fixupAndLoadURIString(`https://sonia1maslova.github.io/3D-brain/${safePath}`, {
          triggeringPrincipal: principal,
        });
        return;
      }
      if (typeof browser.loadURI === 'function') {
        browser.loadURI(
          Services.io.newURI(`https://sonia1maslova.github.io/3D-brain/${safePath}`),
          { triggeringPrincipal: principal },
        );
        return;
      }
    } catch { /* fallback below */ }
    browser.setAttribute('src', `https://sonia1maslova.github.io/3D-brain/${safePath}`);
  },

  registerItemPaneSection() {
    if (!Zotero.ItemPaneManager?.registerSection) return;
    try {
      this.sectionID = Zotero.ItemPaneManager.registerSection({
        paneID: 'three-d-brain-item-section',
        pluginID: this.id,
        header: {
          l10nID: 'three-d-brain-section-header',
          icon: this.rootURI + 'icons/icon.svg',
        },
        sidenav: {
          l10nID: 'three-d-brain-section-sidenav',
          icon: this.rootURI + 'icons/icon.svg',
        },
        onItemChange: ({ item, setEnabled }) => setEnabled(Boolean(item)),
        onDestroy: ({ body }) => {
          const state = this.paneStates.get(body);
          if (!state) return;
          try { state.cleanup(); } catch { /* ignore */ }
          this.paneStates.delete(body);
        },
        onRender: ({ body, item }) => {
          try {
            const doc = body.ownerDocument;
            const win = doc.defaultView;
            win?.MozXULElement?.insertFTLIfNeeded?.('3d-brain.ftl');
            this.injectWindowStyle(win);

            let state = this.paneStates.get(body);
            if (!state) {
              const en = this.getLang() === 'en';
              const html = tag => doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
              body.replaceChildren();

              const wrap = html('div');
              wrap.className = 'tdb-pane';

              const row1 = html('div');
              row1.className = 'tdb-row';

              const input = html('input');
              input.type = 'text';
              input.className = 'tdb-input';
              input.placeholder = en ? 'MNI (-42, 18, 24) or region' : 'MNI 坐标或脑区名';

              const goBtn = html('button');
              goBtn.type = 'button';
              goBtn.className = 'tdb-btn primary';
              goBtn.textContent = en ? '3D View' : '3D 查看';

              const row2 = html('div');
              row2.className = 'tdb-row';

              const inlineBtn = html('button');
              inlineBtn.type = 'button';
              inlineBtn.className = 'tdb-btn flex';
              inlineBtn.setAttribute('aria-pressed', 'false');
              inlineBtn.textContent = en ? 'Preview ▾' : '内嵌预览 ▾';

              const noteBtn = html('button');
              noteBtn.type = 'button';
              noteBtn.className = 'tdb-btn flex note';
              noteBtn.textContent = en ? 'Save Note' : '记入笔记';

              const extBtn = html('button');
              extBtn.type = 'button';
              extBtn.className = 'tdb-btn icon';
              extBtn.textContent = '↗';
              extBtn.title = en ? 'Open in external browser' : '在外部浏览器打开';

              const atlasRow = html('div');
              atlasRow.className = 'tdb-atlas-row';
              const atlasCaption = html('span');
              atlasCaption.className = 'tdb-atlas-caption';
              atlasCaption.textContent = en ? 'Atlas' : '图谱';
              const atlasTrigger = html('button');
              atlasTrigger.type = 'button';
              atlasTrigger.className = 'tdb-btn tdb-atlas-trigger';
              atlasTrigger.setAttribute('aria-haspopup', 'listbox');
              atlasTrigger.setAttribute('aria-expanded', 'false');

              const atlasMenu = html('div');
              atlasMenu.className = 'tdb-atlas-menu';
              atlasMenu.setAttribute('role', 'listbox');
              atlasMenu.setAttribute('hidden', 'hidden');
              (doc.documentElement || body).appendChild(atlasMenu);

              const status = html('div');
              status.className = 'tdb-status';

              const inlineHost = html('div');
              inlineHost.className = 'tdb-inline-host';

              state = {
                currentItem: item,
                atlasId: this.preferredAtlasId,
                menuOpen: false,
                inlineOpen: false,
                inlineBrowser: null,
                inlineBaseUrl: '',
                inlineEdition: 'human',
                inlineSeq: 0,
                statusTimer: null,
                input,
                status,
                cleanup: () => {},
              };

              const setStatus = (msg, tone = 'muted') => {
                clearTimeout(state.statusTimer);
                status.textContent = msg || '';
                status.dataset.tone = tone;
                if (msg) {
                  state.statusTimer = win.setTimeout(() => { status.textContent = ''; }, 3200);
                }
              };

              const renderAtlasTrigger = () => {
                const meta = this.BrainQuery.getAtlasMeta(state.atlasId);
                atlasTrigger.dataset.tissue = meta.tissue || 'gray-matter';
                const main = html('span');
                main.className = 'tdb-atlas-trigger-main';
                const dot = html('span');
                dot.className = 'tdb-dot';
                const txt = html('span');
                txt.className = 'tdb-ellipsis';
                txt.textContent = en ? meta.en : meta.zh;
                main.appendChild(dot);
                main.appendChild(txt);
                const chev = html('span');
                chev.textContent = '▾';
                atlasTrigger.replaceChildren(main, chev);
                atlasTrigger.title = en ? meta.en : meta.zh;
              };

              const closeAtlasMenu = () => {
                if (!state.menuOpen) return;
                state.menuOpen = false;
                atlasMenu.setAttribute('hidden', 'hidden');
                atlasTrigger.setAttribute('aria-expanded', 'false');
              };

              const updateInlineBrowser = ({ forceReload = false } = {}) => {
                if (!state.inlineOpen) return;
                const payload = parseInputPayload();
                const meta = this.BrainQuery.getAtlasMeta(payload.atlasId);
                const edition = meta.edition || 'human';
                const theme = this.detectTheme(win);
                const needFull = !state.inlineBrowser || forceReload || edition !== state.inlineEdition;

                if (needFull) {
                  const base = this.BrainQuery.buildAppUrl({
                    edition,
                    lang: this.getLang(),
                    embed: 'mini',
                    host: 'zotero-sidebar',
                    theme,
                    pluginVersion: this.version,
                    asHash: false,
                  });
                  const hash = this.BrainQuery.buildAppUrl({
                    edition,
                    atlasId: payload.atlasId,
                    coordinate: payload.coordinate,
                    query: payload.query,
                    lang: this.getLang(),
                    theme,
                    asHash: true,
                    bridgeKind: 'cmd',
                    seq: ++state.inlineSeq,
                    auto: Boolean(!payload.coordinate && payload.query),
                  });
                  state.inlineBaseUrl = base;
                  state.inlineEdition = edition;
                  if (!state.inlineBrowser) {
                    const browser = doc.createXULElement('browser');
                    browser.setAttribute('type', 'content');
                    browser.setAttribute('remote', 'true');
                    browser.setAttribute('maychangeremoteness', 'true');
                    browser.setAttribute('disableglobalhistory', 'true');
                    const dropdownId = this.ensureSelectDropdownForDoc(doc);
                    if (dropdownId) browser.setAttribute('selectmenulist', dropdownId);
                    browser.setAttribute('flex', '1');
                    browser.style.cssText = 'width:100%;height:100%;border:0;';
                    inlineHost.appendChild(browser);
                    state.inlineBrowser = browser;
                    this.activeInlineBrowsers.add(browser);
                  }
                  this.navigateXulBrowser(state.inlineBrowser, `${base}${hash}`);
                  return;
                }

                const hash = this.BrainQuery.buildAppUrl({
                  edition,
                  atlasId: payload.atlasId,
                  coordinate: payload.coordinate,
                  query: payload.query,
                  lang: this.getLang(),
                  theme,
                  asHash: true,
                  bridgeKind: 'cmd',
                  seq: ++state.inlineSeq,
                  auto: Boolean(!payload.coordinate && payload.query),
                });
                this.navigateXulBrowser(state.inlineBrowser, `${state.inlineBaseUrl}${hash}`);
              };

              const renderAtlasMenu = () => {
                atlasMenu.replaceChildren();
                const groups = [
                  { label: en ? 'Gray-Matter' : '灰质图谱', items: this.BrainQuery.ATLAS_OPTIONS.filter(a => a.tissue === 'gray-matter') },
                  { label: en ? 'White-Matter' : '白质纤维束', items: this.BrainQuery.ATLAS_OPTIONS.filter(a => a.tissue === 'white-matter') },
                  { label: en ? 'Animal Brain' : '动物脑图谱', items: this.BrainQuery.ATLAS_OPTIONS.filter(a => a.tissue === 'animal') },
                ];
                groups.forEach((group, gIdx) => {
                  if (!group.items.length) return;
                  if (gIdx > 0) {
                    const div = html('div');
                    div.className = 'tdb-menu-div';
                    atlasMenu.appendChild(div);
                  }
                  const head = html('div');
                  head.className = 'tdb-menu-group';
                  head.textContent = group.label;
                  atlasMenu.appendChild(head);
                  for (const opt of group.items) {
                    const btn = html('button');
                    btn.type = 'button';
                    btn.className = 'tdb-menu-opt';
                    const active = state.atlasId === opt.id;
                    btn.setAttribute('role', 'option');
                    btn.setAttribute('aria-selected', String(active));
                    const chk = html('span');
                    chk.textContent = active ? '✓' : '';
                    const lbl = html('span');
                    lbl.className = 'tdb-ellipsis';
                    lbl.textContent = en ? opt.en : opt.zh;
                    const cnt = html('span');
                    cnt.className = 'tdb-menu-count';
                    cnt.textContent = opt.count ? String(opt.count) : '';
                    btn.appendChild(chk);
                    btn.appendChild(lbl);
                    btn.appendChild(cnt);
                    btn.addEventListener('click', e => {
                      e.preventDefault();
                      e.stopPropagation();
                      closeAtlasMenu();
                      state.atlasId = opt.id;
                      renderAtlasTrigger();
                      this.savePreferredAtlas(opt.id);
                      if (state.inlineOpen) updateInlineBrowser();
                    });
                    atlasMenu.appendChild(btn);
                  }
                });
              };

              const onDocPointerDown = e => {
                if (!state.menuOpen) return;
                if (atlasMenu.contains(e.target) || atlasTrigger.contains(e.target)) return;
                closeAtlasMenu();
              };
              doc.addEventListener('pointerdown', onDocPointerDown, true);

              const syncFromGlobalAtlas = nextId => {
                if (!nextId || state.atlasId === nextId) return;
                state.atlasId = nextId;
                renderAtlasTrigger();
              };
              this.paneAtlasSyncCallbacks.add(syncFromGlobalAtlas);

              const parseInputPayload = () => {
                const raw = input.value.trim();
                const parsed = raw ? this.BrainQuery.extractBrainQueryFromSelection(raw, { mode: 'manual' }) : null;
                return {
                  atlasId: this.BrainQuery.resolveTargetAtlasId(
                    parsed,
                    state.atlasId || this.preferredAtlasId,
                    this.preferredHumanAtlasId,
                  ),
                  coordinate: parsed?.kind === 'coordinate' ? parsed.coordinate : null,
                  coordinates: parsed?.kind === 'coordinate' ? parsed.coordinates : [],
                  coordinateItems: parsed?.kind === 'coordinate' ? (parsed.coordinateItems || []) : [],
                  space: parsed?.space || 'MNI152',
                  query: parsed?.kind === 'region' ? parsed.query : (parsed ? '' : raw),
                  parentItemID: state.currentItem?.id,
                };
              };

              atlasTrigger.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (state.menuOpen) {
                  closeAtlasMenu();
                  return;
                }
                renderAtlasMenu();
                state.menuOpen = true;
                atlasMenu.removeAttribute('hidden');
                atlasTrigger.setAttribute('aria-expanded', 'true');
                const rect = atlasTrigger.getBoundingClientRect();
                const viewW = win.innerWidth || 1200;
                const viewH = win.innerHeight || 800;
                const left = Math.max(8, Math.min(rect.left, viewW - 270));
                const top = rect.bottom + 340 > viewH && rect.top > 240
                  ? Math.max(8, rect.top - 344)
                  : Math.min(viewH - 220, rect.bottom + 4);
                atlasMenu.style.left = `${Math.round(left)}px`;
                atlasMenu.style.top = `${Math.round(top)}px`;
              });

              const triggerCompanion = () => {
                const payload = parseInputPayload();
                if (state.inlineOpen) updateInlineBrowser();
                this.openCompanion(payload);
              };
              goBtn.addEventListener('click', triggerCompanion);
              input.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                  if (state.inlineOpen) updateInlineBrowser();
                  else triggerCompanion();
                }
              });

              inlineBtn.addEventListener('click', () => {
                state.inlineOpen = !state.inlineOpen;
                inlineHost.style.display = state.inlineOpen ? 'flex' : 'none';
                inlineBtn.classList.toggle('active', state.inlineOpen);
                inlineBtn.setAttribute('aria-pressed', String(state.inlineOpen));
                inlineBtn.textContent = state.inlineOpen
                  ? (en ? 'Hide 3D ▴' : '收起预览 ▴')
                  : (en ? 'Preview ▾' : '内嵌预览 ▾');
                if (state.inlineOpen) updateInlineBrowser();
              });

              noteBtn.addEventListener('click', async () => {
                const p = parseInputPayload();
                if (!p.coordinate && !p.query) {
                  setStatus(en ? 'Enter a coordinate or region first.' : '请先输入 MNI 坐标或脑区名。', 'muted');
                  return;
                }
                try {
                  const res = await this.saveToZoteroNote(p);
                  if (res?.readOnly) {
                    setStatus(en ? 'Library is read-only.' : '当前文献库为只读权限。', 'error');
                  } else if (res?.duplicate) {
                    setStatus(en ? 'Already saved in note.' : '笔记中已有相同记录。', 'ok');
                  } else {
                    setStatus(en ? 'Saved to 3D_brain note ✓' : '已写入文献 3D_brain 笔记 ✓', 'ok');
                  }
                } catch (err) {
                  Zotero.logError(err);
                  setStatus(en ? 'Could not save note.' : '写入笔记失败。', 'error');
                }
              });

              extBtn.addEventListener('click', () => {
                const p = parseInputPayload();
                const meta = this.BrainQuery.getAtlasMeta(p.atlasId);
                Zotero.launchURL(this.BrainQuery.buildAppUrl({
                  edition: meta.edition,
                  atlasId: p.atlasId,
                  coordinate: p.coordinate,
                  query: p.query,
                  lang: this.getLang(),
                  embed: false,
                }));
              });

              state.cleanup = () => {
                clearTimeout(state.statusTimer);
                doc.removeEventListener('pointerdown', onDocPointerDown, true);
                this.paneAtlasSyncCallbacks.delete(syncFromGlobalAtlas);
                atlasMenu.remove();
                if (state.inlineBrowser) {
                  this.activeInlineBrowsers.delete(state.inlineBrowser);
                  try { state.inlineBrowser.destroy?.(); } catch { /* ignore */ }
                  state.inlineBrowser = null;
                }
              };

              row1.appendChild(input);
              row1.appendChild(goBtn);
              row2.appendChild(inlineBtn);
              row2.appendChild(noteBtn);
              row2.appendChild(extBtn);
              atlasRow.appendChild(atlasCaption);
              atlasRow.appendChild(atlasTrigger);

              wrap.appendChild(row1);
              wrap.appendChild(row2);
              wrap.appendChild(atlasRow);
              wrap.appendChild(status);
              wrap.appendChild(inlineHost);
              body.appendChild(wrap);
              renderAtlasTrigger();
              this.paneStates.set(body, state);
            }

            // Update item-scoped context cleanly without destroying the live inlineBrowser!
            const prevItemId = this.resolveParentItemID(state.currentItem);
            const nextItemId = this.resolveParentItemID(item);
            state.currentItem = item;
            if (prevItemId !== nextItemId) {
              const savedForItem = nextItemId ? this.selectionsByItem.get(nextItemId) : null;
              if (savedForItem?.coordinate) {
                state.input.value = this.BrainQuery.formatCoord(savedForItem.coordinate);
              } else if (savedForItem?.query) {
                state.input.value = savedForItem.query;
              } else {
                state.input.value = '';
              }
              state.status.textContent = '';
            }
          } catch (err) {
            Zotero.logError(err);
          }
        },
      });
    } catch (err) {
      Zotero.logError(err);
    }
  },

  addToWindow(win) {
    try {
      if (!win || !win.document) return;
      win.MozXULElement?.insertFTLIfNeeded?.('3d-brain.ftl');
      this.injectWindowStyle(win);
      const doc = win.document;
      const toolsPopup = doc.getElementById('menu_ToolsPopup');
      if (toolsPopup && !doc.getElementById('three-d-brain-tools-menuitem')) {
        const menuitem = doc.createXULElement('menuitem');
        menuitem.id = 'three-d-brain-tools-menuitem';
        menuitem.setAttribute('data-l10n-id', 'three-d-brain-tools-menu');
        menuitem.setAttribute('label', this.getLang() === 'en' ? 'Open 3D_brain 3D Brain Atlas' : '打开 3D_brain 三维脑图谱');
        menuitem.addEventListener('command', () => {
          this.openCompanion({
            atlasId: this.preferredAtlasId,
            focusOnly: this.isCompanionAlive(),
          });
        });
        toolsPopup.appendChild(menuitem);
        this.addedElementIDs.add(menuitem.id);
      }
    } catch (err) {
      Zotero.logError(err);
    }
  },

  removeFromWindow(win) {
    try {
      if (!win || !win.document) return;
      for (const id of this.addedElementIDs) {
        win.document.getElementById(id)?.remove();
      }
      win.document.querySelector('link[href="3d-brain.ftl"]')?.remove();
    } catch (err) {
      Zotero.logError(err);
    }
  },

  registerChromeResources() {
    let alreadyRegistered = false;
    try {
      const registry = Components.classes['@mozilla.org/chrome/chrome-registry;1']
        .getService(Components.interfaces.nsIChromeRegistry);
      registry.convertChromeURL(Services.io.newURI('chrome://3d-brain/content/companion.xhtml'));
      alreadyRegistered = true;
    } catch {
      alreadyRegistered = false;
    }
    if (alreadyRegistered) return;

    try {
      const aomStartup = Components.classes['@mozilla.org/addons/addon-manager-startup;1']
        .getService(Components.interfaces.amIAddonManagerStartup);
      const manifestURI = Services.io.newURI(this.rootURI + 'manifest.json');
      this.chromeHandle = aomStartup.registerChrome(manifestURI, [
        ['content', '3d-brain', 'content/'],
        ['locale', '3d-brain', 'en-US', 'locale/en-US/'],
        ['locale', '3d-brain', 'zh-CN', 'locale/zh-CN/'],
      ]);
    } catch (err) {
      Zotero.logError(err);
    }
  },

  startup({ id, rootURI }) {
    this.id = id || this.id;
    this.rootURI = rootURI;
    this.registerChromeResources();
    const scope = {};
    Services.scriptloader.loadSubScript(rootURI + 'lib/brain-query.js', scope);
    this.BrainQuery = scope.ThreeDBrainQuery || globalThis.ThreeDBrainQuery;
    this.loadPreferredAtlas();
    for (const win of Zotero.getMainWindows?.() || []) {
      this.addToWindow(win);
    }
    this.registerReaderPopup();
    this.registerItemPaneSection();
  },

  shutdown() {
    try {
      this.chromeHandle?.destruct?.();
      this.chromeHandle = null;
    } catch { /* ignore */ }
    try {
      if (this.isCompanionAlive()) {
        this.companionWindow.close();
      }
      this.companionWindow = null;
    } catch { /* ignore */ }
    for (const browser of this.activeInlineBrowsers) {
      try { browser?.destroy?.(); } catch { /* ignore */ }
    }
    this.activeInlineBrowsers.clear();
    this.paneAtlasSyncCallbacks.clear();
    try {
      if (this.sectionID && Zotero.ItemPaneManager?.unregisterSection) {
        Zotero.ItemPaneManager.unregisterSection(this.sectionID);
        this.sectionID = null;
      }
    } catch { /* ignore */ }
    try {
      if (this.readerPopupHandler && Zotero.Reader?.unregisterEventListener) {
        Zotero.Reader.unregisterEventListener('renderTextSelectionPopup', this.readerPopupHandler);
        this.readerPopupHandler = null;
      }
      if (this.readerAnnotationHandler && Zotero.Reader?.unregisterEventListener) {
        Zotero.Reader.unregisterEventListener('renderAnnotationPopup', this.readerAnnotationHandler);
        this.readerAnnotationHandler = null;
      }
      if (this.readerContextMenuHandler && Zotero.Reader?.unregisterEventListener) {
        Zotero.Reader.unregisterEventListener('renderContextMenu', this.readerContextMenuHandler);
        this.readerContextMenuHandler = null;
      }
    } catch { /* ignore */ }
    for (const win of Zotero.getMainWindows?.() || []) {
      this.removeFromWindow(win);
    }
    this.addedElementIDs.clear();
    this.selectionsByItem.clear();
  },
};

function install() {}

function startup(params) {
  ThreeDBrainPlugin.startup(params);
}

function onMainWindowLoad({ window }) {
  ThreeDBrainPlugin.addToWindow(window);
}

function onMainWindowUnload({ window }) {
  ThreeDBrainPlugin.removeFromWindow(window);
}

function shutdown() {
  ThreeDBrainPlugin.shutdown();
}

function uninstall() {}
