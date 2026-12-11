/* 3D_brain for Zotero 7–11 — Official Bootstrapped Extension (Zero .jsm imports) */

var ThreeDBrainPlugin = {
  id: '3d-brain@3d-brain.pages.dev',
  rootURI: '',
  chromeHandle: null,
  BrainQuery: null,
  sectionID: null,
  readerPopupHandler: null,
  companionWindow: null,
  preferredAtlasId: 'anatomical-mni152',
  lastSelection: null,
  addedElementIDs: new Set(),

  getLang() {
    try {
      const locale = String(Zotero.locale || Services.locale?.appLocaleAsBCP47 || 'en').toLowerCase();
      return locale.startsWith('zh') ? 'zh' : 'en';
    } catch {
      return 'en';
    }
  },

  loadPreferredAtlas() {
    try {
      const saved = Zotero.Prefs.get('extensions.3d-brain.atlas', true);
      if (saved && this.BrainQuery?.ATLAS_OPTIONS?.some(a => a.id === saved)) {
        this.preferredAtlasId = saved;
      }
    } catch { /* ignore */ }
  },

  savePreferredAtlas(atlasId) {
    if (!atlasId) return;
    this.preferredAtlasId = atlasId;
    try { Zotero.Prefs.set('extensions.3d-brain.atlas', atlasId, true); }
    catch { /* ignore */ }
  },

  resolveParentItemID(rawItemOrId) {
    try {
      let item = rawItemOrId;
      if (typeof item === 'number') item = Zotero.Items.get(item);
      if (!item) {
        const win = Zotero.getMainWindow?.();
        const selected = win?.ZoteroPane?.getSelectedItems?.();
        if (selected && selected.length) item = selected[0];
      }
      if (!item) return null;
      if (item.isAttachment?.() && item.parentID) return item.parentID;
      if (item.isNote?.() && item.parentID) return item.parentID;
      return item.id || null;
    } catch {
      return null;
    }
  },

  async saveToZoteroNote({ parentItemID, atlasId, coordinate, query, memo = '', pageLabel = '' }) {
    const resolvedParentId = this.resolveParentItemID(parentItemID);
    const parentItem = resolvedParentId ? Zotero.Items.get(resolvedParentId) : null;
    const lang = this.getLang();
    const en = lang === 'en';
    const entryHtml = this.BrainQuery.buildZoteroNoteEntryHtml({
      coordinate,
      query,
      atlasId: atlasId || this.preferredAtlasId,
      memo,
      pageLabel,
      lang,
    });
    const marker = 'data-3d-brain-notes="true"';
    const heading = en ? '3D_brain Coordinates & Regions' : '3D_brain 坐标与脑区笔记';

    if (parentItem && parentItem.isRegularItem?.()) {
      const noteIDs = parentItem.getNotes?.() || [];
      for (const noteID of noteIDs) {
        const existing = Zotero.Items.get(noteID);
        const content = existing?.getNote?.() || '';
        if (content.includes(marker)) {
          const updated = content.includes('</ul>')
            ? content.replace('</ul>', `${entryHtml}</ul>`)
            : `${content}<ul>${entryHtml}</ul>`;
          existing.setNote(updated);
          await existing.saveTx();
          return true;
        }
      }
      const note = new Zotero.Item('note');
      note.libraryID = parentItem.libraryID;
      note.parentID = parentItem.id;
      note.setNote(`<div ${marker}><h2>${heading}</h2><ul>${entryHtml}</ul></div>`);
      await note.saveTx();
      return true;
    }

    // Fallback: create standalone note in current library if no regular parent item is selected
    const libraryID = Zotero.Libraries.userLibraryID;
    const note = new Zotero.Item('note');
    note.libraryID = libraryID;
    note.setNote(`<div ${marker}><h2>${heading}</h2><ul>${entryHtml}</ul></div>`);
    await note.saveTx();
    return true;
  },

  openCompanion(payload = {}) {
    const merged = {
      atlasId: payload.atlasId || this.preferredAtlasId,
      coordinate: payload.coordinate || null,
      coordinates: payload.coordinates || (payload.coordinate ? [payload.coordinate] : []),
      query: payload.query || '',
      parentItemID: this.resolveParentItemID(payload.parentItemID),
      pageLabel: payload.pageLabel || '',
    };
    this.lastSelection = merged;

    if (this.companionWindow && !this.companionWindow.closed) {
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
      const fallbackUrl = this.BrainQuery.buildAppUrl({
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
      payload: merged,
      getLang: () => this.getLang(),
      onAtlasChanged: id => this.savePreferredAtlas(id),
      onSaveNote: opts => this.saveToZoteroNote(opts),
    };

    const windowFeatures = 'chrome,dialog=no,resizable=yes,minimizable=yes,titlebar=yes,close=yes,centerscreen=yes,width=1040,height=740';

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
        const fallbackUrl = this.BrainQuery.buildAppUrl({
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

  registerReaderPopup() {
    if (!Zotero.Reader?.registerEventListener) return;

    this.readerPopupHandler = event => {
      try {
        const { reader, doc, params, append } = event || {};
        const selectedText = String(params?.annotation?.text || params?.text || reader?._iframeWindow?.getSelection?.()?.toString?.() || '').trim();
        if (!selectedText || !doc || typeof append !== 'function') return;

        const parsed = this.BrainQuery.extractBrainQueryFromSelection(selectedText);
        if (!parsed) return;

        const en = this.getLang() === 'en';
        const row = doc.createElement('div');
        row.className = 'three-d-brain-selection-row';
        row.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(128,128,128,0.22);';

        const mainBtn = doc.createElement('button');
        mainBtn.type = 'button';
        mainBtn.style.cssText = 'flex:1;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:4px 9px;border-radius:6px;border:1px solid rgba(43,108,176,0.35);background:rgba(43,108,176,0.1);color:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;';

        let labelText;
        if (parsed.kind === 'coordinate') {
          const ptStr = this.BrainQuery.formatCoord(parsed.coordinate);
          labelText = parsed.coordinates.length > 1
            ? (en ? `3D_brain: ${parsed.coordinates.length} MNI coords` : `3D_brain 定位 (${parsed.coordinates.length} 个坐标)`)
            : (en ? `3D_brain (${ptStr})` : `3D_brain 定位 (${ptStr})`);
        } else {
          const shortQ = parsed.query.length > 22 ? `${parsed.query.slice(0, 22)}…` : parsed.query;
          labelText = en ? `3D_brain: "${shortQ}"` : `3D_brain 查「${shortQ}」`;
        }
        mainBtn.textContent = labelText;

        const buildPayload = () => {
          const itemID = reader?.itemID;
          const pageLabel = params?.annotation?.pageLabel || '';
          return {
            atlasId: this.preferredAtlasId,
            coordinate: parsed.coordinate,
            coordinates: parsed.coordinates,
            query: parsed.query || '',
            parentItemID: itemID,
            pageLabel,
          };
        };

        mainBtn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          this.openCompanion(buildPayload());
        });

        const extBtn = doc.createElement('button');
        extBtn.type = 'button';
        extBtn.title = en ? 'Open in external browser / PWA' : '在外部浏览器 / 桌面版中打开';
        extBtn.textContent = '↗';
        extBtn.style.cssText = 'padding:4px 7px;border-radius:6px;border:1px solid rgba(128,128,128,0.28);background:transparent;color:inherit;font-size:12px;cursor:pointer;';
        extBtn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          const p = buildPayload();
          const url = this.BrainQuery.buildAppUrl({
            atlasId: p.atlasId,
            coordinate: p.coordinate,
            query: p.query,
            lang: this.getLang(),
            embed: false,
          });
          Zotero.launchURL(url);
        });

        row.appendChild(mainBtn);
        row.appendChild(extBtn);
        append(row);
      } catch (err) {
        Zotero.logError(err);
      }
    };

    Zotero.Reader.registerEventListener('renderTextSelectionPopup', this.readerPopupHandler, this.id);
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
        onRender: ({ body, item }) => {
          try {
            const doc = body.ownerDocument;
            const en = this.getLang() === 'en';
            const html = tag => doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
            body.replaceChildren();

            const wrap = html('div');
            wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:4px 0;font-size:12px;';

            const row1 = html('div');
            row1.style.cssText = 'display:flex;gap:5px;align-items:center;';

            const input = html('input');
            input.type = 'text';
            input.placeholder = en ? 'MNI (-42, 18, 24) or region' : '输入 MNI (-42, 18, 24) 或脑区名';
            input.style.cssText = 'flex:1;min-width:0;height:26px;padding:0 7px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-size:12px;';
            if (this.lastSelection?.coordinate) {
              input.value = this.BrainQuery.formatCoord(this.lastSelection.coordinate);
            } else if (this.lastSelection?.query) {
              input.value = this.lastSelection.query;
            }

            const goBtn = html('button');
            goBtn.type = 'button';
            goBtn.textContent = en ? '3D View' : '3D 查看';
            goBtn.style.cssText = 'height:26px;padding:0 9px;border-radius:6px;border:1px solid rgba(43,108,176,0.5);background:rgba(43,108,176,0.14);color:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;';

            const parseInputPayload = () => {
              const raw = input.value.trim();
              const parsed = raw ? this.BrainQuery.extractBrainQueryFromSelection(raw) : null;
              return {
                atlasId: atlasSel.value || this.preferredAtlasId,
                coordinate: parsed?.kind === 'coordinate' ? parsed.coordinate : null,
                coordinates: parsed?.kind === 'coordinate' ? parsed.coordinates : [],
                query: parsed?.kind === 'region' ? parsed.query : (parsed ? '' : raw),
                parentItemID: item?.id,
              };
            };

            const atlasSel = html('select');
            atlasSel.style.cssText = 'width:100%;height:26px;padding:0 6px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:inherit;font-size:12px;';
            for (const opt of this.BrainQuery.ATLAS_OPTIONS) {
              const o = html('option');
              o.value = opt.id;
              o.textContent = en ? opt.en : opt.zh;
              atlasSel.appendChild(o);
            }
            atlasSel.value = this.preferredAtlasId;
            atlasSel.addEventListener('change', () => this.savePreferredAtlas(atlasSel.value));

            const triggerCompanion = () => this.openCompanion(parseInputPayload());
            goBtn.addEventListener('click', triggerCompanion);
            input.addEventListener('keydown', e => { if (e.key === 'Enter') triggerCompanion(); });

            row1.appendChild(input);
            row1.appendChild(goBtn);

            const actions = html('div');
            actions.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';

            const inlineBtn = html('button');
            inlineBtn.type = 'button';
            inlineBtn.textContent = en ? 'Inline 3D' : '侧栏内嵌 3D';
            inlineBtn.style.cssText = 'flex:1;height:26px;padding:0 8px;border-radius:6px;border:1px solid rgba(128,128,128,0.3);background:transparent;color:inherit;font-size:11.5px;cursor:pointer;';

            const noteBtn = html('button');
            noteBtn.type = 'button';
            noteBtn.textContent = en ? 'Save to Note' : '记入文献笔记';
            noteBtn.style.cssText = 'flex:1;height:26px;padding:0 8px;border-radius:6px;border:1px solid rgba(36,158,118,0.4);background:rgba(36,158,118,0.1);color:inherit;font-size:11.5px;font-weight:600;cursor:pointer;';

            const extBtn = html('button');
            extBtn.type = 'button';
            extBtn.textContent = en ? 'Browser ↗' : '浏览器 ↗';
            extBtn.style.cssText = 'height:26px;padding:0 8px;border-radius:6px;border:1px solid rgba(128,128,128,0.3);background:transparent;color:inherit;font-size:11.5px;cursor:pointer;';

            const status = html('div');
            status.style.cssText = 'font-size:11px;opacity:0.78;';
            status.textContent = en
              ? 'Tip: Highlight any MNI coordinate or region in a PDF to jump directly.'
              : '提示：在 PDF 中直接划选 MNI 坐标或脑区名即可一键在 3D_brain 定位。';

            const inlineHost = html('div');
            inlineHost.style.cssText = 'display:none;width:100%;height:420px;border-radius:8px;overflow:hidden;border:1px solid rgba(128,128,128,0.25);';
            let inlineBrowser = null;

            inlineBtn.addEventListener('click', () => {
              const p = parseInputPayload();
              const url = this.BrainQuery.buildAppUrl({
                atlasId: p.atlasId,
                coordinate: p.coordinate,
                query: p.query,
                lang: this.getLang(),
                embed: true,
              });
              inlineHost.style.display = 'flex';
              if (!inlineBrowser) {
                inlineBrowser = doc.createXULElement('browser');
                inlineBrowser.setAttribute('type', 'content');
                inlineBrowser.setAttribute('remote', 'true');
                inlineBrowser.setAttribute('maychangeremoteness', 'true');
                inlineBrowser.setAttribute('disableglobalhistory', 'true');
                inlineBrowser.setAttribute('flex', '1');
                inlineBrowser.style.cssText = 'width:100%;height:100%;border:0;';
                inlineBrowser.setAttribute('src', url);
                inlineHost.appendChild(inlineBrowser);
              } else {
                try {
                  inlineBrowser.loadURI(Services.io.newURI(url), {
                    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
                  });
                } catch {
                  inlineBrowser.setAttribute('src', url);
                }
              }
            });

            noteBtn.addEventListener('click', async () => {
              const p = parseInputPayload();
              if (!p.coordinate && !p.query) {
                status.textContent = en ? 'Enter a coordinate or region name first.' : '请先输入一个 MNI 坐标或脑区名。';
                return;
              }
              try {
                await this.saveToZoteroNote(p);
                status.textContent = en ? 'Saved to this paper\'s 3D_brain note ✓' : '已写入当前文献的 3D_brain 笔记 ✓';
              } catch (err) {
                Zotero.logError(err);
                status.textContent = en ? 'Could not save note.' : '写入笔记失败。';
              }
            });

            extBtn.addEventListener('click', () => {
              const p = parseInputPayload();
              Zotero.launchURL(this.BrainQuery.buildAppUrl({
                atlasId: p.atlasId,
                coordinate: p.coordinate,
                query: p.query,
                lang: this.getLang(),
                embed: false,
              }));
            });

            actions.appendChild(inlineBtn);
            actions.appendChild(noteBtn);
            actions.appendChild(extBtn);

            wrap.appendChild(row1);
            wrap.appendChild(atlasSel);
            wrap.appendChild(actions);
            wrap.appendChild(status);
            wrap.appendChild(inlineHost);
            body.appendChild(wrap);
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
      const doc = win.document;
      const toolsPopup = doc.getElementById('menu_ToolsPopup');
      if (toolsPopup && !doc.getElementById('three-d-brain-tools-menuitem')) {
        const menuitem = doc.createXULElement('menuitem');
        menuitem.id = 'three-d-brain-tools-menuitem';
        menuitem.setAttribute('data-l10n-id', 'three-d-brain-tools-menu');
        menuitem.setAttribute('label', this.getLang() === 'en' ? 'Open 3D_brain 3D Brain Atlas' : '打开 3D_brain 三维脑图谱');
        menuitem.addEventListener('command', () => this.openCompanion({ atlasId: this.preferredAtlasId }));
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
      if (this.companionWindow && !this.companionWindow.closed) {
        this.companionWindow.close();
      }
      this.companionWindow = null;
    } catch { /* ignore */ }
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
    } catch { /* ignore */ }
    for (const win of Zotero.getMainWindows?.() || []) {
      this.removeFromWindow(win);
    }
    this.addedElementIDs.clear();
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
