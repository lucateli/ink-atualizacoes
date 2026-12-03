// ==UserScript==
// @name         Ink Leitor
// @namespace    ink-leitor
// @version      4.20.46
// @description  Ink Leitor: Painel 2.0 responsivo, leitura automática, OCR/TTS, preparo inteligente, histórico, metas e backup
// @match        https://www.ink.app.br/*
// @match        https://ink.app.br/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js
// @downloadURL  https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js
// ==/UserScript==

/* ====================================================================
 *  REGRAS OBRIGATÓRIAS PARA QUALQUER IA QUE EDITAR ESTE ARQUIVO
 *  1. O arquivo entregue deve SEMPRE se chamar exatamente: content.js
 *     (nunca content_v2.js, ink.js, novo.js etc.).
 *  2. Entregar o arquivo COMPLETO, nunca só trechos ou "diffs".
 *  3. Aumentar a versão em AMBOS os lugares: "@version" (cabeçalho)
 *     e "const VERSION = '…'" (logo abaixo). O atualizador lê a segunda.
 *  4. Manter o formato exato: const VERSION = 'X.Y.Z';
 *  5. NÃO apagar nem mover a ÚLTIMA linha do arquivo: o comentário de uma linha só com
 *     a palavra INK_EOF entre barra-asterisco e asterisco-barra, como já está no final.
 *     (o painel recusa atualizar se o arquivo do GitHub vier cortado, sem esse marcador).
 * ==================================================================== */
(() => {
    'use strict';
    if (window.__ink) return;
    window.__ink = true;
    const VERSION = '4.20.46';

    /* Atualização persistente para PC e APK Android.
       O botão Atualizar guarda o script novo no localStorage e recarrega a página;
       na abertura, esta rotina executa a cópia mais nova antes do script embutido.
       Quando o script embutido já estiver na mesma versão ou em versão mais nova, descarta a cópia guardada. */
    if ((window.__INK_PC__ || window.InkNative) && !window.__inkHot) {
        try {
            const j = JSON.parse(localStorage.getItem('ink_pc_hot') || 'null');
            if (j && typeof j.text === 'string' && j.ver) {
                const a = String(j.ver).split('.').map(Number), b = VERSION.split('.').map(Number);
                let newer = false;
                for (let i = 0; i < 4; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) { newer = d > 0; break; } }
                if (!newer) localStorage.removeItem('ink_pc_hot');
                else if (j.text.trimEnd().endsWith('/*' + 'INK_EOF' + '*/')) {
                    window.__inkHot = true;
                    window.__ink = false;
                    try { new Function(j.text)(); return; }
                    catch (e) { console.warn('[Ink] não consegui rodar a versão nova guardada', e); window.__ink = true; }
                }
            }
        } catch (e) { }
    }

    /* ---- 4.8.3: erro do script não pode chegar no tratador de erros do site ---- */
    const ERRS = [];
    const logErr = (onde, e) => {
        try {
            ERRS.push({ onde, msg: String((e && (e.stack || e.message)) || e).slice(0, 300), t: Date.now() });
            if (ERRS.length > 20) ERRS.shift();
            console.warn('[Ink] erro em ' + onde, e);
        } catch (x) { }
    };
    window.__inkErrs = ERRS;
    const guard = (onde, f) => function () {
        try {
            const r = f.apply(this, arguments);
            if (r && typeof r.catch === 'function') r.catch(e => logErr(onde, e));
            return r;
        } catch (e) { logErr(onde, e); }
    };
    const _st = window.setTimeout.bind(window), _si = window.setInterval.bind(window);
    const setTimeout = (f, ms, ...a) => typeof f === 'function' ? _st(guard('timeout', f), ms, ...a) : _st(f, ms);
    const setInterval = (f, ms, ...a) => typeof f === 'function' ? _si(guard('interval', f), ms, ...a) : _si(f, ms);
    const MutationObserver = class extends window.MutationObserver { constructor(cb) { super(guard('observer', cb)); } };

    /* modo seguro: dura 30 min e desliga o que mexe no DOM do site (PopupFix, Pular telas, Ordenar capítulos, Arrumar bolhas) */
    const SAFE = (() => { try { return Date.now() - (+sessionStorage.getItem('ink_safe') || 0) < 30 * 60000; } catch (e) { return false; } })();
    if (SAFE) console.info('[Ink] modo seguro ativo');

    /* se o SITE mostrar a tela de erro: 1ª vez recarrega; 2ª vez recarrega em modo seguro; depois desiste (sem loop) */
    (() => {
        const RX = /O Ink n[aã]o abriu neste aparelho/i;
        const t0 = Date.now();
        const tick = () => {
            if (!document.body) return;
            const t = document.body.textContent || '';
            const bad = t.length < 4000 && RX.test(t);
            if (!bad) {
                if (Date.now() - t0 > 20000) { try { sessionStorage.removeItem('ink_retry'); } catch (e) { } }
                if (Date.now() - t0 > 60000) clearInterval(iv);
                return;
            }
            let n = 0; try { n = +sessionStorage.getItem('ink_retry') || 0; } catch (e) { }
            if (n >= 2) { try { setStatus('⚠ O site não abriu (tentei 2x). Veja o console: [Ink]'); } catch (e) { } return; }
            try {
                sessionStorage.setItem('ink_retry', String(n + 1));
                if (n >= 1) sessionStorage.setItem('ink_safe', String(Date.now()));
            } catch (e) { }
            location.reload();
        };
        const iv = setInterval(tick, 1500);
    })();

    const IS_MOBILE = (() => {
        try { return matchMedia('(pointer:coarse)').matches || innerWidth < 700; }
        catch (e) { return innerWidth < 700; }
    })();

    /* ================================================================== *
     *  1. UTILS
     * ================================================================== */
    const $ = id => document.getElementById(id);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // 4.20.42: junta rajadas de mutações do DOM (o site é React e muda o tempo todo) numa execução só
    const coalesce = (fn, ms) => { let t = 0; return () => { if (t) return; t = setTimeout(() => { t = 0; try { fn(); } catch (e) { logErr('observer', e); } }, ms); }; };
    const rnd = (a, b) => a + Math.random() * (b - a);
    const txt = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
    // 4.13.3: só mexe no DOM quando o texto realmente mudou (evita redesenhar e o painel pular)
    const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
    // 4.20.32: elemento do SITE no ponto (ignora o painel e os demais elementos do próprio Ink).
    // Sem isso, com o painel por cima do centro da tela, a leitura automática achava o painel como
    // "página" e rolava o painel para baixo sozinho em vez de rolar o quadrinho.
    const INK_OWN = '#ink-panel,#ink-eye-el,#ink-news,#ink-order,#ink-dbg,.ink-prev';
    const siteAt = (x, y) => {
        let list = [];
        try { list = document.elementsFromPoint(x, y); } catch (e) { return document.elementFromPoint(x, y); }
        for (const e of list) { if (!e.closest || !e.closest(INK_OWN)) return e; }
        return null;
    };

    /* ================================================================== *
     *  2. CONFIG
     * ================================================================== */
    const CFG_KEY = 'ink_cfg_v4';
    const DEFAULTS = {
        speed: 1.5, auto: true, voice: false, vrate: 1, vname: '',
        dict: '', favs: [], prep: null, prepDone: {}, tintaStop: false,               // 4.10.0: pronúncia e favoritos
        manga: false, method: '', methodM: '',
        girl: false, skin: 'gato',
        eye: false, eyeLvl: 0.25,
        perf: null, anx: 0, metaGoal: 10,
        pos: null, min: false, tab: 'read',
        musicUrl: '', musicKey: '', musicVol: 0.6,
        ytUrl: '', ytShow: true, duck: true, updSkip: '',
        // novidades 4.5.0
        last: null,                       // onde parou: { path, label, t }
        perWork: true, works: {},         // velocidade/direção lembradas por obra
        sleepMin: 0, sleepCaps: 0,        // timer de sono (minutos / capítulos)
        eyeAuto: false, eyeFrom: 20, eyeTo: 7,
        media: true,                      // controles na tela de bloqueio
        skipJunk: true,                   // pular balões sem sentido no audiolivro
        ocrLang: 'por',
        stats: { days: {} },
        full: false,
        seenVer: '',                      // última versão cujas novidades você já viu
        skipIntro: true,                  // fecha sozinho avisos/novidades que o site abre ao entrar
        // 4.16.0: preparo avançado, histórico, marcadores, fila e metas
        prepSimMode: false, prepMetrics: {}, prepReports: {}, prepSimReports: {}, prepUndo: {}, prepQueue: [], prepQueueAuto: false, prepQueueSim: false,
        prepNotify: true, prepNotifications: false, prepAutoPace: true, prepScanAlt: false,
        readHistory: {}, bookmarks: [], readLater: [], dailyGoal: 10,
    };
    // A cópia profunda evita que alterações em cfg modifiquem os objetos de DEFAULTS.
    const cfg = JSON.parse(JSON.stringify(DEFAULTS));
    const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const toBool = (value, fallback = false) => {
        if (typeof value === 'boolean') return value;
        if (typeof value === 'number') return value !== 0;
        if (typeof value === 'string') return /^(?:true|1|yes|sim|on)$/i.test(value.trim());
        return fallback;
    };
    function normalizeConfig() {
        const boolKeys = [
            'auto','voice','tintaStop','manga','girl','eye','min','perWork','eyeAuto','media',
            'skipJunk','full','skipIntro','prepSimMode','prepQueueAuto','prepQueueSim',
            'prepNotify','prepNotifications','prepAutoPace','prepScanAlt','ytShow','duck'
        ];
        boolKeys.forEach(key => { cfg[key] = toBool(cfg[key], DEFAULTS[key]); });
        cfg.perf = cfg.perf == null ? null : toBool(cfg.perf, IS_MOBILE);

        const setNumber = (key, min, max, integer = false) => {
            const n = Number(cfg[key]);
            const fallback = Number(DEFAULTS[key]);
            const value = Number.isFinite(n) ? n : (Number.isFinite(fallback) ? fallback : min);
            const bounded = Math.max(min, Math.min(max, value));
            cfg[key] = integer ? Math.round(bounded) : bounded;
        };
        setNumber('speed', 0.5, 6);
        cfg.speed = 1; // 4.20.38: velocidade de leitura fixa, sem seletor manual
        setNumber('vrate', 0.7, 2);
        setNumber('musicVol', 0, 1);
        setNumber('eyeLvl', 0.05, 0.6);
        setNumber('eyeFrom', 0, 23, true);
        setNumber('eyeTo', 0, 23, true);
        setNumber('anx', 0, 2, true);
        setNumber('metaGoal', 1, 300, true);
        setNumber('dailyGoal', 1, 300, true);
        setNumber('sleepMin', 0, 1440, true);
        setNumber('sleepCaps', 0, 1000, true);

        const stringKeys = [
            'dict','vname','method','methodM','skin','tab','musicUrl','musicKey','ytUrl','seenVer','updSkip'
        ];
        stringKeys.forEach(key => {
            if (typeof cfg[key] !== 'string') cfg[key] = typeof DEFAULTS[key] === 'string' ? DEFAULTS[key] : '';
        });
        if (!['gato','lobo','neon','white','amoled','cyber','doomsday','sakura'].includes(cfg.skin)) cfg.skin = DEFAULTS.skin;
        if (!['por','por+eng','eng','jpn'].includes(cfg.ocrLang)) cfg.ocrLang = DEFAULTS.ocrLang;

        const objectKeys = [
            'works','prepDone','prepMetrics','prepReports','prepSimReports','prepUndo','readHistory'
        ];
        objectKeys.forEach(key => { if (!isRecord(cfg[key])) cfg[key] = {}; });
        if (!isRecord(cfg.stats) || !isRecord(cfg.stats.days)) cfg.stats = { days: {} };

        const arrayKeys = ['favs','prepQueue','bookmarks','readLater'];
        arrayKeys.forEach(key => { if (!Array.isArray(cfg[key])) cfg[key] = []; });
        const normalizeSavedItems = items => items
            .filter(item => isRecord(item) && typeof item.path === 'string' && item.path.startsWith('/') && !item.path.startsWith('//'))
            .map(item => ({
                ...item,
                label: typeof item.label === 'string' ? item.label.slice(0, 140) : item.path,
                note: typeof item.note === 'string' ? item.note.slice(0, 100) : ''
            }));
        cfg.favs = normalizeSavedItems(cfg.favs).slice(0, 50);
        cfg.bookmarks = normalizeSavedItems(cfg.bookmarks).slice(0, 200);
        cfg.readLater = normalizeSavedItems(cfg.readLater).slice(0, 200);
        cfg.prepQueue = cfg.prepQueue
            .filter(item => isRecord(item) && typeof item.path === 'string' && item.path.startsWith('/ler/'))
            .map(item => ({
                ...item,
                title: typeof item.title === 'string' ? item.title.slice(0, 100) : item.path,
                status: ['pending','review','ok'].includes(item.status) ? item.status : 'pending'
            }));
        for (const [key, items] of Object.entries(cfg.readHistory)) {
            if (!Array.isArray(items)) { delete cfg.readHistory[key]; continue; }
            cfg.readHistory[key] = normalizeSavedItems(items).slice(0, 40);
        }

        if (cfg.prep != null) {
            if (!isRecord(cfg.prep) || typeof cfg.prep.path !== 'string' || !cfg.prep.path.startsWith('/ler/')) {
                cfg.prep = null;
            } else {
                const total = Number(cfg.prep.total), next = Number(cfg.prep.next);
                if (!Number.isFinite(total) || total < 1 || !Number.isFinite(next)) cfg.prep = null;
                else {
                    cfg.prep.total = Math.max(1, Math.floor(total));
                    cfg.prep.next = Math.max(1, Math.min(cfg.prep.total + 1, Math.floor(next)));
                    cfg.prep.manga = toBool(cfg.prep.manga, false);
                    ['saved','empty','failed'].forEach(key => {
                        cfg.prep[key] = Array.isArray(cfg.prep[key])
                            ? cfg.prep[key].map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= cfg.prep.total)
                            : [];
                    });
                    ['undoPages','pageTimes','pageErrors'].forEach(key => {
                        if (!isRecord(cfg.prep[key])) cfg.prep[key] = {};
                    });
                }
            }
        }

        if (cfg.last != null && (!isRecord(cfg.last) || typeof cfg.last.path !== 'string' || !cfg.last.path.startsWith('/') || cfg.last.path.startsWith('//'))) cfg.last = null;
        if (cfg.pos != null) {
            const x = Number(cfg.pos.x), y = Number(cfg.pos.y);
            cfg.pos = isRecord(cfg.pos) && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
        }
    }
    function mergeConfig(source, reset = false) {
        if (reset) Object.assign(cfg, JSON.parse(JSON.stringify(DEFAULTS)));
        if (isRecord(source)) {
            // Só aceita propriedades conhecidas. Evita dados extras e a chave especial __proto__.
            for (const key of Object.keys(DEFAULTS)) {
                if (Object.prototype.hasOwnProperty.call(source, key)) cfg[key] = source[key];
            }
        }
        normalizeConfig();
    }
    const CFG_STAMP_KEY = CFG_KEY + '_saved_at';
    const CFG_DB_NAME = 'InkLeitorPersistencia';
    const CFG_DB_STORE = 'estado';
    let _cfgDbPromise = null;
    let _cfgLocalStamp = 0;
    let _cfgStorageMode = 'localStorage';
    let _cfgStorageError = '';
    let _saveT = 0;

    try {
        const raw = localStorage.getItem(CFG_KEY) || '{}';
        const stored = JSON.parse(raw);
        _cfgLocalStamp = Math.max(Number(stored && stored.__inkSavedAt) || 0, Number(localStorage.getItem(CFG_STAMP_KEY)) || 0);
        if (stored && stored.__inkCompact) {
            _cfgStorageMode = 'localStorage compacto';
            _cfgStorageError = 'dados históricos/snapshots antigos foram reduzidos para preservar checkpoints';
        }
        mergeConfig(stored);
    } catch (e) {
        _cfgStorageMode = 'armazenamento local indisponível';
        _cfgStorageError = String(e && (e.message || e) || e).slice(0, 180);
        normalizeConfig();
    }

    function openCfgDatabase() {
        if (!window.indexedDB) return Promise.reject(new Error('IndexedDB indisponível neste navegador'));
        if (_cfgDbPromise) return _cfgDbPromise;
        _cfgDbPromise = new Promise((resolve, reject) => {
            let settled = false;
            const finish = (fn, value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                fn(value);
            };
            const timer = setTimeout(() => finish(reject, new Error('tempo esgotado ao abrir o banco de segurança')), 1200);
            let request;
            try { request = window.indexedDB.open(CFG_DB_NAME, 1); }
            catch (e) { finish(reject, e); return; }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(CFG_DB_STORE)) db.createObjectStore(CFG_DB_STORE);
            };
            request.onsuccess = () => {
                const db = request.result;
                if (settled) { try { db.close(); } catch (e) { } return; }
                db.onversionchange = () => { try { db.close(); } catch (e) { } _cfgDbPromise = null; };
                finish(resolve, db);
            };
            request.onerror = () => finish(reject, request.error || new Error('falha ao abrir IndexedDB'));
            request.onblocked = () => finish(reject, new Error('abertura do banco bloqueada por outra aba'));
        }).catch(e => { _cfgDbPromise = null; throw e; });
        return _cfgDbPromise;
    }

    async function writeCfgToIndexedDB(raw, stamp) {
        const db = await openCfgDatabase();
        return new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(CFG_DB_STORE, 'readwrite');
                tx.objectStore(CFG_DB_STORE).put({ raw, stamp }, 'config');
            } catch (e) { reject(e); return; }
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error('falha ao gravar checkpoint no IndexedDB'));
            tx.onabort = () => reject(tx.error || new Error('gravação do IndexedDB cancelada'));
        });
    }

    async function readCfgFromIndexedDB() {
        const db = await openCfgDatabase();
        return new Promise((resolve, reject) => {
            let tx, request;
            try {
                tx = db.transaction(CFG_DB_STORE, 'readonly');
                request = tx.objectStore(CFG_DB_STORE).get('config');
            } catch (e) { reject(e); return; }
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error || new Error('falha ao ler a cópia de segurança'));
        });
    }

    function compactCfgSnapshot(stamp) {
        const compact = JSON.parse(JSON.stringify(cfg));
        const tailObject = (obj, max) => {
            const keys = Object.keys(obj || {});
            return Object.fromEntries(keys.slice(-max).map(k => [k, obj[k]]));
        };
        compact.prepReports = tailObject(compact.prepReports, 8);
        compact.prepSimReports = tailObject(compact.prepSimReports, 5);
        compact.prepMetrics = tailObject(compact.prepMetrics, 35);
        compact.prepUndo = tailObject(compact.prepUndo, 8);
        compact.readHistory = tailObject(compact.readHistory, 12);
        for (const key of Object.keys(compact.readHistory)) {
            compact.readHistory[key] = Array.isArray(compact.readHistory[key]) ? compact.readHistory[key].slice(-8) : [];
        }
        compact.works = tailObject(compact.works, 50);
        compact.stats = compact.stats && compact.stats.days
            ? { ...compact.stats, days: tailObject(compact.stats.days, 60) }
            : { days: {} };
        if (compact.prep && compact.prep.undoPages && typeof compact.prep.undoPages === 'object') {
            const pages = Object.entries(compact.prep.undoPages).sort((a, b) => Number(a[0]) - Number(b[0]));
            compact.prep.undoPages = Object.fromEntries(pages.slice(-12));
            compact.prep.undoTruncated = pages.length > 12;
        }
        return JSON.stringify({ ...compact, __inkSavedAt: stamp, __inkCompact: true });
    }

    async function restoreCfgFromIndexedDB() {
        let localStamp = _cfgLocalStamp;
        try { localStamp = Math.max(localStamp, Number(localStorage.getItem(CFG_STAMP_KEY)) || 0); } catch (e) { }
        const record = await readCfgFromIndexedDB();
        if (!record || typeof record.raw !== 'string' || !(Number(record.stamp) > localStamp)) return false;
        const recovered = JSON.parse(record.raw);
        if (!isRecord(recovered)) return false;
        mergeConfig(recovered);
        _cfgLocalStamp = Number(record.stamp) || Date.now();
        _cfgStorageMode = 'IndexedDB restaurado';
        _cfgStorageError = '';
        try {
            localStorage.setItem(CFG_KEY, record.raw);
            localStorage.setItem(CFG_STAMP_KEY, String(_cfgLocalStamp));
            _cfgStorageMode = 'localStorage restaurado';
        } catch (e) { /* a cópia do IndexedDB continua disponível */ }
        window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
        return true;
    }

    async function saveCfgDurable() {
        if (_saveT) { clearTimeout(_saveT); _saveT = 0; }
        const stamp = Date.now();
        let raw;
        try { raw = JSON.stringify({ ...cfg, __inkSavedAt: stamp }); }
        catch (e) {
            _cfgStorageError = 'não foi possível serializar as configurações: ' + String(e && e.message || e).slice(0, 140);
            logErr('config-serialize', e);
            window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
            return false;
        }
        try {
            localStorage.setItem(CFG_KEY, raw);
            _cfgLocalStamp = stamp;
            try { localStorage.setItem(CFG_STAMP_KEY, String(stamp)); } catch (stampError) { /* o horário também está dentro do JSON */ }
            _cfgStorageMode = 'localStorage';
            _cfgStorageError = '';
            window.__inkStorageStatus = { mode: _cfgStorageMode, error: '', savedAt: stamp };
            return true;
        } catch (localError) {
            _cfgStorageError = String(localError && (localError.message || localError) || localError).slice(0, 180);
            try {
                await writeCfgToIndexedDB(raw, stamp);
                _cfgStorageMode = 'IndexedDB (backup ativo)';
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: stamp };
                return true;
            } catch (dbError) {
                logErr('config-indexeddb', dbError);
            }
            try {
                const compactRaw = compactCfgSnapshot(stamp);
                localStorage.setItem(CFG_KEY, compactRaw);
                _cfgLocalStamp = stamp;
                try { localStorage.setItem(CFG_STAMP_KEY, String(stamp)); } catch (e) { }
                _cfgStorageMode = 'localStorage compacto';
                _cfgStorageError = 'espaço limitado; históricos e snapshots antigos foram reduzidos para preservar o progresso';
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: stamp };
                return true;
            } catch (compactError) {
                _cfgStorageError += ' | fallback: ' + String(compactError && (compactError.message || compactError) || compactError).slice(0, 120);
                _cfgStorageMode = 'falha ao salvar';
                logErr('config-save', new Error(_cfgStorageError));
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
                const status = $('ink-status');
                if (status) setText(status, '⚠ Não consegui salvar o progresso. Libere espaço no armazenamento do navegador.');
                return false;
            }
        }
    }

    const saveCfg = () => {
        if (_saveT) clearTimeout(_saveT);
        _saveT = setTimeout(() => {
            _saveT = 0;
            saveCfgDurable().catch(e => logErr('config-save-async', e));
        }, 150);
    };
    const isPerf = () => cfg.perf == null ? IS_MOBILE : !!cfg.perf;

    const SKINS = [
        { id: 'gato', nome: 'Gatinha', emo: '🐱' },
        { id: 'lobo', nome: 'Lobo', emo: '🐺' },
        { id: 'neon', nome: 'Dark Neon', emo: '💜' },
        { id: 'white', nome: 'Clean White', emo: '☀️' },
        { id: 'amoled', nome: 'AMOLED', emo: '⚫' },
        { id: 'cyber', nome: 'Cyberpunk', emo: '🌃' },
        { id: 'doomsday', nome: 'Avengers: Doomsday', emo: '🛡️' },
        { id: 'sakura', nome: 'Sakura', emo: '🌸' },
    ];
    const curSkin = () => SKINS.find(s => s.id === cfg.skin) || SKINS[0];

    const OCR_LANGS = [
        { id: 'por', nome: 'Português', vl: 'pt' },
        { id: 'por+eng', nome: 'Português + Inglês', vl: 'pt' },
        { id: 'eng', nome: 'Inglês', vl: 'en' },
        { id: 'jpn', nome: 'Japonês', vl: 'ja' },
    ];
    const curLang = () => OCR_LANGS.find(l => l.id === cfg.ocrLang) || OCR_LANGS[0];

    // 4.13.3: a caixa de status tem altura fixa; só reescreve quando a mensagem muda e volta ao início do texto
    const setStatus = msg => { const el = $('ink-status'); if (el && el.textContent !== msg) { el.textContent = msg; el.scrollTop = 0; } };

    /* ---- Por obra: lembra velocidade e direção de cada obra ---- */
    const RX_OBRA = /(manga|manhwa|hq|comic|obra|capitulo|titulo|series)/i;
    function workKey() {
        try { const s = sessionStorage.getItem('ink_work'); if (s) return s; } catch (e) { }
        const seg = location.pathname.split('/').filter(Boolean);
        return seg.length >= 3 ? '/' + seg.slice(0, -1).join('/') : '';
    }
    function workSave() {
        if (!cfg.perWork) return;
        const k = workKey(); if (!k) return;
        cfg.works[k] = { speed: cfg.speed, manga: !!cfg.manga, t: Date.now() };
        const ks = Object.keys(cfg.works);
        if (ks.length > 200) ks.sort((a, b) => (cfg.works[a].t || 0) - (cfg.works[b].t || 0)).slice(0, ks.length - 200).forEach(x => delete cfg.works[x]);
        saveCfg();
    }

    /* ================================================================== *
     *  3. ANDROID POPUP FIX
     * ================================================================== */
    const PopupFix = (() => {
        const KEY = 'serei sempre legal';
        const LOCKS = new Set(['modal-open', 'no-scroll', 'locked', 'overflow-hidden', 'is-locked', 'scroll-lock', 'blur']);
        const MINE = '#ink-panel,#ink-news,#ink-eye-el,#ink-order,#ink-dbg,#ink-auto-row';
        let popupAt = 0, timer = 0, lastRun = 0;

        const isMine = el => !!(el && el.closest && el.closest(MINE));

        const findPopup = () => {
            try { if (!(document.body.textContent || '').toLowerCase().includes(KEY)) return null; } catch (e) { }
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
                acceptNode: n => {
                    const p = n.parentElement;
                    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            let n;
            while ((n = w.nextNode())) {
                if (n.nodeValue && n.nodeValue.toLowerCase().includes(KEY) && !isMine(n.parentElement) && !n.parentElement.closest('[data-ink-hid]')) return n.parentElement;
            }
            return null;
        };

        const containerOf = hit => {
            const ui = $('ink-panel');
            let best = null, el = hit;
            for (let i = 0; el && el !== document.body && i < 12; i++, el = el.parentElement) {
                if (ui && el.contains(ui)) break;
                if (el.querySelector && el.querySelector('canvas,video,.comic-page,.bz-order')) break;
                if (el.querySelectorAll && el.querySelectorAll('img').length > 3) break;
                let pos = '';
                try { pos = getComputedStyle(el).position; } catch (e) { }
                if (el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true' || pos === 'fixed') best = el;
            }
            if (best) return best;
            for (el = hit; el && el !== document.body; el = el.parentElement) {
                if (el.tagName === 'DIV' || el.tagName === 'SECTION') return el;
            }
            return null;
        };

        const isDark = c => {
            const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(c || '');
            if (!m) return false;
            const a = m[4] == null ? 1 : parseFloat(m[4]);
            return a >= 0.3 && (+m[1] + +m[2] + +m[3]) < 120;
        };

        const killBackdrops = () => {
            $$('body > *, body > * > *').forEach(el => {
                if (isMine(el) || el.childElementCount > 0 || (el.textContent || '').trim()) return;
                let cs; try { cs = getComputedStyle(el); } catch (e) { return; }
                if (cs.position !== 'fixed' || !isDark(cs.backgroundColor)) return;
                const r = el.getBoundingClientRect();
                if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) el.style.setProperty('display', 'none', 'important');
            });
        };

        const unlock = () => {
            [document.documentElement, document.body].forEach(el => {
                const s = el.style;
                if (/hidden|clip/.test(s.overflow + ' ' + s.overflowY)) { s.removeProperty('overflow'); s.removeProperty('overflow-y'); }
                if (s.pointerEvents === 'none') s.removeProperty('pointer-events');
                if (s.touchAction === 'none') s.removeProperty('touch-action');
                if (s.filter && /blur/.test(s.filter)) s.removeProperty('filter');
                if (typeof el.className === 'string' && el.className) {
                    const keep = el.className.split(/\s+/).filter(t => t && !LOCKS.has(t.toLowerCase()));
                    const nc = keep.join(' ');
                    if (nc !== el.className.trim()) el.className = nc;
                }
            });
            if (document.body.style.position === 'fixed') {
                const top = parseInt(document.body.style.top || '0', 10) || 0;
                ['position', 'top', 'width', 'left', 'right'].forEach(p => document.body.style.removeProperty(p));
                try { scrollTo(0, -top); } catch (e) { }
            }
        };

        const tick = () => {
            const hit = findPopup();
            if (hit) {
                const box = containerOf(hit);
                if (box && !box.dataset.inkHid) { box.dataset.inkHid = '1'; box.style.setProperty('display', 'none', 'important'); popupAt = Date.now(); }
            }
            if (Date.now() - popupAt < 6000) { killBackdrops(); unlock(); }
        };

        const schedule = () => {
            if (timer) return;
            timer = setTimeout(() => { timer = 0; lastRun = Date.now(); try { tick(); } catch (e) { } },
                Math.max(50, 600 - (Date.now() - lastRun)));
        };

        const hasKey = n => {
            try {
                const t = n.nodeType === 1 ? n.textContent : (n.nodeType === 3 ? n.nodeValue : '');
                return !!t && t.length < 5000 && t.toLowerCase().includes(KEY);
            } catch (e) { return false; }
        };

        const start = () => {
            try { tick(); } catch (e) { logErr('popup', e); }
            new MutationObserver(muts => {
                if (Date.now() - popupAt < 6000) { schedule(); return; }
                for (const m of muts) for (const n of m.addedNodes) if (hasKey(n)) { schedule(); return; }
            }).observe(document.documentElement, { childList: true, subtree: true });
            setInterval(() => { if (!document.hidden) schedule(); }, 3000);
        };
        if (SAFE) { /* modo seguro: não mexe no site */ }
        else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
        else start();
        // usado pelo "Pular telas iniciais": destrava a rolagem e tira cortinas que sobraram
        return { boost: () => { popupAt = Date.now(); try { killBackdrops(); unlock(); } catch (e) { } } };
    })();

    /* ================================================================== *
     *  3b. PULAR TELAS INICIAIS
     *  Fecha os avisos / novidades / boas-vindas que o site abre sozinho
     *  (ex.: "NOVIDADE — As Tirinhas chegaram na comunidade!").
     *  - Botão ⏭ do painel: pula agora, mesmo que venha mais de uma tela seguida.
     *  - Automático (cfg.skipIntro): só nos primeiros 25 s depois de abrir ou trocar
     *    de página, e só em telas que apareceram SOZINHAS (nunca logo após um toque seu).
     *  Só clica em botões de fechar / pular / "agora não"; nunca em "Ver agora",
     *  "Aceitar" e afins. O leitor (imagens, canvas, ordenador de balões) é ignorado.
     * ================================================================== */
    const SkipIntro = (() => {
        const MINE = '#ink-panel,#ink-news,#ink-eye-el,#ink-order,#ink-dbg,#ink-auto-row';
        const RX_TXT = /^(fechar|close|dismiss|pular|skip|pular\s+tudo|pular\s+tutorial|agora\s+n[aã]o|n[aã]o\s+agora|depois|mais\s+tarde|talvez\s+depois|n[aã]o,?\s+obrigad[oa]|cancelar|entendi|x|×|✕|✖|╳)$/i;
        const RX_ATTR = /(fechar|close|dismiss|pular|skip)/i;
        const RX_NOT = /(compartilh|share|curti|like|play|voltar|back|menu|search|busca)/i;
        const WINDOW_MS = 25000;
        let tapAt = 0, bornAt = Date.now(), path = location.pathname, busy = false;
        const tries = new WeakMap();

        const mine = el => !!(el && el.closest && el.closest(MINE));
        const vis = el => {
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return false;
            let cs; try { cs = getComputedStyle(el); } catch (e) { return false; }
            return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
        };
        // conteúdo do app (leitor, lista grande, ordenador) não é "tela inicial"
        const isApp = el => !!el.querySelector('canvas,video,.comic-page,.bz-order') || el.querySelectorAll('img').length > 3 || el.querySelectorAll('button,a').length > 12;

        function overlays() {
            const out = [], seen = new Set();
            const add = el => { if (!seen.has(el)) { seen.add(el); out.push(el); } };
            $$('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]').forEach(add);
            $$('body > *, body > * > *, body > * > * > *').forEach(el => {
                if (seen.has(el)) return;
                let cs; try { cs = getComputedStyle(el); } catch (e) { return; }
                if (cs.position !== 'fixed') return;
                const r = el.getBoundingClientRect();
                if (r.width >= innerWidth * 0.5 && r.height >= innerHeight * 0.2) add(el);
            });
            const panel = $('ink-panel');
            return out.filter(el => !mine(el) && !(panel && el.contains(panel)) && vis(el) && !isApp(el));
        }

        function findClose(box) {
            const cands = $$('button,[role="button"],a,[tabindex]', box).filter(b => !mine(b) && vis(b));
            // 1) botão com texto/rótulo de fechar ou pular
            for (const b of cands) {
                const t = txt(b), at = ((b.getAttribute('aria-label') || '') + ' ' + (b.title || '')).trim();
                if (t && RX_TXT.test(t)) return b;
                if (at && RX_ATTR.test(at) && t.length < 25) return b;
            }
            // 2) só um ícone pequeno (o "X" redondo do canto) — escolhe o mais alto e mais à direita
            if (cands.length > 4) return null;
            const icons = cands.filter(b => {
                if (txt(b).length > 1 || !b.querySelector('svg,img,i')) return false;
                const r = b.getBoundingClientRect();
                if (r.width > 64 || r.height > 64) return false;
                return !RX_NOT.test((b.getAttribute('aria-label') || '') + ' ' + (b.title || ''));
            });
            icons.sort((a, b) => {
                const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
                return (ra.top - rb.top) || (rb.right - ra.right);
            });
            return icons[0] || null;
        }

        // última opção do botão manual: esconde (sem apagar do DOM, p/ não quebrar o site)
        function canHide(box) {
            if (location.pathname.startsWith('/ler/')) return false;   // no leitor nunca esconde nada
            const dlg = box.matches('dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
            if (dlg) return true;
            return (box.textContent || '').trim().length >= 20 && box.querySelectorAll('button,a').length <= 4 && box.querySelectorAll('img').length <= 1;
        }

        async function dismiss(box, manual) {
            const n = (tries.get(box) || 0) + 1; tries.set(box, n);
            if (!manual && n > 3) return false;
            const b = findClose(box);
            if (b) {
                try { b.click(); } catch (e) { }
                for (let i = 0; i < 6; i++) { await sleep(120); if (!box.isConnected || !vis(box)) return true; }
            }
            if (manual && canHide(box)) { box.style.setProperty('display', 'none', 'important'); return true; }
            return false;
        }

        async function run(manual) {
            if (busy) return 0;
            busy = true;
            let n = 0;
            try {
                for (let pass = 0; pass < 5; pass++) {
                    let did = false;
                    for (const box of overlays()) { if (await dismiss(box, manual)) { n++; did = true; break; } }
                    if (!did) break;
                    await sleep(350);   // dá tempo da próxima tela (se houver) aparecer
                }
                if (n) PopupFix.boost();
            } finally { busy = false; }
            return n;
        }

        const msg = n => n === 1 ? '⏭ 1 tela pulada' : `⏭ ${n} telas puladas`;

        function auto() {
            if (!cfg.skipIntro || busy || document.hidden) return;
            if (location.pathname !== path) { path = location.pathname; bornAt = Date.now(); }   // site é SPA
            if (Date.now() - bornAt > WINDOW_MS) return;
            if (Date.now() - tapAt < 1500) return;                                              // acabou de tocar: não mexe
            run(false).then(n => { if (n) setStatus(msg(n)); }).catch(() => { });
        }

        async function now() {
            setStatus('⏭ Procurando telas…');
            const n = await run(true);
            setStatus(n ? msg(n) : 'Nenhuma tela para pular');
            return n;
        }

        function start() {
            if (SAFE) return;
            const tap = () => { tapAt = Date.now(); };
            document.addEventListener('pointerdown', tap, true);
            document.addEventListener('keydown', tap, true);
            setTimeout(auto, 400);
            setInterval(auto, 900);
        }
        return { now, start };
    })();

    /* ================================================================== *
     *  4. DETECÇÃO DE ESTADO (balão/página)
     * ================================================================== */
    const RX_CTR = /^\s*(\d+)\s*\/\s*(\d+)\s*[·•|-]\s*(\d+)\s*\/\s*(\d+)\s*$/;
    const RX_PG = /^\s*(\d+)\s*\/\s*(\d+)\s*$/;
    const RX_PCT = /^\s*(\d{1,3})\s*%\s*$/;
    const _cache = { ctr: null, pg: null, pct: null, t: 0 };
    const _bad = new WeakSet();
    let _frozen = 0;

    const visible = n => {
        if (!n || !n.isConnected || n.hidden) return false;
        const r = n.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.height < 120 && r.width < 320)) return false;
        for (let p = n; p && p.nodeType === 1; p = p.parentElement) {
            let cs; try { cs = getComputedStyle(p); } catch (e) { return false; }
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
        }
        return true;
    };
    const sane = {
        ctr: m => +m[1] >= 1 && +m[1] <= +m[2] && +m[3] >= 1 && +m[3] <= +m[4],
        pg: m => +m[2] > 1 && +m[1] >= 1 && +m[1] <= +m[2],
        pct: m => +m[1] >= 0 && +m[1] <= 100
    };

    const scanState = () => {
        const mine = $('ink-panel');
        let c = null, g = null, p = null;
        for (const n of $$('div,span,p,button')) {
            if (n.childElementCount > 3 || _bad.has(n)) continue;
            const t = n.textContent;
            if (!t || t.length > 30) continue;
            if (!(RX_CTR.test(t) || RX_PG.test(t) || RX_PCT.test(t))) continue;
            if ((mine && mine.contains(n)) || n.closest('#ink-news,#ink-auto-row,#ink-order,[data-ink-freeze],.bz-order') || !visible(n)) continue;
            let m;
            if ((m = RX_CTR.exec(t)) && sane.ctr(m)) { if (!c || c.contains(n)) c = n; }
            else if ((m = RX_PG.exec(t)) && sane.pg(m)) { if (!g || g.contains(n)) g = n; }
            else if ((m = RX_PCT.exec(t)) && sane.pct(m)) { if (!p || p.contains(n)) p = n; }
        }
        if (c && g && c.contains(g)) g = null;
        _cache.ctr = c; _cache.pg = g; _cache.pct = p;
    };

    const stale = (el, rx) => !el || !el.isConnected || !rx.test(el.textContent || '') || !visible(el);

    const camSig = () => {
        let list;
        try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { return ''; }
        const out = [];
        const maxN = isPerf() ? 2 : 5;
        for (const e of list) {
            if (e === document.documentElement || e === document.body || e.closest('#ink-panel,#ink-eye-el')) continue;
            const r = e.getBoundingClientRect();
            if (isPerf()) out.push(`${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0}`);
            else {
                const cs = getComputedStyle(e);
                out.push(`${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0},${cs.transform},${cs.backgroundPosition},${cs.objectPosition}`);
            }
            if (out.length >= maxN) break;
        }
        return out.join(';') + `|${scrollX | 0},${scrollY | 0}`;
    };

    const _camCache = { value: '', at: 0 };
    const readCamSig = () => {
        const now = performance.now();
        if (now - _camCache.at >= 90) {
            _camCache.value = camSig();
            _camCache.at = now;
        }
        return _camCache.value;
    };

    const readState = () => {
        const now = performance.now();
        const reScanMs = isPerf() ? 2800 : 1500;
        const bad = (_cache.ctr && stale(_cache.ctr, RX_CTR)) || (_cache.pg && stale(_cache.pg, RX_PG)) || (_cache.pct && stale(_cache.pct, RX_PCT));
        const none = !_cache.ctr && !_cache.pg && !_cache.pct;
        if ((bad && now - _cache.t > reScanMs) || (none && now - _cache.t > reScanMs * 3) || now - _cache.t > 8000) {
            scanState(); _cache.t = now;
        }
        const o = {};
        let m;
        if (_cache.ctr && (m = RX_CTR.exec(_cache.ctr.textContent)) && sane.ctr(m)) { o.b = +m[1]; o.bt = +m[2]; o.p = +m[3]; o.pt = +m[4]; }
        if (_cache.pg && (m = RX_PG.exec(_cache.pg.textContent)) && sane.pg(m)) { o.pg = +m[1]; o.pgt = +m[2]; }
        if (_cache.pct && (m = RX_PCT.exec(_cache.pct.textContent)) && sane.pct(m)) { o.pct = +m[1]; }
        o.cam = readCamSig();
        o.sig = [o.b, o.bt, o.p, o.pt, o.pg, o.pgt, o.pct, o.cam].join('|');
        return o;
    };
    const atEnd = st => st.p != null && st.p === st.pt && st.b === st.bt;
    const nearEnd = st => atEnd(st) || (st.pg != null && st.pg === st.pgt) || (st.pct != null && st.pct >= 98);
    const stateLabel = st => st.b != null ? `balão ${st.b}/${st.bt} · pág ${st.p}/${st.pt}` : (st.pg != null ? `pág ${st.pg}/${st.pgt}` : (st.pct != null ? `${st.pct}%` : 'lendo'));

    /* ================================================================== *
     *  5. NAVEGAÇÃO
     * ================================================================== */
    const sendKey = (k, code, kc) => {
        const t = document.activeElement || document.body;
        const o = { key: k, code, keyCode: kc, which: kc, bubbles: true, cancelable: true };
        t.dispatchEvent(new KeyboardEvent('keydown', o));
        t.dispatchEvent(new KeyboardEvent('keyup', o));
        return true;
    };

    const stageRect = () => {
        let e = siteAt(innerWidth / 2, innerHeight * 0.45);
        while (e && e !== document.body) {
            const r = e.getBoundingClientRect();
            if (r.width > 300 && r.width < innerWidth * 0.9 && r.height > 300) return r;
            e = e.parentElement;
        }
        return { left: innerWidth * .05, width: innerWidth * .9, top: innerHeight * .2, height: innerHeight * .5 };
    };

    const clickAt = (x, y) => {
        const t = siteAt(x, y) || document.body;
        const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(tp => {
            t.dispatchEvent(tp.startsWith('pointer') ? new PointerEvent(tp, { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(tp, o));
        });
        return true;
    };

    const swipe = dir => {
        const r = stageRect(), y = r.top + r.height * 0.5;
        const x0 = r.left + r.width * (dir < 0 ? 0.75 : 0.25);
        const t = siteAt(x0, y) || document.body;
        const send = (type, x) => {
            try {
                const tc = new Touch({ identifier: 9, target: t, clientX: x, clientY: y, screenX: x, screenY: y, pageX: x, pageY: y });
                const end = type === 'touchend';
                t.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, touches: end ? [] : [tc], targetTouches: end ? [] : [tc], changedTouches: [tc] }));
                return true;
            } catch (e) { return false; }
        };
        if (!send('touchstart', x0)) return false;
        const W = r.width * 0.5;
        for (let i = 1; i <= 5; i++) send('touchmove', x0 + dir * W * i / 5);
        send('touchend', x0 + dir * W);
        return true;
    };

    const METHODS = {
        ArrowRight: () => sendKey('ArrowRight', 'ArrowRight', 39),
        clickDir: () => { const r = stageRect(); return clickAt(r.left + r.width * 0.82, r.top + r.height * 0.5); },
        swipeL: () => swipe(-1),
        ArrowLeft: () => sendKey('ArrowLeft', 'ArrowLeft', 37),
        clickEsq: () => { const r = stageRect(); return clickAt(r.left + r.width * 0.18, r.top + r.height * 0.5); },
        swipeR: () => swipe(1),
        Space: () => sendKey(' ', 'Space', 32),
        Enter: () => sendKey('Enter', 'Enter', 13),
        ArrowDown: () => sendKey('ArrowDown', 'ArrowDown', 40),
        PageDown: () => sendKey('PageDown', 'PageDown', 34),
        wheel: () => {
            const r = stageRect(); const t = siteAt(r.left + r.width / 2, r.top + r.height / 2) || document.body;
            t.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
            return true;
        },
        botao: () => {
            const b = $$('button,[role=button]').find(x =>
                /pr[oó]xim|avan[cç]|next|seguinte/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.title || '')) && !x.closest('#ink-panel'));
            if (b) { b.click(); return true; }
            return false;
        }
    };
    const WEST = ['ArrowRight', 'clickDir', 'swipeL'];
    const MANGA = ['ArrowLeft', 'clickEsq', 'swipeR'];

    /* ================================================================== *
     *  6. BUBBLE SORTER (Auto-Arrumar Mangá/HQ)
     *   - cada bolha é um <div class="bz-order__tile"> dentro de .bz-order__track
     *   - o arraste usa EVENTOS DE PONTEIRO (não o drag-and-drop nativo)
     *   - plano A: a miniatura (.bz-order__thumb) é um recorte da página via
     *     background-image/-size/-position → dá pra calcular onde a bolha está
     *   - plano B (4.9.1): quando a miniatura NÃO é um recorte (size="auto"),
     *     lê a posição pelas caixas numeradas desenhadas sobre a página
     *   - 4.13.2: arraste rápido (poucos passos, sem esperas fixas, tenta mover
     *     direto para o lugar certo); se falhar, volta sozinho ao modo lento
     *   - 4.13.4: esperas do arraste ainda menores (menos passos, sem pausas longas)
     * ================================================================== */
    /* ================================================================== *
     *  6.0. SMART ORGANIZER — coordenador único das operações de ordenação
     *  Mantém exclusão mútua entre Auto Mangá/HQ e Preparar capítulo.
     *  As etapas continuam modulares; o coordenador administra o ciclo de vida.
     * ================================================================== */
    const SmartOrganizer = (() => {
        let owner = '', depth = 0, startedAt = 0;
        async function run(kind, task) {
            if (typeof task !== 'function') return false;
            // Reentrada do mesmo fluxo é permitida (ex.: segundo toque para parar preparo).
            if (owner && owner !== kind) {
                try { setStatus(`⚠ ${owner === 'chapter' ? 'Preparar capítulo' : 'Auto Mangá/HQ'} já está em execução`); } catch (e) { }
                return false;
            }
            if (!owner) { owner = kind; depth = 0; startedAt = Date.now(); }
            depth++;
            try { return await task(); }
            finally {
                depth = Math.max(0, depth - 1);
                if (!depth) { owner = ''; startedAt = 0; }
            }
        }
        return {
            run,
            get busy() { return !!owner; },
            get owner() { return owner; },
            get elapsed() { return owner ? Date.now() - startedAt : 0; }
        };
    })();

    const BubbleSorter = (() => {
        let isOpen = false;
        const TILE = '.bz-order__tile';

        let fallbackScanAt = 0;
        function findModal() {
            const m = document.querySelector('.bz-order');
            if (m) return m;
            // A busca alternativa percorre os botões do site; limita a frequência sem atrasar
            // a detecção normal do modal .bz-order.
            const now = performance.now();
            if (now - fallbackScanAt < 350) return null;
            fallbackScanAt = now;
            for (const b of $$('button')) {
                if (!/^reescanear$/i.test(txt(b)) || b.closest('#ink-panel')) continue;
                let el = b.parentElement;
                for (let i = 0; i < 8 && el && el !== document.body; i++, el = el.parentElement) {
                    if (/arrumar as bolhas/i.test(el.textContent || '') && $$('button', el).some(x => /^salvar$/i.test(txt(x)))) return el;
                }
            }
            return null;
        }

        function getTiles() {
            const modal = findModal();
            let t = $$(TILE, modal || document);
            if (!t.length) {
                const tr = (modal || document).querySelector('.bz-order__track');
                if (tr) t = [...tr.children];
            }
            // o quadrado "+" (adicionar) não tem miniatura e não pode contar como bolha
            const comThumb = t.filter(k => k.querySelector('.bz-order__thumb'));
            if (comThumb.length) return comThumb;
            return t.filter(k => /bolha/i.test(k.getAttribute('aria-label') || ''));
        }

        // plano A: posição da bolha na página (frações 0..1), lida do recorte da miniatura
        let lastWhy = '';
        function boxOf(tile) {
            const th = tile.querySelector('.bz-order__thumb') || tile.firstElementChild;
            if (!th) { lastWhy = 'sem .bz-order__thumb'; return null; }
            let cs; try { cs = getComputedStyle(th); } catch (e) { lastWhy = 'sem estilo'; return null; }
            const bsRaw = th.style.backgroundSize || cs.backgroundSize || '';
            const bpRaw = th.style.backgroundPosition || cs.backgroundPosition || '';
            const w = parseFloat(th.style.width) || parseFloat(cs.width);
            const h = parseFloat(th.style.height) || parseFloat(cs.height);
            const bs = bsRaw.match(/-?[\d.]+(?:px|%)?/g), bp = bpRaw.match(/-?[\d.]+(?:px|%)?/g);
            lastWhy = `size="${bsRaw}" pos="${bpRaw}" w=${w} h=${h}`;
            if (!bs || bs.length < 2 || !bp || bp.length < 2 || !(w > 0 && h > 0)) return null;
            const bw = /%$/.test(bs[0]) ? w * parseFloat(bs[0]) / 100 : parseFloat(bs[0]);
            const bh = /%$/.test(bs[1]) ? h * parseFloat(bs[1]) / 100 : parseFloat(bs[1]);
            if (!(bw > 0 && bh > 0)) return null;
            const px = /%$/.test(bp[0]) ? (w - bw) * parseFloat(bp[0]) / 100 : parseFloat(bp[0]);
            const py = /%$/.test(bp[1]) ? (h - bh) * parseFloat(bp[1]) / 100 : parseFloat(bp[1]);
            if (!isFinite(px) || !isFinite(py)) return null;
            return { l: -px / bw, t: -py / bh, r: (-px + w) / bw, b: (-py + h) / bh };
        }

        // plano B: as caixas numeradas (1, 2, 3…) desenhadas sobre a página, acima da fileira de bolhas.
        // Devolve { numero: {l,t,r,b} } em pixels da tela, ou null se não achar todas.
        function overlayBoxes(count) {
            const modal = findModal();
            const track = (modal || document).querySelector('.bz-order__track') || (getTiles()[0] || {}).parentElement || null;
            const limit = track ? track.getBoundingClientRect().top : innerHeight;
            const badges = new Map();
            for (const el of $$('*', document.body)) {
                if (el.childElementCount !== 0) continue;
                const t = (el.textContent || '').trim();
                if (!/^\d{1,2}$/.test(t)) continue;
                const n = +t;
                if (n < 1 || n > count || badges.has(n)) continue;
                if (el.closest('#ink-panel,#ink-auto-row,#ink-news')) continue;
                if (el.closest(TILE) || (track && track.contains(el))) continue;
                let r; try { r = el.getBoundingClientRect(); } catch (e) { continue; }
                if (r.width < 4 || r.height < 4 || r.width > 80 || r.height > 80) continue;
                if (r.top < 0 || r.bottom > limit + 4) continue;
                badges.set(n, { el, r });
            }
            if (badges.size < count) { lastWhy = `achei ${badges.size} de ${count} números sobre a página`; return null; }
            const out = {};
            badges.forEach(({ el, r }, n) => {
                let best = r, p = el.parentElement;
                for (let i = 0; i < 3 && p && p !== document.body; i++, p = p.parentElement) {
                    let pr; try { pr = p.getBoundingClientRect(); } catch (e) { break; }
                    if (pr.width > innerWidth * 0.6 || pr.height > innerHeight * 0.35) break;
                    if (pr.width < r.width * 0.9 || pr.height < r.height * 0.9) break;
                    let outro = false;
                    badges.forEach(o => { if (o.el !== el && p.contains(o.el)) outro = true; });
                    if (outro) break;
                    best = pr;
                }
                out[n] = { l: best.left, t: best.top, r: best.right, b: best.bottom };
            });
            return out;
        }

        // 4.13.17: no mangá, forma faixas pela posição SUPERIOR dos balões.
        // Isso evita que um balão/quadro alto expanda a faixa e misture linhas
        // diferentes. Dentro de cada faixa, a leitura segue da direita para a esquerda.
        // A lógica antiga do modo HQ é mantida para não alterar seu comportamento.
        function orderBoxes(pts, mode) {
            if (mode === 'manga') {
                const left = Math.min(...pts.map(p => p.bx.l));
                const right = Math.max(...pts.map(p => p.bx.r));
                const top = Math.min(...pts.map(p => p.bx.t));
                const bottom = Math.max(...pts.map(p => p.bx.b));
                const pageW = Math.max(right - left, 0.0001);
                const pageH = Math.max(bottom - top, 0.0001);
                const median = values => {
                    const a = values.slice().sort((x, y) => x - y);
                    return a[Math.floor(a.length / 2)] || 0;
                };
                const byTop = pts.slice().sort((a, b) =>
                    (a.bx.t - b.bx.t) || (b.bx.r - a.bx.r)
                );
                const rows = [];

                for (const item of byTop) {
                    const h = Math.max(item.bx.b - item.bx.t, pageH * 0.01);
                    let chosen = null;
                    let bestScore = Infinity;

                    for (const row of rows) {
                        const rowTop = median(row.items.map(p => p.bx.t));
                        const rowH = median(row.items.map(p => Math.max(p.bx.b - p.bx.t, pageH * 0.01)));
                        const tolerance = Math.max(pageH * 0.025, Math.min(h, rowH) * 0.42);
                        const delta = Math.abs(item.bx.t - rowTop);
                        if (delta <= tolerance) {
                            const score = delta / tolerance;
                            if (score < bestScore) {
                                bestScore = score;
                                chosen = row;
                            }
                        }
                    }

                    if (chosen) chosen.items.push(item);
                    else rows.push({ items: [item] });
                }

                rows.sort((a, b) =>
                    median(a.items.map(p => p.bx.t)) - median(b.items.map(p => p.bx.t))
                );

                const ordered = [];
                for (const row of rows) {
                    row.items.sort((a, b) => {
                        const ax = (a.bx.l + a.bx.r) / 2;
                        const bx = (b.bx.l + b.bx.r) / 2;
                        const dx = ax - bx;
                        // Balões praticamente na mesma coluna: mantém o de cima primeiro.
                        if (Math.abs(dx) <= pageW * 0.025) {
                            return (a.bx.t - b.bx.t) || (b.bx.r - a.bx.r);
                        }
                        return -dx; // mangá: direita → esquerda
                    });
                    ordered.push(...row.items.map(p => p.el));
                }
                return ordered;
            }

            // Modo HQ: comportamento original (esquerda → direita por faixa).
            const byTop = pts.slice().sort((a, b) => a.bx.t - b.bx.t);
            const rows = [];
            for (const it of byTop) {
                const row = rows[rows.length - 1];
                if (row) {
                    const ov = Math.min(row.b, it.bx.b) - Math.max(row.t, it.bx.t);
                    const minH = Math.min(row.b - row.t, it.bx.b - it.bx.t);
                    if (ov > minH * 0.4) {
                        row.items.push(it);
                        row.t = Math.min(row.t, it.bx.t); row.b = Math.max(row.b, it.bx.b);
                        continue;
                    }
                }
                rows.push({ t: it.bx.t, b: it.bx.b, items: [it] });
            }
            const cx = p => (p.bx.l + p.bx.r) / 2;
            const dir = (a, b) => cx(a) - cx(b);
            const empilhadas = (a, b) => Math.min(a.bx.r, b.bx.r) - Math.max(a.bx.l, b.bx.l) > Math.min(a.bx.r - a.bx.l, b.bx.r - b.bx.l) * 0.5;
            return rows.flatMap(r => {
                const cols = [];
                for (const it of r.items.sort(dir)) {
                    const col = cols.find(c => c.some(o => empilhadas(o, it)));
                    if (col) col.push(it); else cols.push([it]);
                }
                return cols.flatMap(c => c.sort((a, b) => a.bx.t - b.bx.t));
            }).map(p => p.el);
        }

        const curOrder = () => getTiles().slice().sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

        const pev = (type, x, y) => new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, view: window,
            clientX: x, clientY: y, screenX: x, screenY: y,
            pointerId: 1, pointerType: 'mouse', isPrimary: true,
            button: type === 'pointermove' ? -1 : 0,
            buttons: type === 'pointerup' ? 0 : 1
        });

        /* Três ritmos de arraste calibrados para equilibrar velocidade e confirmação do Ink.
           hold = pausa após pressionar; steps/gap = percurso gradual do ponteiro;
           pre = tempo para reconhecer a soltura; wait/settle = confirmação da nova posição.
           O modo adaptativo começa em Lento, sobe de nível quando um gesto falha e
           retorna gradualmente a um nível mais rápido após uma sequência de acertos. */
        const PACE = [
            // Moderado: páginas responsivas, com gesto curto e confirmação suficiente.
            { name: 'moderado', hold: 280, steps: 12, gap: 32, pre: 300, wait: 3500, settle: 450 },
            // Lento: equilíbrio padrão para a maioria das páginas.
            { name: 'lento', hold: 380, steps: 16, gap: 40, pre: 400, wait: 4500, settle: 650 },
            // Extra lento: recuperação para páginas em que o Ink demora a registrar o arraste.
            { name: 'extra lento', hold: 500, steps: 20, gap: 50, pre: 520, wait: 5500, settle: 850 }
        ];
        // Começa no ritmo lento; os mesmos ajustes valem para Auto Mangá/HQ, preparo e desfazer.
        let paceLevel = 1, paceSuccesses = 0;

        async function dragBy(el, dx, P) {
            const r = el.getBoundingClientRect();
            const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
            if (!(r.width > 0 && r.height > 0)) throw new Error('a miniatura saiu da tela antes do arraste');
            const targetAt = (x, y, fallback) => {
                // Em um gesto real o alvo do ponteiro muda conforme ele cruza as miniaturas.
                // Reproduz essa mudança; enviar todos os pointermove à miniatura inicial
                // deixa alguns ordenadores sem reconhecer a área de soltura.
                const hit = document.elementFromPoint(x, y);
                return hit && hit !== document.documentElement && hit !== document.body ? hit : fallback;
            };
            const startTarget = targetAt(x0, y0, el);
            startTarget.dispatchEvent(pev('pointerdown', x0, y0));
            await sleep(P.hold);
            for (let i = 1; i <= P.steps; i++) {
                const progress = i / P.steps;
                const x = x0 + dx * progress;
                targetAt(x, y0, el).dispatchEvent(pev('pointermove', x, y0));
                await sleep(P.gap);
            }
            const endX = x0 + dx;
            await sleep(P.pre);
            targetAt(endX, y0, el).dispatchEvent(pev('pointerup', endX, y0));
        }

        // Espera uma posição nova permanecer estável; não inicia outro arraste durante a animação anterior.
        async function waitMoved(el, from, P) {
            const t0 = performance.now();
            let candidate = from, candidateAt = 0;
            while (performance.now() - t0 < P.wait) {
                await sleep(24);
                const current = curOrder().indexOf(el);
                if (current < 0) return -1;
                if (current === from) {
                    candidate = from;
                    candidateAt = 0;
                    continue;
                }
                if (current !== candidate) {
                    candidate = current;
                    candidateAt = performance.now();
                    continue;
                }
                if (candidateAt && performance.now() - candidateAt >= P.settle) return current;
            }
            // Última leitura só é aceita se repetir a mesma posição após pequena pausa.
            const first = curOrder().indexOf(el);
            await sleep(Math.min(180, P.settle));
            const second = curOrder().indexOf(el);
            return first >= 0 && first === second ? second : from;
        }

        // O sorter só move uma posição por gesto. Saltos longos podem ser ignorados pelo drag do site.
        async function moveTo(el, target) {
            const initialFrom = curOrder().indexOf(el);
            if (initialFrom < 0) return -1;
            if (initialFrom === target) return initialFrom;
            for (let tryN = 0; tryN < 3; tryN++) {
                const ord = curOrder();
                const from = ord.indexOf(el);
                if (from < 0) return -1;
                if (from === target) return from;
                const lvl = Math.min(2, tryN + paceLevel), P = PACE[lvl];

                el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
                // Pausa antes do gesto para o layout/miniatura assentarem.
                await sleep(180 + tryN * 160);
                const refreshed = curOrder();
                const actualFrom = refreshed.indexOf(el);
                if (actualFrom < 0) return -1;
                if (actualFrom === target) return actualFrom;
                const actualDir = target < actualFrom ? -1 : 1;
                const to = actualFrom + actualDir;
                if (!refreshed[to]) return -1;
                const me = el.getBoundingClientRect();
                const tg = refreshed[to].getBoundingClientRect();
                const dx = (tg.left + tg.width / 2) - (me.left + me.width / 2) + actualDir * 8;
                const gestureStarted = performance.now();
                await dragBy(el, dx, P);
                const now = await waitMoved(el, actualFrom, P);
                const responseMs = performance.now() - gestureStarted;
                if (now === to) {
                    // Se o Ink confirma, mas demora perto do limite, mantém um ritmo
                    // mais cauteloso; a aceleração só ocorre com respostas consistentemente rápidas.
                    if (responseMs > P.wait * 0.65 && paceLevel < 2) {
                        paceLevel = Math.min(2, Math.max(paceLevel, lvl) + 1);
                        paceSuccesses = 0;
                        console.info(`[Ink] resposta lenta (${Math.round(responseMs)} ms); ritmo: ${PACE[paceLevel].name}`);
                    } else if (lvl > paceLevel) {
                        // A tentativa precisou de um ritmo mais lento: mantém esse nível por ora.
                        paceLevel = lvl;
                        paceSuccesses = 0;
                    } else {
                        paceSuccesses++;
                        // Depois de 12 gestos confirmados, testa um nível mais rápido.
                        // Se o Ink não acompanhar, a próxima tentativa volta a desacelerar.
                        if (paceSuccesses >= 12 && paceLevel > 0) {
                            paceLevel--;
                            paceSuccesses = 0;
                            console.info(`[Ink] ritmo adaptativo: ${PACE[paceLevel].name}`);
                        }
                    }
                    return now;
                }
                if (now >= 0 && now !== actualFrom) {
                    // Houve movimento, mas não caiu na casa esperada: recalcula a posição no próximo ciclo.
                    await sleep(700 + tryN * 500);
                    return now;
                }
                // O gesto não foi confirmado: zera a sequência e tenta no próximo nível mais lento.
                paceSuccesses = 0;
                await sleep(700 + tryN * 500);
            }
            const finalIndex = curOrder().indexOf(el);
            console.warn('[Ink] arraste não confirmado; alvo', target + 1, 'posição atual', finalIndex + 1);
            if (finalIndex === target) return finalIndex;
            return finalIndex >= 0 && finalIndex !== initialFrom ? finalIndex : -1;
        }

        let stopAsked = false, working = false, undoOrder = null;
        const clearPreview = () => $$('.ink-prev').forEach(e => e.remove());

        // põe a bolha na posição i (pode precisar de mais de um arraste)
        async function place(el, i) {
            const maxMoves = Math.max(60, getTiles().length * 2);
            for (let guard = 0; guard < maxMoves; guard++) {
                if (stopAsked) return false;
                if (curOrder().indexOf(el) === i) return true;
                if (await moveTo(el, i) < 0) return false;
            }
            return curOrder().indexOf(el) === i;
        }

        async function reorder(sorted, onStep) {
            // pointer capture com ponteiro sintético dá erro; engole só durante o arraste
            const oSet = Element.prototype.setPointerCapture, oRel = Element.prototype.releasePointerCapture;
            Element.prototype.setPointerCapture = function (id) { try { return oSet.call(this, id); } catch (e) { } };
            Element.prototype.releasePointerCapture = function (id) { try { return oRel.call(this, id); } catch (e) { } };
            try {
                // 4.13.9: menos arrastes. Deixa parada a maior sequência que já está na ordem certa
                // e só move as outras (antes: até 1 arraste por posição, mesmo sem precisar)
                const seq = curOrder().map(e => sorted.indexOf(e)), n = seq.length;
                const len = new Array(n).fill(1), prev = new Array(n).fill(-1);
                for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) if (seq[b] < seq[a] && len[b] + 1 > len[a]) { len[a] = len[b] + 1; prev[a] = b; }
                let end = 0; for (let a = 1; a < n; a++) if (len[a] > len[end]) end = a;
                const stay = new Set();
                for (let a = end; a >= 0; a = prev[a]) stay.add(seq[a]);
                const todo = sorted.map((_, k) => k).filter(k => !stay.has(k));
                for (let c = 0; c < todo.length; c++) {
                    const k = todo[c], el = sorted[k];
                    if (stopAsked) return false;
                    const ord = curOrder(), from = ord.indexOf(el);
                    let want = 0;
                    if (k > 0) { const pi = ord.indexOf(sorted[k - 1]); want = from < pi ? pi : pi + 1; }
                    if (onStep) onStep(c + 1, todo.length);
                    if (!await place(el, want)) break;
                }
                if (curOrder().every((e, i) => e === sorted[i])) return true;
                // garantia: se algo saiu diferente, arruma posição por posição como antes
                for (let i = 0; i < sorted.length; i++) {
                    const el = sorted[i];
                    if (stopAsked) return false;
                    if (!await place(el, i)) return false;
                }
                return curOrder().every((e, i) => e === sorted[i]);
            } finally {
                Element.prototype.setPointerCapture = oSet;
                Element.prototype.releasePointerCapture = oRel;
            }
        }

        // Snapshot estável das miniaturas para permitir voltar ao arranjo anterior da página.
        function tileKey(tile) {
            const th = tile.querySelector('.bz-order__thumb') || tile.firstElementChild;
            if (!th) return '';
            let cs = {}; try { cs = getComputedStyle(th); } catch (e) { }
            const img = th.style.backgroundImage || cs.backgroundImage || '';
            const pos = th.style.backgroundPosition || cs.backgroundPosition || '';
            const size = th.style.backgroundSize || cs.backgroundSize || '';
            const src = th.querySelector('img')?.getAttribute('src') || '';
            if ((img && img !== 'none') || src) return [img, pos, size, src].join('|');
            return [tile.getAttribute('aria-label') || '', txt(tile).slice(0, 80)].join('|');
        }
        function snapshot() { return curOrder().map(tileKey); }
        function inspect(mode) {
            const tiles = getTiles();
            if (tiles.length < 2) return { total: tiles.length, moves: 0, order: curOrder(), current: curOrder() };
            let pts = [], fail = false;
            for (const el of tiles) { const bx = boxOf(el); if (!bx) { fail = true; break; } pts.push({ el, bx }); }
            if (fail) {
                const cur = curOrder(), ov = overlayBoxes(cur.length);
                if (!ov) return null;
                pts = cur.map((el, i) => ({ el, bx: ov[i + 1] }));
            }
            const current = curOrder(), order = orderBoxes(pts, mode);
            const seq = current.map(el => order.indexOf(el));
            const dp = new Array(seq.length).fill(1);
            let lis = 0;
            for (let i = 0; i < seq.length; i++) {
                for (let j = 0; j < i; j++) if (seq[j] < seq[i]) dp[i] = Math.max(dp[i], dp[j] + 1);
                lis = Math.max(lis, dp[i]);
            }
            return { total: tiles.length, moves: Math.max(0, tiles.length - lis), order, current };
        }
        function verifyOrder(mode) {
            const result = inspect(mode);
            if (!result || !Array.isArray(result.order) || !Array.isArray(result.current)) return false;
            return result.current.length === result.order.length && result.current.every((el, i) => el === result.order[i]);
        }
        async function restoreSnapshot(keys, say) {
            const tiles = getTiles();
            if (!Array.isArray(keys) || keys.length !== tiles.length) return false;
            const buckets = new Map();
            for (const tile of tiles) { const k = tileKey(tile); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(tile); }
            const desired = [];
            for (const k of keys) {
                const a = buckets.get(k);
                if (!a || !a.length) return false;
                desired.push(a.shift());
            }
            if (working) return false;
            working = true; stopAsked = false; clearPreview();
            try { return await reorder(desired, (n, t) => say && say(`↶ Restaurando ${n}/${t}`)); }
            finally { working = false; }
        }

        async function run(mode, say, preview) {
            const tiles = getTiles();
            if (tiles.length < 2) { say(tiles.length ? '⚠ Só 1 balão, nada pra ordenar' : '⚠ Não achei os balões nesta tela'); return tiles.length === 1; }

            // plano A: recorte da miniatura
            let pts = [], failA = '';
            for (let i = 0; i < tiles.length; i++) {
                const bx = boxOf(tiles[i]);
                if (!bx) { failA = `bolha ${i + 1}: ${lastWhy}`; console.warn('[Ink] bolha', i + 1, lastWhy, tiles[i].outerHTML.slice(0, 400)); pts = null; break; }
                pts.push({ el: tiles[i], bx });
            }

            // plano B: caixas numeradas sobre a página (número = posição atual da bolha na fileira)
            if (!pts) {
                const cur = curOrder();
                const ov = overlayBoxes(cur.length);
                if (!ov) { say(`⚠ Não li a posição das bolhas (${failA}; ${lastWhy})`); return; }
                pts = cur.map((el, i) => ({ el, bx: ov[i + 1] }));
                console.info('[Ink] usei as caixas numeradas da página (plano B)');
            }

            const sorted = orderBoxes(pts, mode);
            if (preview) { showPreview(sorted, say); return; }
            const lbl = e => (e.getAttribute('aria-label') || '?').replace(/\D+/g, '');
            console.info('[Ink] ordem atual:', curOrder().map(lbl).join(','), '→ alvo:', sorted.map(lbl).join(','));
            if (curOrder().every((e, i) => e === sorted[i])) { say(`✓ Já estava na ordem certa (${mode === 'manga' ? 'mangá' : 'HQ'})`); return true; }
            say('⏳ Arrumando…');
            undoOrder = curOrder();
            const ok = await reorder(sorted, (n, t) => say(`⏳ Movendo ${n} de ${t} · as outras ${tiles.length - t} já estão no lugar`));
            if (stopAsked) say('⏹ Parado. Toque em Desfazer para voltar à ordem anterior.');
            else if (ok) say(`✓ ${tiles.length} balões arrumados (${mode === 'manga' ? 'mangá' : 'HQ'}). Confira e toque em Salvar.`);
            else say('⚠ Não consegui arrastar tudo. Confira os números antes de Salvar.');
            return ok && !stopAsked;
        }

        // mostra, ao lado de cada número atual, o número que a bolha vai receber (não move nada)
        function showPreview(sorted, say) {
            const cur = curOrder(), ov = overlayBoxes(cur.length);
            if (!ov) { say('⚠ Não achei os números na página para mostrar a prévia'); return; }
            cur.forEach((el, i) => {
                const b = ov[i + 1], d = document.createElement('div');
                d.className = 'ink-prev';
                d.textContent = '→' + (sorted.indexOf(el) + 1);
                d.style.cssText = `position:fixed;left:${(b.l + b.r) / 2}px;top:${b.t}px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#1565c0;color:#fff;border-radius:8px;padding:1px 5px;font:700 12px sans-serif;`;
                document.body.appendChild(d);
            });
            say('👁 Prévia em azul (nada foi movido). Toque em Prévia de novo para esconder.');
        }

        async function undo(say) {
            const back = undoOrder;
            if (!back) { say('Nada para desfazer'); return; }
            const now = curOrder();
            if (back.length !== now.length || !back.every(e => now.includes(e))) { undoOrder = null; say('⚠ As bolhas mudaram, não dá para desfazer. Use Cancelar.'); return; }
            say('⏳ Desfazendo…');
            const ok = await reorder(back, (n, t) => say(`⏳ Desfazendo: posição ${n} de ${t}…`));
            if (ok) { undoOrder = null; say('↶ Ordem anterior de volta'); }
            else say('⚠ Não terminei de desfazer. Toque de novo ou use Cancelar.');
        }

        function modalVisible(modal = findModal()) {
            if (!modal || !modal.isConnected || modal.hidden || modal.getAttribute('aria-hidden') === 'true') return false;
            const r = modal.getBoundingClientRect();
            if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
            for (let p = modal; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (e) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        }

        function injectUI() {
            const modal = findModal();
            if (!modal || !modalVisible(modal) || modal.querySelector('#ink-auto-row')) return;
            const row = document.createElement('div');
            row.id = 'ink-auto-row';
            row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;align-items:center;';
            const css = 'color:#fff;border:none;border-radius:10px;padding:9px 14px;font-weight:700;cursor:pointer;font-size:13px;font-family:inherit;';
            const btn = document.createElement('button');
            const tog = document.createElement('button');
            const msg = document.createElement('div');
            btn.type = tog.type = 'button';
            btn.style.cssText = css + 'flex:1;';
            tog.style.cssText = css + 'background:rgba(255,255,255,.14);';
            msg.style.cssText = 'flex:1 1 100%;font-size:12.5px;line-height:1.35;color:#a9d2ff;min-height:0;';
            tog.textContent = '⇄';
            tog.title = 'Trocar entre HQ (← →) e Mangá (→ ←)';
            const say = t => { msg.textContent = t; setStatus(t); };
            const paint = () => { btn.textContent = cfg.manga ? '↔ Auto Mangá (→ ←)' : '↔ Auto HQ (← →)'; btn.style.background = cfg.manga ? '#e8573f' : '#ff69b4'; };
            paint();
            tog.onclick = e => { e.preventDefault(); cfg.manga = !cfg.manga; saveCfg(); workSave(); paint(); refreshPanel(); };
            const mk = (label, title) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.style.cssText = css + 'flex:1;background:rgba(255,255,255,.14);'; return b; };
            const prev = mk('👁 Prévia', 'Mostra a nova ordem sem mover nada');
            const und = mk('↶ Desfazer', 'Volta à ordem de antes do último Auto');
            const halt = mk('⏹ Parar', 'Interrompe o arraste');
            halt.hidden = true;
            // só uma operação por vez
            const job = async fn => {
                if (working) return;
                await SmartOrganizer.run('sorter', async () => {
                    if (working) return;
                    working = true; stopAsked = false; clearPreview();
                    [btn, tog, prev, und].forEach(b => b.disabled = true);
                    halt.hidden = false;
                    try { await fn(); } catch (err) { say('⚠ ' + (err.message || err)); }
                    finally {
                        working = false; stopAsked = false;
                        [btn, tog, prev, und].forEach(b => b.disabled = false);
                        halt.hidden = true;
                        paint();
                    }
                });
            };
            const mode = () => cfg.manga ? 'manga' : 'hq';
            btn.onclick = e => { e.preventDefault(); job(() => { btn.textContent = '⏳ Arrumando…'; return run(mode(), say); }); };
            prev.onclick = e => { e.preventDefault(); if ($$('.ink-prev').length) { clearPreview(); say(''); } else job(() => run(mode(), say, true)); };
            und.onclick = e => { e.preventDefault(); job(() => undo(say)); };
            halt.onclick = e => { e.preventDefault(); stopAsked = true; say('⏹ Parando…'); };
            tog.addEventListener('click', clearPreview);
            const extra = document.createElement('div');
            extra.style.cssText = 'display:flex;gap:8px;flex:1 1 100%;';
            extra.append(prev, und, halt);
            row.append(btn, tog, extra, msg);
            const hint = $$('p,div,span', modal).find(e => e.childElementCount === 0 && /arraste pra mudar/i.test(e.textContent || ''));
            const re = $$('button', modal).find(b => /^reescanear$/i.test(txt(b)));
            if (hint) hint.insertAdjacentElement('afterend', row);
            else if (re && re.parentElement) re.parentElement.insertAdjacentElement('afterend', row);
            else modal.prepend(row);
        }

        function start() {
            if (SAFE) return;
            setInterval(() => {
                const modal = findModal();
                isOpen = modalVisible(modal);
                if (isOpen) injectUI();
                else { clearPreview(); undoOrder = null; }
            }, isPerf() ? 1200 : 700);
        }

        // usado pelo modo "Preparar capítulo"
        async function arrange(mode, say) {
            if (working) return false;
            working = true; stopAsked = false; clearPreview();
            try { return await run(mode, say) === true; }
            finally { working = false; }
        }
        const halt = () => { if (working) stopAsked = true; };

        return { start, findModal, getTiles, arrange, inspect, verifyOrder, snapshot, restoreSnapshot, halt, get isOpen() { return isOpen; } };
    })();

    /* ================================================================== *
     *  6b. PREPARAR CAPÍTULO: arruma e salva as bolhas página por página
     *  4.13.2: esperas fixas menores (o que ainda espera, espera só até o site responder)
     *  4.13.3: o painel não pula durante o preparo (caixas de texto com altura fixa,
     *          a linha "Continuar" guarda o lugar e o detalhe de cada posição vai só no status do topo)
     *  4.13.4: ainda mais rápido: consulta o site com mais frequência, esperas menores
     *          ao trocar de página, ao carregar as bolhas e ao fechar a tela de arrumar
     *  4.16.1: espera a linha vermelha de varredura do site terminar antes de continuar a página
     * ================================================================== */
    const Prep = (() => {
        let on = false, resumingRead = false, stText = '', progressTimer = 0, runStarted = 0, activePage = 0, lastSummary = null;
        let runtime = { total: 0, done: 0, times: [], simulated: false };
        // O contador pode aparecer como "1/6 · 7/38", "7/38", "Página 7 de 38"
        // ou dentro do texto/aria-label de um controle composto do leitor.
        const RX = /^(?:(\d+)\s*\/\s*(\d+)\s*[·•|–—-]\s*)?(?:(?:p(?:á|a)g(?:ina)?|page)\.?\s*:?\s*)?(\d+)\s*(?:\/|de)\s*(\d+)(?:\s*(?:p(?:á|a)g(?:ina)?s?|pages?))?$/i;
        const STOP = new Error('parado'), TINTA = new Error('tintas');
        const check = () => { if (!on && !resumingRead) throw STOP; };
        const visible = e => {
            if (!e || !e.isConnected || e.hidden) return false;
            const r = e.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth)) return false;
            for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (x) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        };
        const mine = e => !!(e && e.closest && e.closest('#ink-panel,#ink-news,#ink-auto-row,[data-ink-freeze]'));

        // Estado do congelamento da barra. O contador precisa ser localizado ANTES
        // de congelarmos os controles; a barra pode estar recolhida (opacity: 0), mas
        // continuar presente no DOM e ter texto/aria-label acessível.
        let ghost = null, frozenBar = null, freezeTimer = 0, snap = null;
        const frozenStyles = new Map();

        let ctrEl = null, lastCounterSearch = 0, counterSearchCache = null;
        let lastCounterDiagnostic = 'busca ainda não executada';
        const parseCounter = raw => {
            const value = String(raw || '').replace(/\s+/g, ' ').trim();
            if (!value || value.length > 180) return null;
            let m = RX.exec(value);
            if (m) {
                const p = Number(m[3]), pt = Number(m[4]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: m[1] ? Number(m[1]) : null, bt: m[2] ? Number(m[2]) : null, p, pt };
            }
            // Quando há contador de balões e contador de páginas, o último par é o das páginas.
            const pairs = [...value.matchAll(/(\d+)\s*\/\s*(\d+)/g)];
            if (pairs.length) {
                const q = pairs[pairs.length - 1];
                const p = Number(q[1]), pt = Number(q[2]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: pairs.length > 1 ? Number(pairs[0][1]) : null, bt: pairs.length > 1 ? Number(pairs[0][2]) : null, p, pt };
            }
            m = /(?:p(?:á|a)g(?:ina)?\.?\s*)?(\d+)\s+de\s+(\d+)(?:\s*p(?:á|a)g(?:ina)?s?)?/i.exec(value);
            if (m) {
                const p = Number(m[1]), pt = Number(m[2]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: null, bt: null, p, pt };
            }
            return null;
        };
        const hasLayout = e => {
            if (!e || !e.isConnected || e.hidden) return false;
            const r = e.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)) return false;
            for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (x) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
            }
            return true;
        };
        const readCounterElement = e => {
            if (!e || !e.isConnected) return null;
            const attrs = ['aria-label', 'title', 'data-page', 'data-current-page', 'data-page-number', 'data-total-pages'];
            const texts = [txt(e)];
            for (const name of attrs) { const v = e.getAttribute && e.getAttribute(name); if (v) texts.push(v); }
            if ('value' in e && e.value != null && String(e.value).trim()) texts.push(String(e.value));

            const now = e.getAttribute && (e.getAttribute('aria-valuenow') || e.getAttribute('data-current-page'));
            const max = e.getAttribute && (e.getAttribute('aria-valuemax') || e.getAttribute('data-total-pages'));
            const minRaw = e.getAttribute && (e.getAttribute('aria-valuemin') || e.getAttribute('min'));
            const tag = `${e.id || ''} ${typeof e.className === 'string' ? e.className : ''} ${e.getAttribute('aria-label') || ''} ${e.title || ''}`;
            const pageSignal = /(page|p[aá]g|pagination|contador|counter|leitor|reader)/i.test(tag);
            if (now != null && max != null && (pageSignal || e.hasAttribute('data-page') || e.hasAttribute('data-page-number') || e.hasAttribute('data-total-pages'))) {
                let current = Number(now), total = Number(max);
                const min = minRaw == null ? 1 : Number(minRaw);
                if (Number.isFinite(current) && Number.isFinite(total) && Number.isFinite(min) && total >= current && total > 1) {
                    if (min === 0) { current += 1; total += 1; }
                    if (Number.isInteger(current) && Number.isInteger(total) && current >= 1 && total >= current && total <= 100000)
                        return { b: null, bt: null, p: current, pt: total };
                }
            }
            // Slider nativo só é convertido quando o próprio controle identifica páginas.
            if (String(e.type || '').toLowerCase() === 'range' && pageSignal) {
                const value = Number(e.value), min = Number(e.min || 0), maxValue = Number(e.max);
                if (Number.isFinite(value) && Number.isFinite(min) && Number.isFinite(maxValue) && maxValue > min) {
                    const p = Math.round(value - min + 1), pt = Math.round(maxValue - min + 1);
                    if (p >= 1 && pt >= p && pt <= 100000) return { b: null, bt: null, p, pt };
                }
            }
            for (const t of texts) { const c = parseCounter(t); if (c) return c; }
            return null;
        };
        const readerContext = e => {
            for (let p = e, depth = 0; p && p !== document.body && depth < 8; p = p.parentElement, depth++) {
                const cls = typeof p.className === 'string' ? p.className : '';
                const sig = `${p.id || ''} ${cls} ${p.getAttribute('role') || ''} ${p.getAttribute('aria-label') || ''} ${p.title || ''}`;
                if (/(reader|leitor|control|toolbar|page|pagination|counter|progress|navigation|navega|barra)/i.test(sig)) return true;
                if (p.querySelector && p.querySelector('input[type="range"],[role="slider"]')) return true;
                const buttons = p.querySelectorAll ? p.querySelectorAll('button,[role="button"]') : [];
                if (buttons.length >= 1 && buttons.length <= 10) return true;
            }
            return false;
        };
        function findCounterElement() {
            const candidates = new Map();
            const add = (e, source = '') => {
                if (!e || mine(e) || candidates.has(e)) return;
                const value = readCounterElement(e);
                if (!value) return;
                const layout = hasLayout(e), visibleNow = visible(e), context = readerContext(e);
                const r = e.getBoundingClientRect ? e.getBoundingClientRect() : null;
                const slider = e.matches && e.matches('input[type="range"],[role="slider"]');
                const tag = `${e.id || ''} ${typeof e.className === 'string' ? e.className : ''} ${e.getAttribute('aria-label') || ''} ${e.title || ''}`;
                const explicit = /(page|p[aá]g|pagination|counter|contador)/i.test(tag) || e.hasAttribute('data-current-page') || e.hasAttribute('data-page-number');
                // Texto de capítulo só entra se for pequeno/visível ou pertencer ao leitor.
                if (!context && !explicit && !slider && !(visibleNow && r && r.width <= 260 && r.height <= 72)) return;
                let score = (visibleNow ? 35 : 0) + (layout ? 15 : 0) + (context ? 50 : 0) + (explicit ? 65 : 0) + (slider ? 25 : 0);
                if (e.childElementCount === 0) score += 10;
                if (r && r.width <= 220 && r.height <= 70) score += 8;
                if (txt(e).length > 90) score -= 25;
                if (value.b != null) score += 5;
                candidates.set(e, { value, score, source });
            };

            // Seletores explícitos: prioriza sliders e atributos acessíveis do controlador.
            for (const e of $$('input[type="range"],[role="slider"],[data-current-page],[data-page-number],[aria-valuenow],[aria-label*="página" i],[aria-label*="page" i],[title*="página" i],[title*="page" i]')) {
                add(e, 'atributo/slider');
                if (e.parentElement) add(e.parentElement, 'pai do controle');
            }
            // Nós pequenos podem conter o contador combinado, inclusive com vários botões no pai.
            for (const e of $$('body *')) {
                if (e.childElementCount <= 4 || e.hasAttribute('aria-label') || e.hasAttribute('title') ||
                    e.hasAttribute('data-current-page') || e.hasAttribute('data-page-number')) add(e, 'texto');
            }
            try {
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    if (!parseCounter(node.nodeValue)) continue;
                    add(node.parentElement, 'texto direto');
                }
            } catch (e) { }

            let best = null, bestItem = null;
            for (const [el, item] of candidates) {
                if (!bestItem || item.score > bestItem.score) { best = el; bestItem = item; }
            }
            if (bestItem) {
                const c = bestItem.value;
                const tag = best.id || (typeof best.className === 'string' ? best.className.split(/\s+/).slice(0, 2).join('.') : best.tagName);
                lastCounterDiagnostic = `encontrado ${tag || best.tagName}: ${c.p}/${c.pt} (fonte: ${bestItem.source}, pontuação ${bestItem.score})`;
            }
            return best;
        }
        function counterDiagnostics() {
            const bits = [];
            try {
                const selectors = ['input[type="range"]', '[role="slider"]', '[data-current-page]', '[data-page-number]', '[aria-valuenow]', '[aria-label*="page" i]', '[aria-label*="página" i]'];
                const seen = new Set();
                for (const sel of selectors) for (const e of $$(sel).slice(0, 8)) {
                    if (seen.has(e) || mine(e)) continue;
                    seen.add(e);
                    const r = e.getBoundingClientRect();
                    const label = `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className ? '.' + e.className.toString().trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
                    const meta = [e.getAttribute('aria-label'), e.title, e.value, e.getAttribute('aria-valuenow'), e.getAttribute('aria-valuemax')].filter(Boolean).join('/').slice(0, 70);
                    bits.push(`${label} [${Math.round(r.width)}x${Math.round(r.height)}, ${visible(e) ? 'visível' : hasLayout(e) ? 'recolhido' : 'oculto'}] ${meta}`);
                    if (bits.length >= 10) break;
                }
            } catch (e) { }
            return bits.length ? bits.join(' | ') : 'nenhum slider/atributo de página exposto no DOM';
        }
        function counter() {
            const now = Date.now();
            const cached = readCounterElement(ctrEl);
            if (cached && ctrEl && ctrEl.isConnected && now - lastCounterSearch < 1400) {
                counterSearchCache = cached;
                return cached;
            }
            // Revalida periodicamente para acompanhar barras recriadas sem varrer o DOM
            // em cada iteração do waitFor. Mesmo sem candidato, busca no máximo a cada 450 ms.
            if (now - lastCounterSearch < 800) return cached || null;
            lastCounterSearch = now;
            const found = findCounterElement();
            const value = readCounterElement(found);
            if (found && value) {
                ctrEl = found;
                counterSearchCache = value;
                return value;
            }
            if (cached && ctrEl && ctrEl.isConnected) {
                counterSearchCache = cached;
                return cached;
            }
            ctrEl = null;
            counterSearchCache = null;
            lastCounterDiagnostic = `não encontrado; elementos de controle: ${counterDiagnostics()}`;
            return null;
        }
        function wakeReaderControls() {
            // Percorre pontos seguros do leitor para revelar barras por hover sem clicar/avançar.
            const points = [[0.5, 0.5], [0.5, 0.82], [0.92, 0.5], [0.08, 0.5]];
            for (const [fx, fy] of points) {
                try {
                    const x = Math.max(1, Math.min(innerWidth - 2, innerWidth * fx));
                    const y = Math.max(1, Math.min(innerHeight - 2, innerHeight * fy));
                    const target = document.elementFromPoint(x, y) || document.body;
                    const common = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window };
                    if (window.PointerEvent) target.dispatchEvent(new PointerEvent('pointermove', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }));
                    target.dispatchEvent(new MouseEvent('mousemove', common));
                } catch (e) { }
            }
        }
        // 4.13.8: a barra de páginas do site (ex.: 109/178) fica parada enquanto o preparo roda.
        // Põe uma cópia parada por cima e esconde a original (que continua no lugar e continua sendo lida pelo script).
        // 4.13.15: avisa quando o site mostra "as Tintas de hoje já caíram" (só olha o que aparece DEPOIS de começar)
        const RX_TINTA = /tintas?\s+de\s+hoje\s+j[aá]\s+ca[ií]ram/i;
        let tintaOut = false, tintaObs = null;
        function watchTinta() {
            stopTinta(); tintaOut = false;
            try {
                tintaObs = new MutationObserver(ms => {
                    for (const m of ms) {
                        const nodes = m.type === 'characterData' ? [m.target] : m.addedNodes;
                        for (const n of nodes) {
                            const t = n.nodeType === 1 ? n.textContent : n.nodeType === 3 ? n.nodeValue : '';
                            if (!t || t.length > 600 || !RX_TINTA.test(t)) continue;
                            const el = n.nodeType === 1 ? n : n.parentElement;
                            if (el && mine(el)) continue;
                            tintaOut = true;
                        }
                    }
                });
                tintaObs.observe(document.body, { childList: true, subtree: true, characterData: true });
            } catch (e) { }
        }
        function stopTinta() { if (tintaObs) { try { tintaObs.disconnect(); } catch (e) { } tintaObs = null; } }

        let warned = false;
        function findBar() {
            if (!ctrEl || !ctrEl.isConnected) counter();
            const c = ctrEl;
            if (!c || !c.isConnected) return null;
            const cw = c.getBoundingClientRect().width || 1;
            // 4.13.14: sobe pelos pais e fica com o MAIOR que ainda é só a faixa da barra
            // (baixa, mais larga que o contador, com poucos botões); o contador sozinho é o plano B
            let e = c, best = null;
            for (let i = 0; i < 8 && e.parentElement && e.parentElement !== document.body; i++) {
                e = e.parentElement;
                if (mine(e)) break;
                const r = e.getBoundingClientRect();
                if (r.height > 90) break;
                if ($$('button,[role=button]', e).filter(visible).length > 2) break;
                if (r.width >= cw * 4 || e.querySelector('input[type=range],[role=slider]')) best = e;
            }
            if (!best) {
                best = c.parentElement && c.parentElement !== document.body ? c.parentElement : c;
                if (!warned) { warned = true; console.warn('[Ink] não achei a faixa da barra de páginas; congelando só o contador', c.outerHTML.slice(0, 200)); }
            }
            return best;
        }
        function placeGhost(bar) {
            // 4.13.13: a posição é gravada UMA vez (só refaz se a janela mudar de tamanho);
            // antes a cópia seguia a barra original e subia junto com ela
            if (snap && (snap.w !== innerWidth || snap.h !== innerHeight)) snap = null;
            if (!snap) { const b = bar.getBoundingClientRect(); snap = { left: b.left, top: b.top, width: b.width, height: b.height, w: innerWidth, h: innerHeight }; }
            const r = snap;
            const st = ghost.style;
            st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
            const g = ghost.getBoundingClientRect();     // se algum pai tiver transform, corrige o desvio
            if (Math.abs(g.left - r.left) > 0.5) st.left = (r.left - (g.left - r.left)) + 'px';
            if (Math.abs(g.top - r.top) > 0.5) st.top = (r.top - (g.top - r.top)) + 'px';
            if (!frozenStyles.has(bar)) {
                frozenStyles.set(bar, {
                    opacity: [bar.style.getPropertyValue('opacity'), bar.style.getPropertyPriority('opacity')],
                    pointerEvents: [bar.style.getPropertyValue('pointer-events'), bar.style.getPropertyPriority('pointer-events')]
                });
            }
            if (bar.style.opacity !== '0') bar.style.setProperty('opacity', '0');
            if (bar.style.pointerEvents !== 'none') bar.style.setProperty('pointer-events', 'none');
        }
        function createGhost(bar) {
            if (ghost) ghost.remove();
            snap = null; // nova instância da barra pode ocupar outra posição/tamanho
            ghost = bar.cloneNode(true);
            // cloneNode não copia o valor atual de campos (barra deslizante): copia na mão.
            const oi = bar.querySelectorAll('input'), ci = ghost.querySelectorAll('input');
            oi.forEach((n, k) => { try { if (ci[k]) ci[k].value = n.value; } catch (x) { } });
            if (bar.matches('input')) { try { ghost.value = bar.value; } catch (x) { } }
            ghost.setAttribute('data-ink-freeze', '1');
            ghost.setAttribute('aria-hidden', 'true');
            ghost.removeAttribute('id');
            ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
            ghost.querySelectorAll('input,button,a,[tabindex]').forEach(n => n.setAttribute('tabindex', '-1'));
            Object.assign(ghost.style, { position: 'fixed', margin: '0', pointerEvents: 'none', zIndex: '2147481000', transform: 'none', transition: 'none', animation: 'none', opacity: '1', visibility: 'visible', right: 'auto', bottom: 'auto' });
            if (bar.parentElement) bar.parentElement.insertBefore(ghost, bar.nextSibling);
            frozenBar = { el: bar };
        }
        function freezeTick() {
            if (!on) { unfreezeBar(); return; }
            const bar = findBar();
            if (!bar || !bar.parentElement) return;
            // Se o framework recriar a barra, registra a nova instância e mantém todas as
            // anteriores no mapa para restaurar seus estilos caso sejam reinseridas no DOM.
            if (!ghost || !ghost.isConnected || !frozenBar || frozenBar.el !== bar) createGhost(bar);
            else if (ghost.parentElement !== bar.parentElement) bar.parentElement.insertBefore(ghost, bar.nextSibling);
            placeGhost(bar);
        }
        function freezeBar() { unfreezeBar(); freezeTimer = setInterval(freezeTick, 180); freezeTick(); }
        function unfreezeBar() {
            if (freezeTimer) { clearInterval(freezeTimer); freezeTimer = 0; }
            for (const [el, saved] of frozenStyles) {
                try {
                    if (saved.opacity[0]) el.style.setProperty('opacity', saved.opacity[0], saved.opacity[1]);
                    else el.style.removeProperty('opacity');
                    if (saved.pointerEvents[0]) el.style.setProperty('pointer-events', saved.pointerEvents[0], saved.pointerEvents[1]);
                    else el.style.removeProperty('pointer-events');
                } catch (e) { }
            }
            frozenStyles.clear();
            if (ghost) ghost.remove();
            ghost = frozenBar = snap = null;
        }

        async function waitFor(fn, ms) {
            const t0 = Date.now();
            for (;;) {
                check();
                while (document.hidden) { await sleep(500); check(); }
                const v = fn();
                if (v) return v;
                if (Date.now() - t0 >= ms) return null;
                await sleep(16);
            }
        }

        /* 4.16.1: linha vermelha de varredura que o site passa sobre a página quando o Bubble Zoom liga.
           Enquanto ela anda, os balões ainda não estão prontos. Reconhece a linha pelo formato (fina, larga,
           avermelhada) e só conta se ela se MOVEU (assim uma barra vermelha parada do site não trava a espera). */
        const scanTops = new WeakMap();
        let scanCandidates = [], scanCandidatesAt = 0;
        function scanLine() {
            let found = false;
            const now = Date.now();
            // A lista de possíveis linhas é reconstruída a cada 1,2 s, não a cada consulta.
            // Linhas animadas continuam sendo verificadas nos elementos em cache.
            if (!scanCandidates.length || now - scanCandidatesAt >= 1200 || !scanCandidates.some(e => e.isConnected)) {
                const targeted = $$('[style*="background"],[class*="scan"],[class*="progress"],[class*="line"],[class*="zoom"]', document.body);
                const common = $$('div,span,i', document.body);
                scanCandidates = [...new Set([...targeted, ...common])];
                scanCandidatesAt = now;
            }
            for (const e of scanCandidates) {
                if (!e.isConnected || e.childElementCount > 2 || mine(e)) continue;
                const r = e.getBoundingClientRect();
                if (r.height < 1 || r.height > 8 || r.width < innerWidth * 0.15 || r.bottom < 0 || r.top > innerHeight) continue;
                let cs; try { cs = getComputedStyle(e); } catch (x) { continue; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.1) continue;
                const col = (cs.backgroundColor || '') + ' ' + (cs.backgroundImage || '');
                let red = false;
                for (const m of col.matchAll(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/g)) {
                    const a = m[4] == null ? 1 : parseFloat(m[4]);
                    if (a >= 0.3 && +m[1] >= 170 && +m[2] <= 140 && +m[3] <= 130) { red = true; break; }
                }
                if (!red) continue;
                const prev = scanTops.get(e);
                scanTops.set(e, r.top);
                if (prev == null || Math.abs(prev - r.top) > 0.5) found = true;
            }
            return found;
        }
        // Espera a página estabilizar. A engrenagem é verificada separadamente depois;
        // não encontrar o botão de organizar nunca é interpretado como página vazia.
        async function waitScan(page) {
            const t0 = Date.now();
            let seenScan = false, lastScanAt = 0, nextScanCheck = 0;
            let lastSig = '', stableAt = 0, lastValue = null;
            for (;;) {
                check();
                while (document.hidden) { await sleep(400); check(); }

                const now = Date.now(), elapsed = now - t0;
                const x = counter();
                const ok = !!x && x.p === page;
                const sig = ok ? `${x.p}|${x.pt}|${x.b == null ? '-' : x.b}|${x.bt == null ? '-' : x.bt}` : '';
                if (sig && sig === lastSig) {
                    if (!stableAt) stableAt = now;
                } else {
                    lastSig = sig;
                    stableAt = 0;
                }
                if (ok) lastValue = x;

                // Varredura no DOM é limitada a duas consultas por segundo, sem varrer em cada ciclo.
                if (now >= nextScanCheck) {
                    nextScanCheck = now + 500;
                    if (scanLine()) { seenScan = true; lastScanAt = now; }
                }

                const counterStable = ok && stableAt && now - stableAt >= 750;
                const scanQuiet = !seenScan || now - lastScanAt >= 550;
                if (counterStable) {
                    if (cfg.prepScanAlt) return x;
                    if (seenScan && scanQuiet) return x;
                    if (!seenScan && elapsed >= 4200) return x;
                }

                if (!ok && elapsed >= 12000) {
                    lastCounterDiagnostic = `esperava página ${page}; última leitura: ${x ? `${x.p}/${x.pt}` : 'nenhum contador válido'}; controles: ${counterDiagnostics()}`;
                    throw new Error(`não confirmei o contador da página ${page}. ${lastCounterDiagnostic}`);
                }
                if (elapsed >= 24000) {
                    if (counterStable && (!seenScan || scanQuiet)) return lastValue || x;
                    lastCounterDiagnostic = `página ${page} não estabilizou/varredura não terminou; última leitura: ${x ? `${x.p}/${x.pt}` : 'nenhum contador válido'}; controles: ${counterDiagnostics()}`;
                    throw new Error(`a página ${page} não terminou de carregar. ${lastCounterDiagnostic}`);
                }
                await sleep(130);
            }
        }

        const zoomBtn = () => $$('button,[role=button]').find(b => !mine(b) && /bubble\s*zoom/i.test(`${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)}`));
        const zoomIsOn = () => { const b = zoomBtn(); return !!b && /desligar|desativar|off/i.test(`${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)}`); };
        async function setZoom(want) {
            if (zoomIsOn() === want) return;
            let b = zoomBtn();
            if (!b) {
                wakeReaderControls();
                b = await waitFor(zoomBtn, 2200);
            }
            if (!b) throw new Error('não achei o botão do Bubble Zoom. Mostre os controles da leitura e tente novamente.');
            b.click();
            if (!await waitFor(() => zoomIsOn() === want, 3500)) throw new Error('o Bubble Zoom não respondeu; confirme se os controles da leitura estão visíveis');
        }

        // Busca a engrenagem por rótulo acessível, ícone e posição relativa ao controle de zoom.
        let gearCache = null, gearSearchAt = 0;
        function gearBtn() {
            const now = performance.now();
            if (gearCache && hasLayout(gearCache) && now - gearSearchAt < 1100) return gearCache;
            if (now - gearSearchAt < 650) return null;
            gearSearchAt = now;
            gearCache = null;
            const buttons = $$('button,[role="button"]').filter(b => !mine(b) && hasLayout(b));
            const named = buttons.find(b => {
                const icon = b.querySelector('svg,[data-lucide],i');
                const signature = `${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)} ${icon ? (icon.getAttribute('class') || '') + ' ' + (icon.getAttribute('data-lucide') || '') : ''}`;
                return /arrumar.*bolha|ajustar.*bolha|editar.*bolha|organizar.*bolha|bolha.*(arrum|edit|organ)|bubble.*(edit|order)|gear|settings|cog|wrench/i.test(signature);
            });
            if (named) return (gearCache = named);

            for (const z of $$('body *')) {
                if (z.childElementCount || mine(z) || !/^\d+(?:[.,]\d+)?\s*[×x]$/.test(txt(z)) || !hasLayout(z)) continue;
                let box = z.parentElement;
                for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
                    if (mine(box)) break;
                    const bs = $$('button,[role="button"]', box).filter(b => !mine(b) && hasLayout(b));
                    if (bs.length >= 3 && bs.length <= 7) {
                        const usable = bs.filter(b => !/^(?:\+|−|-|mais|menos)$/i.test(txt(b)) && !/zoom/i.test(`${b.title || ''} ${b.getAttribute('aria-label') || ''}`));
                        if (usable.length) return (gearCache = usable[usable.length - 1]);
                    }
                }
            }
            return null;
        }

        // anda UMA página (dir = 1 próxima, -1 anterior), com o zoom desligado
        // 4.13.7: tenta trocar de página com o zoom ligado (sem ligar/desligar a cada página).
        // Se o site não trocar assim, aprende (zoomBad) e volta a desligar o zoom antes de trocar.
        let learned = {}, zoomBad = false;
        async function step(dir) {
            if (zoomBad || !zoomIsOn()) {
                await setZoom(false);
                return stepRun(dir, 1200);
            }
            try { return await stepRun(dir, 500); }
            catch (e) {
                if (e === STOP) throw e;
                zoomBad = true;
                await setZoom(false);
                return stepRun(dir, 1200);
            }
        }
        async function stepRun(dir, ms) {
            const from = await waitFor(counter, 4000);
            if (!from) throw new Error('não li o número da página');
            const fwd = cfg.manga ? MANGA : WEST, bwd = cfg.manga ? WEST : MANGA;
            const list = [...(dir > 0 ? fwd : bwd), 'PageDown', 'botao'].filter(n => dir > 0 || (n !== 'PageDown' && n !== 'botao'));
            if (learned[dir]) list.unshift(learned[dir]);
            for (const name of list) {
                check();
                try { if (!METHODS[name]()) continue; } catch (e) { continue; }
                const now = await waitFor(() => { const c = counter(); return c && c.p !== from.p ? c : null; }, ms);
                if (!now) continue;
                if (now.p === from.p + dir) { learned[dir] = name; return; }
                throw new Error(`a página pulou de ${from.p} para ${now.p}`);
            }
            throw new Error(`não consegui sair da página ${from.p}`);
        }
        async function goTo(target, say) {
            for (let n = 0; n < 600; n++) {
                const c = await waitFor(counter, 4000);
                if (!c) throw new Error('não li o número da página');
                if (c.p === target) return;
                say(`↩ Voltando: página ${c.p} → ${target}`);
                await step(c.p < target ? 1 : -1);
            }
            throw new Error('não cheguei na página ' + target);
        }

        const modalBtn = (m, rx) => $$('button', m).find(b => rx.test(txt(b)));
        async function closeModal(rx) {
            const m = BubbleSorter.findModal();
            if (!m) return;
            const b = modalBtn(m, rx);
            if (!b) throw new Error('não achei o botão para fechar as bolhas');
            b.click();
            if (!await waitFor(() => !BubbleSorter.findModal(), 8000)) throw new Error('a tela das bolhas não fechou');
        }

        function sorterConfirmsEmpty(modal) {
            if (!modal) return false;
            const text = txt(modal);
            if (/(nenhum|nenhuma|sem)\s+(bal[aã]o|quadro|bolha)|no\s+(bubbles|speech bubbles)/i.test(text)) return true;
            const hasTrack = !!modal.querySelector('.bz-order__track');
            const buttons = $$('button,[role="button"]', modal).map(b => txt(b).toLowerCase());
            const hasRescan = buttons.some(t => /reescanear|re-escanear|rescan/.test(t));
            const hasSave = buttons.some(t => /^salvar$/.test(t));
            return hasTrack && hasRescan && hasSave && BubbleSorter.getTiles().length === 0;
        }

        // Ritmo próprio do Preparar capítulo. A etapa de arraste já usa o PACE extra lento;
        // estas pausas adicionais dão tempo para o leitor redesenhar, salvar e avançar a página.
        const PREP_TIMING = Object.freeze({
            beforeOrganizer: 900,
            afterModal: 1100,
            tilesStable: 850,
            beforeSave: 1200,
            afterSave: 1100,
            betweenPages: 2600,
            afterPageTurn: 1400,
            afterSkippedPage: 1000,
            afterFailure: 1800,
            startup: 900
        });

        // Devolve 'ok', 'vazia' apenas quando o próprio organizador confirma a página vazia.
        // Falhas de contador/varredura/tiles são erros, nunca são tratadas como página sem balões.
        async function doPage(page, say, options = {}) {
            await setZoom(true);
            say(`Pág ${page}: esperando a varredura do site…`);
            const c = await waitScan(page);
            if (!c) throw new Error(`não confirmei a página ${page}; preparo interrompido para não pular conteúdo`);
            await sleep(PREP_TIMING.beforeOrganizer);
            let gear = await waitFor(gearBtn, 1800);
            if (!gear) {
                wakeReaderControls();
                gear = await waitFor(gearBtn, 3500);
            }
            if (!gear) throw new Error(`não achei a engrenagem das bolhas na página ${page}; mostre os controles da leitura. ${lastCounterDiagnostic}`);
            gear.click();
            if (!await waitFor(() => BubbleSorter.findModal(), 6000)) throw new Error(`a engrenagem não abriu Arrumar as bolhas na página ${page}`);
            // Não começa a mexer assim que o modal aparece: aguarda animação e miniaturas.
            await sleep(PREP_TIMING.afterModal);
            let last = -1, since = 0;
            const tilesReady = await waitFor(() => {
                const n = BubbleSorter.getTiles().length;
                if (n !== last) { last = n; since = Date.now(); }
                return n > 0 && Date.now() - since >= PREP_TIMING.tilesStable ? n : null;
            }, 14000);
            if (!tilesReady) {
                const modal = BubbleSorter.findModal();
                if (sorterConfirmsEmpty(modal)) {
                    await closeModal(/^cancelar$/i);
                    say(`Pág ${page}: organizador confirmou que não há balões`);
                    return 'vazia';
                }
                throw new Error(`o organizador abriu, mas não confirmou os balões da página ${page}; não vou marcá-la como vazia`);
            }
            const before = BubbleSorter.snapshot();
            if (options.simulate) {
                const info = BubbleSorter.inspect(cfg.manga ? 'manga' : 'hq');
                await closeModal(/^cancelar$/i);
                await sleep(650);
                if (!info) throw new Error('não consegui calcular a ordem para simular esta página');
                return { result: 'simulado', moves: info.moves, total: info.total, before };
            }
            const mode = cfg.manga ? 'manga' : 'hq';
            const ok = await BubbleSorter.arrange(mode, m => say(`Pág ${page}: ${m}`));
            check();
            if (!ok) { await closeModal(/^cancelar$/i); await sleep(700); return { result: 'falhou', before }; }
            // Não basta a função de arraste terminar: confere a ordem real das miniaturas.
            await sleep(500);
            if (!BubbleSorter.verifyOrder(mode)) {
                throw new Error(`ordem final não foi confirmada na página ${page}`);
            }
            say(`Pág ${page}: ordem conferida (${tilesReady} balões); salvando…`);
            // A ordem já foi validada; dá tempo para a interface estabilizar antes do Salvar.
            await sleep(PREP_TIMING.beforeSave);
            await closeModal(/^salvar$/i);
            await sleep(PREP_TIMING.afterSave);
            return { result: 'ok', before };
        }

        function retryablePageError(error) {
            const message = String(error && (error.message || error) || error);
            return /bubble\s*zoom.*n[aã]o respondeu|n[aã]o achei o bot[aã]o do bubble\s*zoom|n[aã]o achei a engrenagem|engrenagem n[aã]o abriu|organizador abriu.*n[aã]o confirmou|ordem final n[aã]o foi confirmada|p[aá]gina\s+\d+ n[aã]o terminou de carregar/i.test(message);
        }
        async function recoverPageAttempt(page, attempt) {
            check();
            const modal = BubbleSorter.findModal();
            if (modal) {
                const cancel = modalBtn(modal, /^cancelar$/i);
                if (cancel) { try { cancel.click(); } catch (e) { } }
                await waitFor(() => !BubbleSorter.findModal(), 2500);
            }
            try { await setZoom(false); } catch (e) { logErr('prep-retry-zoom-off', e); }
            await sleep(250 * attempt);
            wakeReaderControls();
            ctrEl = null; counterSearchCache = null; lastCounterSearch = 0;
            const current = await waitFor(counter, 3000);
            if (!current || current.p !== page) throw new Error(`recuperação não confirmou a página ${page}; controlador: ${lastCounterDiagnostic}`);
            await setZoom(true);
        }
        async function doPageWithRetry(page, say, options = {}) {
            let attempts = 0;
            for (;;) {
                check();
                try { return await doPage(page, say, options); }
                catch (error) {
                    if (error === STOP || error === TINTA || attempts >= 2 || !retryablePageError(error)) throw error;
                    attempts++;
                    runtime.retries = (runtime.retries || 0) + 1;
                    say(`⚠ Falha temporária na página ${page}; recuperação automática ${attempts}/2…`);
                    try { await recoverPageAttempt(page, attempts); }
                    catch (recoveryError) {
                        throw new Error(`${error.message || error}; a recuperação também falhou: ${recoveryError.message || recoveryError}`);
                    }
                }
            }
        }

        async function restorePage(page, keys, say) {
            await setZoom(true);
            await waitScan(page);
            let gear = await waitFor(gearBtn, 1800);
            if (!gear) { wakeReaderControls(); gear = await waitFor(gearBtn, 3500); }
            if (!gear) throw new Error('não achei a engrenagem para voltar a página ' + page);
            gear.click();
            if (!await waitFor(() => BubbleSorter.findModal(), 6000)) throw new Error('não abriu o ordenador na página ' + page);
            let last = -1, since = 0;
            const ready = await waitFor(() => { const n = BubbleSorter.getTiles().length; if (n !== last) { last = n; since = Date.now(); } return n > 0 && Date.now() - since > 100 ? n : null; }, 10000);
            if (!ready) throw new Error(`não encontrei balões para restaurar a página ${page}`);
            const ok = await BubbleSorter.restoreSnapshot(keys, m => say(`Página ${page}: ${m}`));
            check();
            await closeModal(ok ? /^salvar$/i : /^cancelar$/i);
            return ok;
        }

        // progresso salvo deste capítulo (continua valendo mesmo recarregando a página)
        const pending = () => cfg.prep && cfg.prep.path === location.pathname ? cfg.prep : null;
        let confirmUntil = 0;
        function paint() {
            const b = $('ink-prep'), r = $('ink-prep-go'), st = $('ink-prep-st');
            const s = on ? null : pending();
            const label = on ? '⏹ Parar preparo' : (s ? (Date.now() < confirmUntil ? '⚠ Toque de novo pra recomeçar' : '↺ Recomeçar do zero') : '🧰 Preparar capítulo');
            setText(b, label);
            // a caixa de progresso tem altura fixa; só aparece durante o preparo ou com o resumo do último
            if (st) { const show = on || !!stText; if (st.hidden !== !show) st.hidden = !show; }
            const pw = $('ink-prep-progress-wrap'); if (pw) pw.hidden = !on && !stText;
            if (!r) return;
            const row = r.parentElement;
            if (on) {
                // preparo rodando: a linha "Continuar" não some (senão o painel dá um pulo), só fica invisível
                if (!row.hidden && row.style.visibility !== 'hidden') row.style.visibility = 'hidden';
                return;
            }
            if (row.style.visibility) row.style.visibility = '';
            if (row.hidden !== !s) row.hidden = !s;
            if (!s) return;
            const go = s.next > s.total ? '▶ Terminar: voltar à página 1' : `▶ Continuar da página ${s.next} de ${s.total}`;
            setText(r, go);
        }
        function progressPaint() {
            const pct = runtime.total ? Math.min(100, Math.round(runtime.done / runtime.total * 100)) : 0;
            const bar = $('ink-prep-progress'), label = $('ink-prep-progress-label'), eta = $('ink-prep-eta');
            // Mantém a altura do painel estável, mas atualiza a largura real do progresso.
            if (bar) { bar.style.width = `${pct}%`; bar.style.transition = 'width 160ms linear'; }
            if (label) setText(label, `${runtime.done}/${runtime.total || '—'} páginas · ${pct}%${runtime.simulated ? ' · simulação' : ''}`);
            if (eta) {
                if (!on) { setText(eta, ''); return; }
                const avg = runtime.times.length ? runtime.times.reduce((a,b)=>a+b,0) / runtime.times.length : 0;
                const left = Math.max(0, runtime.total - runtime.done);
                const stored = cfg.prepMetrics && cfg.prepMetrics[location.pathname];
                const base = avg || (stored && stored.avgMs) || 0;
                const remain = base ? fmtT(Math.round(base * left / 1000)) : 'calculando…';
                setText(eta, on ? `Restante estimado: ${remain} · média ${base ? fmtT(Math.round(base/1000)) + '/pág.' : '—'}` : '');
            }
        }
        function reportText() {
            const local = lastSummary && lastSummary.path === location.pathname ? lastSummary : null;
            const persisted = [cfg.prepReports && cfg.prepReports[location.pathname], cfg.prepSimReports && cfg.prepSimReports[location.pathname]].filter(Boolean).sort((a,b)=>(b.endedAt||0)-(a.endedAt||0))[0];
            const r = local || persisted;
            const recentErrors = ERRS.slice(-12).map(e => `${new Date(e.t || Date.now()).toLocaleString()} [${e.onde || 'script'}] ${e.msg || ''}`).join('\n') || 'nenhum';
            if (!r) return [`Ink Leitor ${VERSION} — sem relatório de preparo nesta obra.`, `Erros recentes do script (até 12):\n${recentErrors}`].join('\n\n');
            return [
                `Ink Leitor ${VERSION} — relatório de preparo`,
                `Obra: ${r.title || document.title || location.pathname}`,
                `Caminho: ${r.path || location.pathname}`,
                `Resultado: ${r.status || 'desconhecido'}`,
                `Páginas: ${r.total || 0} · salvas: ${(r.saved || []).length} · vazias: ${(r.empty || []).length} · falhas: ${(r.failed || []).length}`,
                `Simulação: ${r.simulated ? 'sim' : 'não'} · bolhas que mudariam: ${r.moves || 0}`,
                `Tentativas de recuperação: ${r.retries || 0}`,
                `Armazenamento: ${_cfgStorageMode}${_cfgStorageError ? ' · ' + _cfgStorageError : ''}`,
                `Duração: ${r.durationMs ? fmtT(Math.round(r.durationMs/1000)) : '—'}`,
                `Páginas que falharam: ${(r.failed || []).join(', ') || 'nenhuma'}`,
                `Detalhes das falhas: ${Object.entries(r.pageErrors || {}).map(([k,v])=>`${k}: ${v}`).join(' | ') || '—'}`,
                `Diagnóstico do controlador: ${(r.controllerDiagnostic || lastCounterDiagnostic) || 'sem dados'}`,
                `Páginas sem bolhas: ${(r.empty || []).join(', ') || 'nenhuma'}`,
                `Tempo por página (ms): ${Object.entries(r.pageTimes || {}).map(([k,v])=>`${k}=${Math.round(v)}`).join(', ') || '—'}`,
                `Erros recentes do script (até 12):\n${recentErrors}`,
                `Gerado: ${new Date(r.endedAt || Date.now()).toLocaleString()}`
            ].join('\n');
        }
        async function copyReport() {
            const t = reportText();
            const ok = await copyText(t);
            setStatus(ok ? '📋 Relatório copiado. Pode mandar aqui.' : '⚠ Não consegui copiar o relatório');
        }
        function notifyDone(message, failed) {
            if (cfg.prepNotify !== false) {
                try {
                    const AC = window.AudioContext || window.webkitAudioContext;
                    if (AC) {
                        const ctx = new AC(), osc = ctx.createOscillator(), gain = ctx.createGain();
                        osc.type = 'sine'; osc.frequency.value = failed ? 420 : 760; gain.gain.value = 0.07;
                        osc.connect(gain); gain.connect(ctx.destination); osc.start();
                        gain.gain.setTargetAtTime(0, ctx.currentTime + 0.12, 0.08);
                        osc.stop(ctx.currentTime + 0.45); osc.onended = () => ctx.close();
                    }
                } catch (e) { }
            }
            if (cfg.prepNotifications && 'Notification' in window && Notification.permission === 'granted') {
                try { new Notification('Ink Leitor — preparo', { body: message }); } catch (e) { }
            }
        }
        // página a página: vai no status do topo e na caixa de progresso
        function report(t) {
            setStatus(t);
            stText = t;
            const e = $('ink-prep-st');
            if (e) { setText(e, t); if (e.hidden) e.hidden = false; }
        }
        // detalhe de cada posição das bolhas: só no status do topo (a caixa de progresso fica parada)
        const detail = t => setStatus(t);
        async function start(resume, options = {}) {
            if (on) { on = false; BubbleSorter.halt(); report('⏹ Parando…'); return; }
            if (!location.pathname.startsWith('/ler/')) { report('⚠ Abra um capítulo primeiro'); return; }
            if (BubbleSorter.findModal()) { report('⚠ Feche Arrumar as bolhas antes de começar'); return; }
            const from = resume ? pending() : null;
            const simulation = !!options.simulate;
            if (resume && !from) { paint(); return; }
            // recomeçar com progresso salvo pede um segundo toque
            if (!resume && !simulation && pending()) {
                const wait = confirmUntil - Date.now();
                if (wait <= 0) { confirmUntil = Date.now() + 4000; paint(); setTimeout(paint, 4100); return; }
                if (wait > 3400) return;      // toque duplo sem querer não conta
            }
            confirmUntil = 0;
            // "Recomeçar do zero" (havia progresso salvo e o toque foi confirmado) refaz tudo: esquece as páginas já salvas
            const restartZero = !resume && !simulation && !!pending();
            if (restartZero && cfg.prepDone && cfg.prepDone[location.pathname]) { const d = { ...cfg.prepDone }; delete d[location.pathname]; cfg.prepDone = d; saveCfg(); }
            if (!from && !simulation) cfg.prep = null;
            if (running) stop('Leitura parada para preparar o capítulo');
            on = true; learned = {}; zoomBad = false; ctrEl = null; counterSearchCache = null; lastCounterSearch = 0; gearCache = null; gearSearchAt = 0;
            lastCounterDiagnostic = 'busca iniciada';
            runStarted = Date.now(); activePage = 0;
            runtime = { total: 0, done: 0, times: [], simulated: simulation, retries: 0 };
            stText = ''; setText($('ink-prep-st'), '');
            try {
                paint();
                // A barra só é congelada depois que o contador real foi encontrado.
                // Antes, o clone podia ocultar/remover o único sinal usado para localizar a página.
                watchTinta();
                startProgress();
            } catch (setupError) {
                logErr('prep-setup', setupError);
                on = false;
                try { if (progressTimer) clearInterval(progressTimer); } catch (e) { }
                progressTimer = 0;
                try { unfreezeBar(); } catch (e) { }
                try { stopTinta(); } catch (e) { }
                report('⚠ Não consegui iniciar o preparo: ' + (setupError.message || setupError));
                paint();
                return;
            }
            const path = location.pathname;
            const saved = from ? [...(from.saved || [])] : [], empty = from ? [...(from.empty || [])] : [], failed = from ? [...(from.failed || [])] : [];
            const undoPages = from && from.undoPages ? { ...from.undoPages } : {};
            const pageTimes = from && from.pageTimes ? { ...from.pageTimes } : {};
            const pageErrors = from && from.pageErrors ? { ...from.pageErrors } : {};
            let simulatedMoves = 0;
            let manga = from ? from.manga : !!cfg.manga;
            let total = 0, page = 0, end = '', skip = new Set(), skipped = 0;
            const keep = async next => {
                if (simulation) return true;
                cfg.prep = { path, next, total, manga, saved: [...saved], empty: [...empty], failed: [...failed], undoPages: { ...undoPages }, pageTimes: { ...pageTimes }, pageErrors: { ...pageErrors }, checkpointAt: Date.now() };
                // Os snapshots já ficam em cfg.prep durante a execução. Não duplicamos
                // a mesma estrutura em prepUndo até o capítulo terminar.
                const mk = Object.keys(cfg.prepMetrics); while (mk.length > 100) delete cfg.prepMetrics[mk.shift()];
                const uk = Object.keys(cfg.prepUndo).filter(k => k !== path); while (uk.length > 40) delete cfg.prepUndo[uk.shift()];
                const durable = await saveCfgDurable();
                if (!durable) throw new Error(`não consegui gravar o checkpoint da página ${Math.max(1, next - 1)}; ${_cfgStorageError || 'armazenamento indisponível'}`);
                return true;
            };
            try {
                let wakeAt = Date.now() + 500, wakeCount = 0;
                const initialCounter = await waitFor(() => {
                    const c = counter();
                    if (c) return c;
                    if (Date.now() >= wakeAt && wakeCount < 5) {
                        wakeCount++;
                        wakeReaderControls();
                        wakeAt = Date.now() + 1400;
                    }
                    return null;
                }, 12000);
                if (!initialCounter) {
                    lastCounterDiagnostic = `não encontrado após ${wakeCount} tentativas de revelar os controles; ${counterDiagnostics()}`;
                    throw new Error(`não encontrei o contador de páginas. Mostre os controles da leitura com um toque na página (fora do painel Ink) e tente novamente. Diagnóstico: ${lastCounterDiagnostic}`);
                }
                freezeBar();
                await setZoom(false);
                // com o zoom desligado o botão MANGÁ do site aparece: usa ele
                const found = await waitFor(siteMode, 2000);
                if (from && found && (found === 'manga') !== from.manga) throw new Error(`o site está em ${found === 'manga' ? 'mangá' : 'HQ'}, mas o preparo salvo usou ${from.manga ? 'mangá' : 'HQ'}; use Recomeçar do zero`);
                if (!from && found) manga = found === 'manga';
                setMode(manga ? 'manga' : 'hq');
                const first = from ? from.next : 1;
                total = counter().pt; runtime.total = total; runtime.done = from ? Math.max(0, first - 1) : 0; progressPaint();
                if (from && from.total !== total) { cfg.prep = null; throw new Error('o total de páginas mudou; comece de novo'); }
                // 4.13.15: páginas que já ficaram salvas num preparo anterior (ex.: só sobraram as que falharam) são puladas
                const rec = cfg.prepDone && cfg.prepDone[path];
                if (!simulation && rec && rec.total === total && Array.isArray(rec.pages) && rec.pages.length < total) skip = new Set(rec.pages);
                if (skip.size && !simulation) report(`↷ ${skip.size} páginas já salvas serão puladas`);
                // 4.18.4: prepara cada página em uma única passagem.
                // A própria doPage liga o Bubble Zoom, aguarda o fim da varredura,
                // abre o ordenador e salva antes de avançar. A pré-varredura do capítulo
                // inteiro fazia o mesmo percurso duas vezes e podia aparentar travamento.
                page = first;
                if (first <= total) await goTo(first, report);
                await sleep(PREP_TIMING.startup);
                await keep(first);
                for (page = first; page <= total; page++) {
                    if (location.pathname !== path) throw new Error('o capítulo mudou');
                    activePage = page;
                    if (skip.has(page)) {
                        skipped++; runtime.done++; progressPaint();
                        report(`↷ Página ${page} de ${total} já salva · pulando`);
                        await keep(page + 1);
                        if (page < total) {
                            await sleep(PREP_TIMING.afterSkippedPage);
                            await step(1);
                            await sleep(PREP_TIMING.afterPageTurn);
                        }
                        continue;
                    }
                    report(`${simulation ? '🧪 Simulando' : '🧰 Preparando'} página ${page} de ${total} (${Math.round((page - 1) / total * 100)}%) · ${manga ? 'mangá' : 'HQ'}`);
                    const pageT0 = performance.now();
                    let r = null, pageFailure = null;
                    try {
                        r = await doPageWithRetry(page, detail, { simulate: simulation });
                    } catch (e) {
                        if (e === STOP || e === TINTA || location.pathname !== path) throw e;
                        pageFailure = String(e && (e.message || e) || 'falha desconhecida').slice(0, 220);
                        pageErrors[page] = pageFailure;
                        if (!failed.includes(page)) failed.push(page);
                        console.warn('[Ink] falha isolada na página', page, e);
                        const modal = BubbleSorter.findModal();
                        if (modal) {
                            const cancel = modalBtn(modal, /^cancelar$/i);
                            if (cancel) { try { cancel.click(); } catch (x) { } }
                            await waitFor(() => !BubbleSorter.findModal(), 2200);
                        }
                    }
                    const elapsed = performance.now() - pageT0; pageTimes[page] = elapsed; runtime.times.push(elapsed);
                    runtime.done++; progressPaint();
                    if (pageFailure) {
                        if (!simulation) {
                            const pm = cfg.prepMetrics[path] || { samples: [], avgMs: 0 };
                            pm.samples = [...(pm.samples || []), elapsed].slice(-60);
                            pm.avgMs = pm.samples.reduce((a,b)=>a+b,0) / Math.max(1, pm.samples.length);
                            pm.lastAt = Date.now(); cfg.prepMetrics[path] = pm;
                            await keep(page + 1);
                        }
                        report(`⚠ Página ${page} falhou (${pageFailure}). Vou tentar a próxima.`);
                        if (page < total) {
                            await sleep(PREP_TIMING.afterFailure);
                            await step(1);
                            await sleep(PREP_TIMING.afterPageTurn);
                        }
                        continue;
                    }
                    const result = typeof r === 'string' ? r : r.result;
                    if (simulation) {
                        if (result === 'simulado') simulatedMoves += r.moves || 0;
                        else if (result === 'vazia') empty.push(page);
                        else if (result === 'falhou') failed.push(page);
                    } else {
                        [saved, empty, failed].forEach(a => { const i = a.indexOf(page); if (i >= 0) a.splice(i, 1); });
                        if (result === 'ok') { saved.push(page); delete pageErrors[page]; if (r.before && r.before.length) undoPages[page] = r.before; }
                        else if (result === 'vazia') { empty.push(page); delete pageErrors[page]; }
                        else failed.push(page);
                        const pm = cfg.prepMetrics[path] || { samples: [], avgMs: 0 };
                        pm.samples = [...(pm.samples || []), elapsed].slice(-60);
                        pm.avgMs = pm.samples.reduce((a,b)=>a+b,0) / Math.max(1, pm.samples.length);
                        pm.lastAt = Date.now(); cfg.prepMetrics[path] = pm;
                        await keep(page + 1);
                    }
                    if (!simulation && cfg.tintaStop && tintaOut) throw TINTA;
                    if (page < total) {
                        // A pausa anterior era de no máximo 180 ms; isso fazia o capítulo avançar
                        // antes de o Ink terminar animações e atualizar os controles.
                        await sleep(cfg.prepAutoPace !== false ? PREP_TIMING.betweenPages : 900);
                        await step(1);
                        await sleep(cfg.prepAutoPace !== false ? PREP_TIMING.afterPageTurn : 700);
                    }
                }
                // Auditoria final: nenhuma página pode desaparecer do resumo do capítulo.
                if (!simulation) {
                    const accounted = new Set([...skip, ...saved, ...empty]);
                    const missing = [];
                    for (let n = 1; n <= total; n++) {
                        if (!accounted.has(n) && !failed.includes(n)) {
                            missing.push(n);
                            failed.push(n);
                            pageErrors[n] = 'página sem confirmação no fechamento do preparo';
                        }
                    }
                    if (missing.length) {
                        report(`⚠ Verificação final encontrou páginas sem confirmação: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''}`);
                        await keep(total + 1);
                    } else if (failed.length) {
                        report(`⚠ Verificação final: ${failed.length} página(s) continuam pendentes de correção`);
                    } else {
                        report('✓ Verificação final: todas as páginas foram salvas, puladas com registro ou confirmadas como vazias');
                    }
                }
                await setZoom(false);
                await goTo(1, report);
                await setZoom(true);
                if (!simulation) {
                    cfg.prep = null;
                    const d = { ...cfg.prepDone };
                    if (failed.length) d[path] = { total, pages: [...new Set([...skip, ...saved, ...empty])] }; else delete d[path];
                    const ks = Object.keys(d); while (ks.length > 40) delete d[ks.shift()];
                    cfg.prepDone = d;
                    if (Object.keys(undoPages).length) cfg.prepUndo[path] = { total, manga, pages: undoPages, createdAt: Date.now() };
                    const finalSaved = await saveCfgDurable();
                    if (!finalSaved) throw new Error('não consegui salvar o fechamento do preparo; ' + (_cfgStorageError || 'armazenamento indisponível'));
                }
                end = simulation ? '🧪 Simulação concluída (nenhuma bolha foi salva)' : (failed.length ? '⚠ Preparo terminou com pendências' : '✓ Preparo terminou');
            } catch (e) {
                if (page > 0 && !simulation && e !== STOP && !saved.includes(page) && !empty.includes(page) && !failed.includes(page)) failed.push(page);
                if (page > 0 && simulation && e !== STOP && !failed.includes(page)) failed.push(page);
                end = e === TINTA ? `⏸ As Tintas de hoje acabaram; parei depois da página ${page}. Continue amanhã em ▶ Continuar`
                    : e === STOP ? `⏹ Parado na página ${page || '?'}` : `⚠ Parei${page ? ' na página ' + page : ''}: ${e.message || e}`;
                if (e !== STOP) console.warn('[Ink] preparo:', e);
            }
            // se parou com a tela das bolhas aberta, fecha sem salvar a página incompleta
            try {
                const m = cfg.prep && BubbleSorter.findModal();
                if (m) { const c = modalBtn(m, /^cancelar$/i); if (c) c.click(); }
            } catch (cleanupError) { logErr('prep-cleanup', cleanupError); }
            finally {
                on = false;
                if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
                try { unfreezeBar(); } catch (e) { logErr('prep-unfreeze', e); }
                try { stopTinta(); } catch (e) { logErr('prep-stop-tinta', e); }
                paint();
            }
            const durationMs = runStarted ? Date.now() - runStarted : 0;
            const summary = {
                path, title: (() => { try { return sessionStorage.getItem('ink_work_title') || document.title; } catch (e) { return document.title; } })(),
                total, saved: [...saved], empty: [...empty], failed: [...failed], simulated: simulation,
                moves: simulatedMoves, retries: runtime.retries || 0, durationMs, pageTimes: { ...pageTimes }, pageErrors: { ...pageErrors },
                controllerDiagnostic: lastCounterDiagnostic, startedAt: runStarted, endedAt: Date.now(), status: end, errorPage: failed.includes(page) ? page : null
            };
            lastSummary = summary;
            if (simulation) cfg.prepSimReports[path] = summary; else cfg.prepReports[path] = summary;
            const reportKeys = Object.keys(cfg.prepReports); while (reportKeys.length > 50) delete cfg.prepReports[reportKeys.shift()];
            const simKeys = Object.keys(cfg.prepSimReports); while (simKeys.length > 30) delete cfg.prepSimReports[simKeys.shift()];
            await saveCfgDurable();
            progressPaint();
            report(`${end}. ${simulation ? `Bolhas que mudariam: ${simulatedMoves}` : `Salvas: ${saved.length}`}${total ? ' de ' + total : ''}`
                + (skipped ? ` · já salvas (puladas): ${skipped}` : '')
                + (empty.length ? ` · sem balões detectados: ${empty.join(', ')}` : '')
                + (failed.length ? ` · revisar: ${failed.join(', ')}` : ''));
            notifyDone(end, failed.length > 0 || end.startsWith('⚠') || end.startsWith('⏹') || end.startsWith('⏸'));
            if (cfg.prepQueueAuto && (simulation ? end.startsWith('🧪 Simulação concluída') : (end === '✓ Preparo terminou' || end === '⚠ Preparo terminou com pendências'))) PrepQueue.complete(path, failed.length > 0, simulation, simulatedMoves);
        }

        async function retryFailed() {
            const path = location.pathname, r = cfg.prepReports && cfg.prepReports[path];
            if (!r || r.simulated || !r.failed || !r.failed.length) { setStatus('✓ Não há relatório real com páginas pendentes neste capítulo'); return; }
            const done = new Set([...(r.saved || []), ...(r.empty || [])]);
            cfg.prepDone[path] = { total: r.total, pages: [...done] };
            cfg.prep = { path, next: 1, total: r.total, manga: !!cfg.manga, saved: [...(r.saved || [])], empty: [...(r.empty || [])], failed: [...r.failed], undoPages: { ...((cfg.prepUndo[path] && cfg.prepUndo[path].pages) || {}) }, pageTimes: { ...(r.pageTimes || {}) }, pageErrors: { ...(r.pageErrors || {}) } };
            await saveCfgDurable(); paint();
            await start(true, { retry: true });
        }

        async function rollback() {
            const path = location.pathname;
            const partial = cfg.prep && cfg.prep.path === path && cfg.prep.undoPages && Object.keys(cfg.prep.undoPages).length
                ? { total: cfg.prep.total, manga: cfg.prep.manga, pages: cfg.prep.undoPages, partial: true }
                : null;
            const rec = partial || (cfg.prepUndo && cfg.prepUndo[path]);
            if (on) return;
            if (!location.pathname.startsWith('/ler/') || !rec || !rec.pages || !Object.keys(rec.pages).length) { setStatus('⚠ Não há preparo anterior salvo para esta obra'); return; }
            if (BubbleSorter.findModal()) { setStatus('⚠ Feche Arrumar as bolhas antes de voltar'); return; }
            if (running) stop('Leitura parada para restaurar o preparo anterior');
            on = true; runStarted = Date.now(); activePage = 0; runtime = { total: Object.keys(rec.pages).length, done: 0, times: [], simulated: false };
            paint(); freezeBar(); startProgress();
            let errors = [];
            try {
                if (!await waitFor(counter, 5000)) throw new Error('não achei o contador de páginas');
                await setZoom(false);
                setMode(rec.manga ? 'manga' : 'hq');
                const pages = Object.keys(rec.pages).map(Number).sort((a,b)=>a-b);
                for (const page of pages) {
                    check(); activePage = page;
                    await goTo(page, report);
                    const t0 = performance.now();
                    const ok = await restorePage(page, rec.pages[page], detail);
                    runtime.times.push(performance.now()-t0); runtime.done++; progressPaint();
                    if (!ok) errors.push(page);
                    if (page < pages[pages.length-1]) await step(1);
                }
                await setZoom(false); await goTo(1, report); await setZoom(true);
                if (!errors.length) { delete cfg.prepUndo[path]; saveCfg(); }
            } catch (e) { errors.push(activePage || '?'); console.warn('[Ink] voltar preparo:', e); }
            const stillOpen = BubbleSorter.findModal();
            if (stillOpen) { const cancel = modalBtn(stillOpen, /^cancelar$/i); if (cancel) { try { cancel.click(); } catch (e) { } } }
            on = false; if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
            unfreezeBar(); paint();
            const msg = errors.length ? `⚠ Não foi possível restaurar as páginas: ${errors.join(', ')}` : '↶ Preparação anterior restaurada';
            report(msg); notifyDone(msg, errors.length > 0);
        }

        async function resumeToPage(target) {
            if (on || running || !location.pathname.startsWith('/ler/')) return false;
            target = Math.max(1, Math.floor(Number(target) || 1));
            resumingRead = true;
            try {
                if (!await waitFor(counter, 7000)) return false;
                const total = counter().pt;
                target = Math.min(target, total);
                const current = counter().p;
                if (current === target) return true;
                setStatus(`↩ Retomando leitura: página ${current} → ${target}`);
                const restoreZoom = zoomIsOn();
                if (restoreZoom) await setZoom(false);
                await goTo(target, t => setStatus(t));
                if (restoreZoom) await setZoom(true);
                setStatus(`✓ Leitura retomada na página ${target} de ${total}`);
                return true;
            } catch (e) {
                if (e !== STOP) console.warn('[Ink] retomada de leitura:', e);
                setStatus(`⚠ Não consegui retomar automaticamente: ${e.message || e}`);
                return false;
            } finally { resumingRead = false; }
        }

        function stopPrep() { if (on) { on = false; BubbleSorter.halt(); report('⏹ Parando preparo…'); } }
        function startProgress() {
            if (progressTimer) clearInterval(progressTimer);
            progressTimer = setInterval(progressPaint, 500);
        }
        const startExclusive = (...args) => SmartOrganizer.run('chapter', () => start(...args));
        // Atalhos também funcionam durante o preparo; Escape mantém compatibilidade.
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && on) { stopPrep(); return; }
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
            if (e.code === 'KeyK' && on) { e.preventDefault(); stopPrep(); }
            else if (e.code === 'KeyI' && !on) { e.preventDefault(); startExclusive(!!pending() && !(cfg.prepQueueAuto && cfg.prepQueueSim), { simulate: cfg.prepQueueAuto ? !!cfg.prepQueueSim : !!cfg.prepSimMode }); }
            else if (e.code === 'KeyJ' && !on && pending()) { e.preventDefault(); startExclusive(true); }
        }, true);

        return { start: startExclusive, stop: stopPrep, retryFailed: () => SmartOrganizer.run('chapter', () => retryFailed()), rollback: () => SmartOrganizer.run('chapter', () => rollback()), resumeToPage, copyReport, reportText, paint, progressPaint, get on() { return on; } };
    })();

    /* ================================================================== *
     *  6c. FILA DE CAPÍTULOS — prepara capítulos listados em sequência
     * ================================================================== */
    const PrepQueue = (() => {
        let queueTimer = 0;
        const norm = href => { try { const u = new URL(href, location.href); return u.origin === location.origin ? u.pathname : ''; } catch(e) { return ''; } };
        function paint() {
            const box = $('ink-queue-list'), st = $('ink-queue-status');
            if (!box) return;
            box.textContent = '';
            const q = cfg.prepQueue || [];
            if (st) setText(st, `${q.filter(x=>x.status!=='ok').length} pendentes · ${q.length} na fila${cfg.prepQueueAuto ? ' · execução automática ligada' : ''}${cfg.prepQueueAuto && cfg.prepQueueSim ? ' · simulação' : ''}`);
            if (!q.length) { box.textContent = 'Fila vazia'; return; }
            q.slice(0,80).forEach((item, i) => {
                const row = document.createElement('div'); row.className='ia-row';
                const go=document.createElement('button'), del=document.createElement('button');
                go.className=del.className='ia-chip'; go.style.flex='4'; del.style.flex='0 0 42px';
                go.textContent=`${i+1}. ${item.title || item.path}${item.status==='ok'?' ✓':item.status==='review'?' ⚠':item.simulatedAt?' 🧪':''}`;
                go.onclick=()=>{ if (cfg.prep?.path===item.path && cfg.prep.next) { location.href=item.path; return; } location.href=item.path; };
                del.textContent='✕'; del.onclick=()=>{ cfg.prepQueue.splice(i,1); saveCfg(); paint(); };
                row.append(go,del); box.appendChild(row);
            });
        }
        function add(path,title) {
            const p=norm(path); if (!p || !p.startsWith('/ler/')) return false;
            if ((cfg.prepQueue||[]).some(x=>x.path===p)) return false;
            cfg.prepQueue.push({path:p,title:(title||p).trim().slice(0,100),status:'pending',addedAt:Date.now()});
            return true;
        }
        function addCurrent() {
            if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra um capítulo para adicionar à fila'); return; }
            add(location.pathname+location.search, document.title); saveCfg(); paint(); setStatus('＋ Capítulo adicionado à fila');
        }
        function addListed() {
            const links = $$('a[href*="/ler/"],a[href*="/capitulo/"],a[href*="/cap/"],a[href*="/chapter/"]');
            let n=0;
            for (const a of links) { const p=norm(a.href); if (p.startsWith('/ler/') && add(p,txt(a)||a.title||p)) n++; }
            saveCfg(); paint(); setStatus(n ? `＋ ${n} capítulo(s) adicionado(s) à fila` : '⚠ Não achei capítulos listados nesta página');
        }
        function clear() { if (Prep.on) { setStatus('⚠ Pare o preparo antes de limpar a fila'); return; } if (queueTimer) { clearTimeout(queueTimer); queueTimer=0; } cfg.prepQueue=[]; cfg.prepQueueAuto=false; cfg.prepQueueSim=false; saveCfg(); paint(); }
        function pause() { cfg.prepQueueAuto=false; if (queueTimer) { clearTimeout(queueTimer); queueTimer=0; } saveCfg(); paint(); setStatus('⏸ Fila pausada. Os capítulos e o progresso foram mantidos.'); }
        function nextPending() { return (cfg.prepQueue||[]).find(x=>x.status==='pending' || x.status==='review'); }
        function start() {
            if (!cfg.prepQueue || !cfg.prepQueue.length) { setStatus('⚠ A fila está vazia'); return; }
            const current=norm(location.pathname+location.search);
            if (!cfg.prepQueue.some(x=>x.path===current)) addCurrent();
            cfg.prepQueueAuto=true;
            cfg.prepQueueSim=!!cfg.prepSimMode;
            cfg.prepQueue.forEach(x=>{ if(x.status==='review') x.status='pending'; });
            saveCfg(); paint();
            const first=nextPending();
            if (!first) { cfg.prepQueueAuto=false; saveCfg(); paint(); setStatus('✓ Todos os capítulos da fila já foram preparados'); return; }
            if (norm(first.path)!==current) location.href=first.path;
            else if (location.pathname.startsWith('/ler/')) Prep.start(!cfg.prepQueueSim && !!(cfg.prep && cfg.prep.path===location.pathname), { simulate: !!cfg.prepQueueSim });
        }
        function complete(path, hasFailed, simulated = false, moves = 0) {
            const p=norm(path);
            const item=(cfg.prepQueue||[]).find(x=>x.path===p);
            if (item) {
                if (simulated) { item.simulatedAt=Date.now(); item.simulatedMoves=moves|0; }
                else { item.status=hasFailed?'review':'ok'; item.finishedAt=Date.now(); }
            }
            saveCfg(); paint();
            if (!cfg.prepQueueAuto) return;
            // Em simulação a fila avança, mas mantém cada capítulo como pendente para o preparo real.
            const next=(cfg.prepQueue||[]).find(x=>x.status==='pending' && x.path!==p);
            if (next) {
                setStatus(`${simulated?'Simulação':'Fila'}: próximo capítulo — ${next.title}`);
                if (queueTimer) clearTimeout(queueTimer);
                queueTimer=setTimeout(()=>{ queueTimer=0; if(cfg.prepQueueAuto) location.href=next.path; }, 900);
            } else {
                cfg.prepQueueAuto=false; saveCfg(); paint();
                const reviews=(cfg.prepQueue||[]).filter(x=>x.status==='review').length;
                const msg=simulated ? '✓ Simulação da fila concluída. Nenhum capítulo foi salvo; a fila continua disponível para o preparo real.' : `✓ Fila concluída. ${reviews} capítulo(s) precisam de revisão.`;
                setStatus(msg);
            }
        }
        function resumeOnOpen() {
            if (!cfg.prepQueueAuto || !location.pathname.startsWith('/ler/')) return;
            const p=norm(location.pathname+location.search);
            const item=(cfg.prepQueue||[]).find(x=>x.path===p);
            if (!item || item.status==='ok') return;
            setTimeout(()=>{ if(cfg.prepQueueAuto && !Prep.on && location.pathname.startsWith('/ler/')) Prep.start(!cfg.prepQueueSim && !!(cfg.prep && cfg.prep.path===location.pathname), { simulate: !!cfg.prepQueueSim }); }, 2200);
        }
        return { paint, addCurrent, addListed, clear, pause, start, complete, resumeOnOpen };
    })();

    /* ================================================================== *
     *  7. ORDER BAR — Ordenar Capítulos (na página da obra)
     * ================================================================== */
    const OrderBar = (() => {
        const KEY = 'ink_ord_cfg';
        const CAP_LINK = 'a[href*="/ler/"],a[href*="/capitulo/"],a[href*="/cap/"],a[href*="/chapter/"]';
        const RX_NUM = /(?:capitulo|cap|ch|chapter|ler|ep)[\-\/]?(\d+(?:[.,]\d+)?)/i;
        const state = { mode: 'asc', dir: cfg.manga ? 'manga' : 'west', orig: new WeakMap() };
        try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); if (j.mode) state.mode = j.mode; } catch (e) { }

        const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ mode: state.mode })); } catch (e) { } };
        const status = t => { const el = $('ink-order-status'); if (el && el.textContent !== t) el.textContent = t; };

        function findContainer() {
            const links = $$(CAP_LINK);
            if (links.length < 2) return null;
            const counts = new Map();
            links.forEach(a => { if (a.parentElement) counts.set(a.parentElement, (counts.get(a.parentElement) || 0) + 1); });
            let best = null, max = 1;
            counts.forEach((n, p) => { if (n > max) { max = n; best = p; } });
            return best;
        }

        function chapterNum(href) {
            try {
                const u = new URL(href, location.href);
                const m = RX_NUM.exec(u.pathname + u.search);
                if (m) return parseFloat(m[1].replace(',', '.'));
                const nums = (u.pathname + u.search).match(/\d+(?:[.,]\d+)?/g);
                if (nums) return parseFloat(nums[nums.length - 1].replace(',', '.'));
            } catch (e) { }
            return 0;
        }

        function collectItems(box) {
            const links = $$(CAP_LINK, box);
            const out = [], seen = new Set();
            links.forEach(a => {
                let item = a;
                for (let i = 0; i < 5; i++) {
                    if (!item.parentElement || item.parentElement === box || item.parentElement === document.body) break;
                    item = item.parentElement;
                    if ($$(CAP_LINK, item).length > 1) { item = item.firstElementChild || a; break; }
                }
                if (seen.has(item)) return;
                seen.add(item);
                out.push({ el: item, num: chapterNum(a.getAttribute('href') || ''), href: (a.getAttribute('href') || '').split('?')[0] });
            });
            return out;
        }

        const modeLabel = () => ({ asc: 'Crescente', desc: 'Decrescente', orig: 'Original' }[state.mode] || 'Ordenar');
        const dirLabel = () => state.dir === 'manga' ? 'Mangá' : 'Ocidental';

        function apply() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const items = collectItems(box);
            if (!items.length) { status('⚠ Lista vazia'); return false; }
            if (!state.orig.has(box)) state.orig.set(box, items.map(x => x.el));

            const sorted = items.slice();
            if (state.mode === 'asc') sorted.sort((a, b) => a.num - b.num);
            else if (state.mode === 'desc') sorted.sort((a, b) => b.num - a.num);
            else { const o = state.orig.get(box); sorted.sort((a, b) => o.indexOf(a.el) - o.indexOf(b.el)); }

            const frag = document.createDocumentFragment();
            sorted.forEach(it => frag.appendChild(it.el));
            box.appendChild(frag);

            if (state.dir === 'manga') { box.style.direction = 'rtl'; box.style.flexDirection = 'row-reverse'; }
            else { box.style.direction = ''; box.style.flexDirection = ''; }

            status(`✓ ${modeLabel()} · ${dirLabel()}`);
            paint();
            return true;
        }

        function clean() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const items = collectItems(box);
            const seen = new Set();
            let removed = 0;
            for (const it of items) {
                const k = it.href.replace(/\/$/, '');
                if (seen.has(k)) { it.el.remove(); removed++; } else seen.add(k);
            }
            status(`✓ ${removed} duplicata(s) removida(s)`);
            return true;
        }

        function reset() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const o = state.orig.get(box);
            if (!o || !o.length) { status('⚠ Sem ordem salva'); return false; }
            for (const el of o) { try { el.isConnected && box.appendChild(el); } catch (e) { } }
            box.style.direction = ''; box.style.flexDirection = '';
            state.mode = 'orig';
            save();
            status('✓ Ordem original restaurada');
            paint();
            return true;
        }

        function cycleMode() {
            state.mode = state.mode === 'asc' ? 'desc' : state.mode === 'desc' ? 'orig' : 'asc';
            save(); apply();
        }

        function paint() {
            const bar = $('ink-order');
            if (!bar) return;
            const pb = bar.querySelector('[data-ord="sort"] span');
            if (pb) pb.textContent = modeLabel();
            bar.querySelectorAll('[data-dir]').forEach(b => b.classList.toggle('on', b.dataset.dir === state.dir));
        }

        // chamado pelo chip "Mangá" do painel
        function sync() {
            state.dir = cfg.manga ? 'manga' : 'west';
            if ($('ink-order')) apply();
        }

        let lastBuildPath = '', lastBuildAt = 0;
        function build() {
            if (SAFE || $('ink-order')) return;
            // A lista pode carregar depois da navegação, mas não precisa ser varrida a cada 1,5 s.
            const path = location.pathname, now = Date.now();
            if (path === lastBuildPath && now - lastBuildAt < 1800) return;
            lastBuildPath = path; lastBuildAt = now;
            // NÃO monta na tela de leitura: lá os links /ler/ são o carrossel "Próximas leituras"
            if (path.startsWith('/ler/')) return;
            if (!RX_OBRA.test(location.pathname)) return;
            const box = findContainer();
            if (!box || collectItems(box).length < 2) return;

            state.dir = cfg.manga ? 'manga' : 'west';
            const bar = document.createElement('div');
            bar.id = 'ink-order';
            bar.innerHTML = `
                <button class="io-pill" data-ord="sort" title="Alternar ordem">${ICO.sort}<span>Ordenar</span></button>
                <button class="io-pill" data-ord="clean" title="Remover duplicatas">${ICO.clean}<span>Limpar</span></button>
                <button class="io-pill" data-ord="reset" title="Ordem original">${ICO.reset}<span>Zerar</span></button>
                <div class="io-seg">
                    <button data-dir="west">Ocidental</button>
                    <button data-dir="manga">Mangá</button>
                </div>`;
            const st = document.createElement('div');
            st.id = 'ink-order-status';

            const parent = box.parentElement || document.body;
            parent.insertBefore(bar, box);
            parent.insertBefore(st, box);

            bar.querySelector('[data-ord="sort"]').onclick = cycleMode;
            bar.querySelector('[data-ord="clean"]').onclick = clean;
            bar.querySelector('[data-ord="reset"]').onclick = reset;
            bar.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => {
                state.dir = b.dataset.dir;
                cfg.manga = state.dir === 'manga'; saveCfg(); workSave(); refreshPanel();
                apply();
            });

            paint();
            if (state.mode !== 'orig' || state.dir !== 'west') apply();
        }

        return { build, apply, paint, sync };
    })();

    /* ================================================================== *
     *  8. READER LOOP (Motor)
     * ================================================================== */
    let running = false, runId = 0, lastUser = 0;
    const alive = id => running && id === runId;

    // Interagir com os controles do Ink não deve pausar o leitor.
    // Isso inclui toques, arrastes e rolagens dentro do painel (inclusive seus filhos).
    const INK_UI_ACTIVITY_IGNORE = '#ink-panel,#ink-news,#ink-eye-el,#ink-dbg,#ink-auto-row';
    function isInkUiActivity(e) {
        if (!e) return false;
        let path = [];
        try {
            if (typeof e.composedPath === 'function') path = e.composedPath();
        } catch (x) { }
        if (!path.length) {
            let node = e.target;
            while (node) {
                path.push(node);
                node = node.parentNode || node.host || null;
            }
        }
        for (const node of path) {
            if (!node || node.nodeType !== 1 || typeof node.matches !== 'function') continue;
            try { if (node.matches(INK_UI_ACTIVITY_IGNORE)) return true; } catch (x) { }
        }
        return false;
    }

    const noteUserActivity = e => {
        if (e && e.isTrusted === false) return; // ignora eventos sintéticos do próprio leitor
        if (isInkUiActivity(e)) return;         // painel e controles do Ink não contam como toque na página
        lastUser = Date.now();
    };
    document.addEventListener('pointerdown', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('pointermove', e => {
        if (e && e.isTrusted !== false && (e.buttons || e.pointerType === 'touch')) noteUserActivity(e);
    }, { capture: true, passive: true });
    document.addEventListener('touchstart', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('touchmove', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('wheel', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('keydown', noteUserActivity, true);

    const prog = s => s.b != null ? s.p * 100000 + s.b : (s.pg != null ? s.pg : (s.pct != null ? s.pct : null));

    async function waitChange(before, id, maxMs) {
        const t0 = performance.now(), p0 = prog(before);
        while (performance.now() - t0 < maxMs) {
            await sleep(isPerf() ? 70 : 40);
            if (!alive(id)) return false;
            const s = readState(), pn = prog(s);
            if (p0 != null && pn != null) {
                if (pn > p0) { _frozen = 0; return true; }
                if (s.cam !== before.cam && performance.now() - t0 > 450) {
                    if (++_frozen >= 2) {
                        [_cache.ctr, _cache.pg, _cache.pct].forEach(e => { if (e) _bad.add(e); });
                        _cache.ctr = _cache.pg = _cache.pct = null; _cache.t = 0; _frozen = 0;
                    }
                    return true;
                }
            } else if (s.sig !== before.sig) return true;
        }
        return false;
    }

    async function advancePage(before, onlyLearned, id) {
        const names = Object.keys(METHODS).filter(n => cfg.manga ? !WEST.includes(n) : !MANGA.includes(n));
        const learned = cfg.manga ? cfg.methodM : cfg.method;
        const has = learned && names.includes(learned);
        const list = has ? (onlyLearned ? [learned] : [learned, ...names.filter(n => n !== learned)]) : names;
        for (const name of list) {
            if (!alive(id)) return false;
            try { if (!METHODS[name]()) continue; } catch (e) { continue; }
            const ok = await waitChange(before, id, has && name === learned ? 1100 : 650);
            if (ok) {
                const k = cfg.manga ? 'methodM' : 'method';
                if (cfg[k] !== name) { cfg[k] = name; saveCfg(); }
                return true;
            }
        }
        return false;
    }

    async function settle(id) {
        const maxIt = isPerf() ? 6 : 12;
        const step = isPerf() ? 70 : 50;
        let prev = camSig(), same = 0;
        for (let i = 0; i < maxIt && alive(id); i++) {
            await sleep(step);
            const c = camSig();
            if (c === prev) { if (++same >= 2) return; } else { same = 0; prev = c; }
        }
    }

    // 4.20.41: o leitor oficial usa 8 s como espera padrão no registro normal.
    // Mantemos 10 s por página para dar margem ao registro nativo do Ink.
    // O tempo vale tanto para o leitor por páginas quanto para a rolagem contínua.
    const SAFE_PAGE_DWELL_MS = 10000;
    const effSpeed = () => 1;
    function dwellFor(st) { return SAFE_PAGE_DWELL_MS; }
    const userIdle = () => Date.now() - lastUser > 1800;
    const paused = () => document.hidden || BubbleSorter.isOpen || !userIdle();

    async function humanWait(ms, st, id) {
        let left = ms, last = performance.now(), ui = 0;
        const uiEvery = isPerf() ? 600 : 250;
        while (alive(id) && left > 0) {
            await sleep(Math.min(isPerf() ? 160 : 120, Math.max(20, left)));
            const now = performance.now(), dt = now - last; last = now;
            if (paused()) { setStatus('⏸ Em pausa…'); continue; }
            left -= dt;
            if (now - ui > uiEvery) { ui = now; setStatus(`📖 ${stateLabel(st)} · próximo em ${Math.max(0, left / 1000).toFixed(1)}s`); }
        }
    }

    const visited = new Set();
    const pathOf = h => { try { return new URL(h, location.href).pathname; } catch (e) { return ''; } };
    const normNextText = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const RX_END_BTN = /^(?:proxima\s+em\s+\d+\s*(?:s|seg(?:undo)?s?)|proximo\s+capitulo|next\s+chapter|chapter\s+next)$/i;
    const RX_NEXT_LABEL = /(?:proximo\s+capitulo|proxima\s+leitura|ler\s+a\s+proxima(?:\s+leitura)?|next\s+chapter|chapter\s+next)/i;
    let endBtnCache = null, endBtnScanAt = 0, endBtnScanPath = '';

    function findEndBtn() {
        const path = location.pathname;
        if (path !== endBtnScanPath) {
            endBtnScanPath = path;
            endBtnScanAt = 0;
            endBtnCache = null;
        }
        const now = performance.now();
        if (now - endBtnScanAt < 180) return endBtnCache && endBtnCache.isConnected ? endBtnCache : null;
        endBtnScanAt = now;
        endBtnCache = null;
        const mine = $('ink-panel');
        const visible = el => {
            if (!el || (mine && mine.contains(el)) || el.disabled || el.hidden || el.getAttribute('aria-disabled') === 'true') return false;
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0)) return false;
            for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
                const cs = getComputedStyle(p);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        };
        for (const el of $$('button,a,[role=button],input[type=button],input[type=submit]')) {
            const t = normNextText([el.textContent || '', el.getAttribute('aria-label') || '', el.title || '', el.getAttribute('data-testid') || ''].join(' '));
            if (t.length < 120 && (RX_END_BTN.test(t) || RX_NEXT_LABEL.test(t)) && visible(el)) { endBtnCache = el; break; }
        }
        // Alguns layouts do Ink usam um botão de ícone com rel/aria indicando o próximo.
        if (!endBtnCache) {
            const el = document.querySelector('a[rel="next"],button[rel="next"],[aria-label*="next" i],[title*="next" i],[aria-label*="próxim" i],[title*="próxim" i]');
            if (visible(el)) endBtnCache = el;
        }
        return endBtnCache;
    }

    // A tela "HQ FINALIZADA" é uma página de detalhes/review, não uma página do leitor.
    // O próprio título basta para encerrar a rolagem: comentários e recomendações nunca
    // devem ser tratados como páginas do quadrinho. O botão "Ler a próxima" é procurado
    // separadamente e só é usado quando Auto-próx está ligado.
    function isFinishedWorkLanding() {
        // 4.20.42: só olha elementos do SITE. Antes lia o texto da página inteira, e o próprio
        // painel do Ink escreve "✓ HQ finalizada…" no status, o que travava o início da leitura seguinte.
        try {
            for (const el of document.querySelectorAll('.pre-read__kicker,.reader-celebrate__label')) {
                if (el.closest && el.closest('#ink-panel,#ink-news,#ink-order,#ink-dbg')) continue;
                if (/^\s*(?:HQ\s+FINALIZADA|VOLUME\s+FINALIZADO)\s*$/i.test(el.textContent || '')) return true;
            }
        } catch (e) { }
        return false;
    }

    function findNextEl() {
        const eb = findEndBtn();
        if (eb) return eb;
        const mine = $('ink-panel');
        const ok = el => {
            if (!el || (mine && mine.contains(el)) || el.hidden || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
            const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return false;
            for (let p = el; p && p.nodeType === 1; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false; }
            return true;
        };
        const usable = a => { const p = pathOf(a.getAttribute('href') || ''); return p && p !== location.pathname && !visited.has(p); };
        const selectors = 'a,button,[role=button],input[type=button],input[type=submit]';
        for (const el of $$(selectors)) {
            const t = normNextText((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.title || '') + ' ' + (el.getAttribute('data-testid') || ''));
            if (t.length < 120 && RX_NEXT_LABEL.test(t) && ok(el)) return el;
        }
        // Links de capítulo em sequência: rel=next ou URL de leitura diferente da atual.
        for (const el of $$('a[rel="next"],a[href*="/ler/"],a[href*="capitulo" i],a[href*="chapter" i]')) {
            const label = normNextText([el.textContent || '', el.title || '', el.getAttribute('aria-label') || ''].join(' '));
            if (ok(el) && usable(el) && (el.getAttribute('rel') === 'next' || RX_NEXT_LABEL.test(label))) return el;
        }
        let head = null;
        for (const n of $$('div,span,p,h1,h2,h3,h4,section')) {
            if (n.childElementCount > 2) continue;
            if (/^\s*proximas?\s+leituras?\s*$/i.test(normNextText(n.textContent || ''))) { head = n; break; }
        }
        if (!head) return null;
        let box = head.parentElement;
        for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
            const link = $$('a[href*="/ler/"]', box).find(a => ok(a) && usable(a));
            if (link) return link;
            const img = $$('img', box).find(ok);
            if (img) return img.closest('a,button,[role=button]') || img;
        }
        return null;
    }

    // Navegação de capítulo em uma única rotina: evita cliques duplicados e só
    // confirma a troca quando a rota realmente muda para outro capítulo de leitura.
    let chapterNavBusy = false;
    const routeKey = () => location.pathname + location.search;
    const isUsableNext = el => {
        if (!el || !el.isConnected || el.disabled || el.hidden || el.getAttribute('aria-disabled') === 'true') return false;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return false;
        for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) <= 0.01) return false;
        }
        return true;
    };
    async function waitForRouteChange(from, id, ms) {
        const t0 = performance.now();
        while (alive(id) && performance.now() - t0 < ms) {
            await sleep(160);
            const now = routeKey();
            if (now !== from && location.pathname.startsWith('/ler/')) return true;
        }
        return false;
    }
    async function nextChapter(id, pre) {
        if (chapterNavBusy || !alive(id)) return false;
        chapterNavBusy = true;
        const from = routeKey(), fromPath = location.pathname;
        visited.add(fromPath);
        try {
            await sleep(350);
            if (!alive(id) || routeKey() !== from) return false;
            let el = pre && isUsableNext(pre) ? pre : findNextEl();
            if (!isUsableNext(el)) { console.info('[Ink] próximo capítulo não encontrado/visível'); return false; }
            try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { }
            // Primeiro tenta o clique DOM normal; não dispara clique de coordenadas
            // se o site já iniciou a navegação ou removeu o botão.
            try { el.click(); } catch (e) { logErr('nextChapter.click', e); }
            if (await waitForRouteChange(from, id, 2800)) {
                if (visited.has(location.pathname)) return false;
                await waitForReaderReady(id, 8000);
                if (!alive(id)) return false;
                sleepChapter();
                return true;
            }
            if (!alive(id) || routeKey() !== from || !isUsableNext(el)) return false;
            const r = el.getBoundingClientRect();
            // Fallback de toque usado no Android; só após confirmar que o DOM
            // continua na mesma rota e que o alvo ainda está disponível.
            clickAt(r.left + r.width / 2, r.top + r.height / 2);
            if (!(await waitForRouteChange(from, id, 5000))) return false;
            if (visited.has(location.pathname)) return false;
            await waitForReaderReady(id, 8000);
            if (!alive(id)) return false;
            sleepChapter();
            return true;
        } finally {
            chapterNavBusy = false;
        }
    }
    async function waitForReaderReady(id, ms) {
        const t0 = performance.now();
        let seen = false;
        while (alive(id) && performance.now() - t0 < ms) {
            await sleep(180);
            const st = readState();
            if (st.b != null || st.pg != null || st.pct != null) { seen = true; break; }
        }
        if (seen) await sleep(450);
        return seen;
    }

    let smoothOff = false, smoothRetryAt = 0;
    function scrollerEl() {
        let e = siteAt(innerWidth / 2, innerHeight * 0.45);
        while (e && e !== document.body && e !== document.documentElement) {
            let oy = ''; try { oy = getComputedStyle(e).overflowY; } catch (x) { }
            if (/(auto|scroll)/.test(oy) && e.scrollHeight > e.clientHeight + 40) return e;
            e = e.parentElement;
        }
        const se = document.scrollingElement || document.documentElement;
        return se.scrollHeight > innerHeight + 40 ? se : null;
    }
    const isRoot = el => el === (document.scrollingElement || document.documentElement);
    const atBottom = el => el.scrollTop + (isRoot(el) ? innerHeight : el.clientHeight) >= el.scrollHeight - 4;

    function moveSig() {
        let list; try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { return ''; }
        const out = [];
        for (const e of list) {
            if (e === document.documentElement || e === document.body || e.closest('#ink-panel,#ink-eye-el')) continue;
            const r = e.getBoundingClientRect();
            let tf = ''; try { tf = getComputedStyle(e).transform; } catch (x) { }
            out.push(`${r.top | 0},${r.height | 0},${tf}`);
            if (out.length >= 4) break;
        }
        return out.join(';') + `|${scrollY | 0}`;
    }

    function wheelAt(dy) {
        const r = stageRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const t = siteAt(x, y) || document.body;
        t.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window }));
    }


    // Identifica a página realmente visível no modo de rolagem.
    // Primeiro usa o elemento/imagem sob o centro da leitura (o Ink usa
    // .reader-scroll__page[data-page]); só recorre ao contador textual quando
    // não existe uma imagem identificável. Assim, contador atrasado não faz
    // duas imagens diferentes compartilharem o mesmo período de espera.
    function scrollPageToken(st, el, mode) {
        let list = [];
        try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { }
        const own = '#ink-panel,#ink-eye-el,#ink-news,#ink-order,#ink-dbg,#ink-auto-row';
        for (const hit of list) {
            if (!hit || hit === document.body || hit === document.documentElement) continue;
            if (hit.closest && hit.closest(own)) continue;

            // O leitor contínuo oficial marca cada página como .reader-scroll__page
            // e mantém o índice em data-page. Use também a origem da imagem como
            // segunda chave para cobrir leitores/layouts sem índice no DOM.
            let page = null;
            try { page = hit.closest && hit.closest('.reader-scroll__page,.comic-page,[data-page-number],[data-current-page]'); } catch (e) { }
            if (page && !(page.closest && page.closest(own))) {
                const media = page.querySelector && page.querySelector('img,canvas');
                const tag = media ? String(media.tagName || '').toUpperCase() : '';
                const src = tag === 'IMG' ? (media.currentSrc || media.src || '') : '';
                const dataPage = page.getAttribute('data-page') || page.getAttribute('data-page-number') || page.getAttribute('data-current-page') || '';
                if (dataPage || src || media) return `pagina-visivel:${dataPage}:${src.slice(-220)}:${tag}`;
            }

            for (let n = hit; n && n !== document.body; n = n.parentElement) {
                const tag = String(n.tagName || '').toUpperCase();
                if (tag !== 'IMG' && tag !== 'CANVAS' && !n.matches('.comic-page,[data-page-number],[data-current-page]')) continue;
                const r = n.getBoundingClientRect();
                if (r.width < Math.max(180, innerWidth * 0.25) || r.height < Math.max(180, innerHeight * 0.20)) continue;
                const src = tag === 'IMG' ? (n.currentSrc || n.src || '') : '';
                const dataPage = n.getAttribute('data-page-number') || n.getAttribute('data-current-page') || '';
                return `midia:${tag}:${dataPage}:${src.slice(-220)}`;
            }
        }
        if (st && st.pg != null) return `pagina:${st.pg}/${st.pgt || ''}`;
        if (st && st.pct != null) return `progresso:${st.pct}`;
        const top = mode === 'scroll' && el
            ? (isRoot(el) ? (window.scrollY || el.scrollTop || 0) : el.scrollTop)
            : (window.scrollY || 0);
        const stride = Math.max(320, innerHeight * 0.85);
        return `trecho:${Math.floor(top / stride)}`;
    }

    async function smoothRun(id) {
        if (cfg.voice) return 'cont';
        if (readState().b != null) return 'none';
        let el = scrollerEl(), mode = el ? 'scroll' : 'wheel';
        let pos = el ? el.scrollTop : 0, last = performance.now(), ramp = 0, lastUi = 0, bottomSince = 0, lastH = el ? el.scrollHeight : 0;
        let wacc = 0, sig0 = moveSig(), lastMove = performance.now(), lastMoveCheck = lastMove, triedWheel = !el;
        let pageToken = scrollPageToken(readState(), el, mode);
        let pageDwellLeft = SAFE_PAGE_DWELL_MS;
        while (alive(id)) {
            await new Promise(r => requestAnimationFrame(r));
            if (!alive(id)) return 'cont';
            const now = performance.now(), dt = Math.min(100, now - last); last = now;
            if (cfg.voice) return 'cont';
            if (paused()) {
                ramp = 0;
                if (el && mode === 'scroll') pos = el.scrollTop;
                lastMove = now;
                if (now - lastMoveCheck >= 100) { sig0 = moveSig(); lastMoveCheck = now; }
                if (now - lastUi > 400) { lastUi = now; setStatus('⏸ Em pausa…'); }
                continue;
            }
            const currentState = readState();
            const currentPageToken = scrollPageToken(currentState, el, mode);
            if (currentPageToken !== pageToken) {
                pageToken = currentPageToken;
                pageDwellLeft = SAFE_PAGE_DWELL_MS;
                ramp = 0;
                if (el && mode === 'scroll') pos = el.scrollTop;
                wacc = 0;
                lastMove = now;
                if (now - lastUi > 200) { lastUi = now; setStatus(`📖 ${stateLabel(currentState)} · próximo em ${(SAFE_PAGE_DWELL_MS / 1000).toFixed(1)}s`); }
                continue;
            }
            if (pageDwellLeft > 0) {
                pageDwellLeft = Math.max(0, pageDwellLeft - dt);
                if (now - lastUi > 250) {
                    lastUi = now;
                    setStatus(`📖 ${stateLabel(currentState)} · próximo em ${(pageDwellLeft / 1000).toFixed(1)}s`);
                }
                continue;
            }
            if (cfg.auto && findEndBtn()) return 'cont';
            ramp = Math.min(1, ramp + dt / 700);
            const pxs = innerHeight * 0.15 * effSpeed() * (0.25 + 0.75 * ramp);
            const step = pxs * dt / 1000; // 1x fixo: sem aceleração/reversão aleatória do modo Ansiedade
            if (mode === 'scroll') {
                if (!el.isConnected) { el = scrollerEl(); if (!el) { mode = 'wheel'; continue; } pos = el.scrollTop; }
                if (Math.abs(el.scrollTop - pos) > 3) pos = el.scrollTop;
                pos = Math.max(0, pos + step); el.scrollTop = pos;
                if (el.scrollTop < pos - 2) pos = el.scrollTop;
            } else {
                wacc += step;
                if (Math.abs(wacc) >= 3) { wheelAt(wacc); wacc = 0; }
            }
            if (now - lastMoveCheck >= 100) {
                lastMoveCheck = now;
                const sg = moveSig();
                if (sg !== sig0) { sig0 = sg; lastMove = now; }
            }
            if (now - lastMove > 1600) {
                const s = readState();
                if (nearEnd(s) || (mode === 'scroll' && atBottom(el))) {
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                    continue;
                }
                if (mode === 'scroll' && !triedWheel) { triedWheel = true; mode = 'wheel'; lastMove = now; wacc = 0; continue; }
                smoothOff = true;
                smoothRetryAt = Date.now() + 12000; // tenta de novo: o leitor pode terminar de carregar depois
                return 'none';
            } else bottomSince = 0;
            if (mode === 'scroll') {
                if (atBottom(el)) {
                    if (el.scrollHeight !== lastH) { lastH = el.scrollHeight; bottomSince = 0; continue; }
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                } else bottomSince = 0;
                lastH = el.scrollHeight;
            }
            if (now - lastUi > 500) { lastUi = now; setStatus(`📖 ${stateLabel(readState())} · rolando em ritmo fixo (1×)`); }
        }
        return 'cont';
    }

    async function mainLoop() {
        const finishedLandingAtStart = isFinishedWorkLanding();
        const nextAtStart = finishedLandingAtStart && cfg.auto ? findEndBtn() : null;
        if (finishedLandingAtStart && !cfg.auto) {
            setStatus('✓ HQ finalizada. Ative Auto-próx para abrir a próxima leitura, ou entre manualmente em outro capítulo.');
            return;
        }
        if (!isInkReaderRoute() && !(finishedLandingAtStart && cfg.auto && nextAtStart)) {
            setStatus(finishedLandingAtStart
                ? '✓ HQ finalizada. Não encontrei o botão “Ler a próxima”.'
                : '⚠ Abra uma HQ e entre no leitor antes de iniciar a leitura automática.');
            return;
        }
        const id = ++runId;
        // Iniciar a leitura é uma ação explícita do usuário; não herda uma pausa
        // causada pelo evento de toque/atalho que acionou este próprio comando.
        lastUser = 0;
        running = true;
        smoothOff = false; // uma falha anterior não pode desativar a rolagem nas próximas leituras
        smoothRetryAt = 0;
        let activePath = location.pathname + location.search;
        refreshPanel(); keepAwake(true); sleepArm(); kaStart();
        let stuck = 0, endFails = 0;
        visited.clear();
        try {
            while (alive(id)) {
                const currentPath = location.pathname + location.search;
                if (currentPath !== activePath) {
                    activePath = currentPath;
                    smoothOff = false; // tenta novamente no capítulo recém-aberto
                    smoothRetryAt = 0;
                    stuck = 0;
                    endFails = 0;
                }
                if (smoothOff && smoothRetryAt && Date.now() >= smoothRetryAt) smoothOff = false;
                // Quando o Ink substitui o leitor pela tela "HQ FINALIZADA",
                // encerra a leitura do capítulo ou usa o botão explícito "Ler a próxima".
                // Nunca continua rolando a caixa de comentário nem recomendações.
                if (isFinishedWorkLanding()) {
                    const next = cfg.auto ? findEndBtn() : null;
                    if (cfg.auto && next) {
                        setStatus('✓ HQ finalizada. Abrindo a próxima leitura…');
                        if (await nextChapter(id, next)) { stuck = 0; endFails = 0; continue; }
                        if (!alive(id)) break;
                        finish('✓ HQ finalizada. O botão “Ler a próxima” não respondeu.');
                        return;
                    }
                    finish(cfg.auto
                        ? '✓ HQ finalizada. Não encontrei o botão “Ler a próxima”.'
                        : '✓ HQ finalizada. Ative Auto-próx para abrir a próxima leitura.');
                    return;
                }
                if (cfg.auto) {
                    const eb = findEndBtn();
                    if (eb) {
                        setStatus('✓ Fim do capítulo. Próximo…');
                        if (await nextChapter(id, eb)) { stuck = 0; endFails = 0; continue; }
                        if (!alive(id)) break;
                        if (++endFails >= 3) { finish('✓ Fim, mas "Próxima" não respondeu.'); return; }
                        await sleep(1000); continue;
                    }
                }
                if (!cfg.voice && !smoothOff) {
                    const r = await smoothRun(id);
                    if (!alive(id)) break;
                    if (r === 'cont') continue;
                    if (r === 'end') {
                        for (let i = 0; i < 15 && alive(id) && !(cfg.auto && findEndBtn()); i++) await sleep(200);
                        if (!alive(id)) break;
                        if (cfg.auto && findEndBtn()) continue;
                        if (cfg.auto) {
                            setStatus('✓ Fim. Próximo…');
                            if (await nextChapter(id)) { stuck = 0; continue; }
                            if (!alive(id)) break;
                            finish('✓ Fim, mas próximo cap. não encontrado.'); return;
                        }
                        finish('✓ Chegou ao fim.'); return;
                    }
                }
                const st = readState();
                if (cfg.voice) await narrate(st, id);
                else await humanWait(dwellFor(st), st, id);
                if (!alive(id)) break;
                if (cfg.auto && findEndBtn()) continue;
                await settle(id);
                if (!alive(id)) break;
                await sleep(rnd(30, 140));
                const before = readState();
                const end = nearEnd(before);
                const ok = await advancePage(before, end, id);
                if (!alive(id)) break;
                if (ok) { stuck = 0; continue; }
                if (end) {
                    await sleep(900);
                    if (alive(id) && await advancePage(readState(), true, id)) { stuck = 0; continue; }
                    if (!alive(id)) break;
                    if (cfg.auto) {
                        setStatus('✓ Fim. Próximo…');
                        if (await nextChapter(id)) { stuck = 0; continue; }
                        if (!alive(id)) break;
                        finish('✓ Fim, mas próximo cap. não encontrado.'); return;
                    }
                    finish('✓ Chegou ao fim.'); return;
                }
                // Evita encerrar a leitura por 3 falhas seguidas de detecção/avanço
                // (contadores do Ink podem sumir ou atualizar com atraso no Android).
                // A cada 3 falhas, invalida os caches e tenta novamente; só encerra
                // após uma sequência longa sem qualquer sinal de progresso.
                if (++stuck === 3) {
                    _cache.ctr = _cache.pg = _cache.pct = null;
                    _cache.t = 0;
                    setStatus('↻ Avanço não confirmado. Rechecando o leitor e tentando novamente…');
                }
                if (stuck >= 10) { finish('Não consegui avançar após várias tentativas.'); return; }
            }
        } catch (e) {
            logErr('mainLoop', e);
            finish('⚠ Erro interno na leitura (veja o console: [Ink])');
        } finally {
            if (id === runId) { running = false; refreshPanel(); keepAwake(false); kaStop(); }
        }
    }

    const finish = msg => { running = false; runId++; cancelSpeech(); musDuck(false); setStatus(msg); refreshPanel(); keepAwake(false); kaStop(); };
    const stop = msg => { if (!running) return; running = false; runId++; cancelSpeech(); musDuck(false); setStatus(msg || 'Parado.'); refreshPanel(); keepAwake(false); kaStop(); };

    let wakeLock = null, wakeLockPromise = null, wakeLockWanted = false;
    async function keepAwake(on) {
        wakeLockWanted = !!on;
        if (!on) {
            const current = wakeLock; wakeLock = null;
            if (current) { try { await current.release(); } catch (e) { } }
            return;
        }
        if (!navigator.wakeLock || document.hidden || wakeLock || wakeLockPromise) return;
        const request = navigator.wakeLock.request('screen');
        wakeLockPromise = request;
        try {
            const lock = await request;
            if (wakeLockPromise === request) wakeLockPromise = null;
            // Uma solicitação pendente pode terminar depois de parar; só conserva o bloqueio
            // se a leitura ainda estiver ativa (inclusive se uma nova leitura já tiver começado).
            if (!wakeLockWanted || !running || document.hidden) {
                try { await lock.release(); } catch (e) { }
                return;
            }
            wakeLock = lock;
            lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
        } catch (e) {
            if (wakeLockPromise === request) wakeLockPromise = null;
        }
    }
    document.addEventListener('visibilitychange', () => { if (running && !document.hidden) keepAwake(true); });

    /* ================================================================== *
     *  9. VOZ / TTS
     * ================================================================== */
    const TTS = window.speechSynthesis || null;
    let voices = [];
    const loadVoices = () => { try { voices = TTS ? TTS.getVoices() : []; } catch (e) { voices = []; } };
    if (TTS) { loadVoices(); try { TTS.addEventListener('voiceschanged', () => { loadVoices(); fillVoices(); }); } catch (e) { } }

    const VRATES = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.7, 2];
    const isNatural = v => /natural|neural|online/i.test(v.name);
    // vozes do idioma escolhido no OCR (pt / en / ja)
    function ptVoices() {
        const vl = curLang().vl;
        const all = voices.filter(v => new RegExp('^' + vl + '([-_]|$)', 'i').test(v.lang));
        const pref = vl === 'pt' ? all.filter(v => /^pt[-_]BR$/i.test(v.lang)) : (vl === 'en' ? all.filter(v => /^en[-_]US$/i.test(v.lang)) : []);
        return (pref.length ? pref : all).slice().sort((a, b) => isNatural(b) - isNatural(a));
    }
    const currentVoice = () => { const l = ptVoices(); return l.find(v => v.name === cfg.vname) || l[0] || null; };
    const ttsLang = () => ({ pt: 'pt-BR', en: 'en-US', ja: 'ja-JP' }[curLang().vl] || 'pt-BR');

    function mkUtt(text) {
        const u = new SpeechSynthesisUtterance(text);
        const v = currentVoice();
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = ttsLang();
        u.rate = cfg.vrate || 1; u.pitch = 1;
        return u;
    }
    function chunk(t) {
        const out = []; let cur = '';
        for (const x of t.split(/(?<=[.!?…。！？])\s*/)) {
            if (!x) continue;
            if (cur && (cur + ' ' + x).length > 200) { out.push(cur); cur = x; }
            else cur = cur ? cur + ' ' + x : x;
        }
        if (cur) out.push(cur);
        return out;
    }
    // dicionário de pronúncia: uma regra por linha, no formato palavra=como falar
    function applyDict(text) {
        const map = new Map();
        for (const line of String(cfg.dict || '').split('\n')) {
            const i = line.indexOf('=');
            const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
            if (i > 0 && k && v) map.set(k.toLowerCase(), v);
        }
        if (!map.size) return text;
        const alt = [...map.keys()].sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu'), m => map.get(m.toLowerCase()) || m);
    }
    let lastSpoken = '';
    function repeatLine() {
        if (!TTS || !lastSpoken) { setStatus('Ainda não há fala para repetir'); return; }
        if (running) stop('🔁 Leitura pausada para repetir a fala');
        cancelSpeech();
        for (const p of chunk(applyDict(lastSpoken))) { try { TTS.speak(mkUtt(p)); } catch (e) { } }
    }
    async function speak(text, id) {
        if (!TTS) return;
        try { if (TTS.paused) TTS.resume(); } catch (e) { }
        lastSpoken = text;
        for (const p of chunk(applyDict(text))) {
            if (!alive(id)) break;
            await new Promise(res => {
                let done = false, wd = 0;
                const fin = () => { if (done) return; done = true; clearTimeout(wd); res(); };
                const u = mkUtt(p);
                u.onend = fin; u.onerror = fin;
                wd = setTimeout(() => { try { if (TTS.speaking) TTS.cancel(); } catch (e) { } fin(); }, 5000 + p.length * 180 / (cfg.vrate || 1));
                try { TTS.speak(u); } catch (e) { fin(); }
            });
        }
    }
    const cancelSpeech = () => { try { if (TTS) TTS.cancel(); } catch (e) { } };

    /* ================================================================== *
     * 10. OCR  (a captura de tela depende da extensão/app: window.postMessage inkCap)
     * ================================================================== */
    const OCR = { worker: null, promise: null, lang: '', generation: 0 };
    const ocrBase = () => {
        let b = window.__inkOcrBase || (document.documentElement.dataset && document.documentElement.dataset.inkOcr) || '';
        if (!b) { try { if (chrome && chrome.runtime && chrome.runtime.getURL) b = chrome.runtime.getURL('ocr'); } catch (e) { } }
        return b.replace(/\/$/, '');
    };
    function ocrWorker() {
        const lang = cfg.ocrLang || 'por';
        if (OCR.lang !== lang) {
            const old = OCR.worker;
            OCR.worker = null;
            OCR.promise = null;
            OCR.lang = lang;
            OCR.generation++;
            if (old) { try { old.terminate(); } catch (e) { } }
        }
        if (OCR.worker) return Promise.resolve(OCR.worker);
        if (OCR.promise) return OCR.promise;

        const generation = OCR.generation;
        const requestedLang = lang;
        const promise = (async () => {
            if (typeof Tesseract === 'undefined') throw new Error('Tesseract não carregou (precisa da extensão).');
            setStatus('⏳ Carregando OCR…');
            const base = ocrBase();
            const opts = { logger: () => { }, errorHandler: e => console.warn('[Ink-OCR]', e) };
            if (base) { opts.workerPath = base + '/worker.min.js'; opts.corePath = base; opts.langPath = base; opts.gzip = true; }
            const worker = await Tesseract.createWorker(requestedLang, 1, opts);

            // Uma carga antiga pode terminar depois de o usuário trocar o idioma.
            if (generation !== OCR.generation || requestedLang !== (cfg.ocrLang || 'por')) {
                try { await worker.terminate(); } catch (e) { }
                return ocrWorker();
            }
            await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1', user_defined_dpi: '300' });
            if (generation !== OCR.generation || requestedLang !== (cfg.ocrLang || 'por')) {
                try { await worker.terminate(); } catch (e) { }
                return ocrWorker();
            }
            OCR.worker = worker;
            return worker;
        })();

        OCR.promise = promise;
        promise.catch(() => {
            if (OCR.generation === generation && OCR.promise === promise) {
                OCR.promise = null;
                OCR.lang = '';
            }
        });
        return promise;
    }

    let capSeq = 0;
    const capWait = new Map();
    window.addEventListener('message', e => {
        const d = e.data;
        if (e.source !== window || !d || !d.inkCapRes) return;
        const f = capWait.get(d.inkCapRes);
        if (f) { capWait.delete(d.inkCapRes); f(d); }
    });
    function capture() {
        return new Promise((res, rej) => {
            const id = ++capSeq;
            const t = setTimeout(() => { capWait.delete(id); rej(new Error('captura não respondeu (precisa da extensão)')); }, 5000);
            capWait.set(id, d => { clearTimeout(t); d.err ? rej(new Error(d.err)) : res(d.data); });
            window.postMessage({ inkCap: id }, '*');
        });
    }
    async function captureRetry() {
        try { return await capture(); }
        catch (e) {
            if (/MAX_CAPTURE|quota|per second|captura não respondeu/i.test(e.message || '')) { await sleep(700); return capture(); }
            throw e;
        }
    }

    const RX_UI = /leitura\s*autom[aá]tica|modo\s*meninas|audiolivro|pr[oó]ximo\s*cap|conforto|desempenho|mang[aá]\s*:|pausar|ler\s*sozinho|em\s*pausa\s*|aba\s*oculta|voc[eê]\s*mexendo/i;
    const isJpn = () => cfg.ocrLang === 'jpn';

    function cleanLine(l, relaxed) {
        if (!l || !l.bbox) return null;
        const t = (l.text || '').replace(/[^\p{L}\p{N}\s.,!?…:;'"’“”()–—%。、！？「」ー-]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (RX_UI.test(t)) return null;
        const letters = (t.match(/\p{L}/gu) || []).length;
        const conf = l.confidence != null ? l.confidence : 100;
        if (letters < 2 || letters < t.length * 0.45 || conf < (relaxed ? 28 : 35)) return null;
        const ws = t.split(' ').filter(w => /\p{L}/u.test(w));
        if (!isJpn() && !ws.some(w => w.length >= 2)) return null;
        return { bbox: l.bbox, text: t };
    }
    function joinLines(ls) {
        const lh = Math.max(10, ...ls.map(l => l.bbox.y1 - l.bbox.y0));
        ls = ls.slice().sort((a, b) => {
            const ay = (a.bbox.y0 + a.bbox.y1) / 2, by = (b.bbox.y0 + b.bbox.y1) / 2;
            if (Math.abs(ay - by) > lh * 0.6) return ay - by;
            return cfg.manga ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0;
        });
        let out = '';
        for (const l of ls) {
            if (!out) out = l.text;
            else if (/\p{L}-$/u.test(out)) out = out.slice(0, -1) + l.text;
            else out += (isJpn() ? '' : ' ') + l.text;
        }
        return out;
    }
    function toSpeech(t) {
        t = t.replace(/\s+/g, ' ').trim();
        if (RX_UI.test(t)) return '';
        if (isJpn()) t = t.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。！？])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。！？])/gu, '');
        const up = (t.match(/\p{Lu}/gu) || []).length, lo = (t.match(/\p{Ll}/gu) || []).length;
        if (up >= 3 && up > 3 * lo) t = t.toLowerCase().replace(/(^|[.!?…]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
        return t.replace(/\.{3,}/g, '…').replace(/([!?])[!?]+/g, '$1');
    }

    // balão "sem sentido": só onomatopeia, letras soltas ou lixo do OCR
    const RX_ONO = /^(b+o+m+|k+r+a+|s+p+l+a+s+h+|t+h+u+d+|g+r+r+|h+m+p+h*|a+r+g+h+|z+z+z+|b+a+n+g+|c+r+a+s+h+|p+o+w+|s+m+a+c+k+|w+h+a+m+)$/i;
    function isJunk(t) {
        if (isJpn()) return (t.match(/\p{L}/gu) || []).length < 1;
        const toks = t.split(/\s+/).map(w => w.replace(/[^\p{L}]/gu, '')).filter(Boolean);
        if (!toks.length) return true;
        const letters = toks.join('').length;
        if (letters < 2) return true;
        const bad = w => w.length <= 1 || RX_ONO.test(w) || /^(\p{L})\1{2,}$/iu.test(w) || (w.length >= 3 && !/[aeiouyáéíóúâêôãõà]/i.test(w));
        return toks.filter(bad).length / toks.length >= 0.7;
    }

    async function ocrView() {
        for (let i = 0; i < 3; i++) {
            const t = await ocrOnce();
            if (t) return t;
            if (i < 2) { if (!running) break; await sleep(550); }
        }
        return '';
    }

    async function ocrOnce() {
        const w = await ocrWorker();
        const pe = (() => {
            let list = [];
            try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { }
            for (const e of list) {
                if (e === document.documentElement || e === document.body) break;
                if (e.closest && e.closest('#ink-panel,#ink-eye-el,#ink-dbg')) continue;
                if (e.tagName === 'IMG' || e.tagName === 'CANVAS') return e;
            }
            return null;
        })();
        const panel = $('ink-panel');
        const eye = $('ink-eye-el');
        const hidden = [];
        [panel, eye].forEach(el => { if (!el) return; hidden.push({ el, vis: el.style.visibility }); el.style.visibility = 'hidden'; });
        let shot;
        try {
            if (hidden.length) await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            shot = await captureRetry();
        } finally {
            hidden.forEach(({ el, vis }) => { el.style.visibility = vis; });
        }
        if (typeof shot !== 'string' || !shot) throw new Error('captura retornou uma imagem vazia');
        const img = new Image(); img.src = shot; await img.decode();
        if (!(img.naturalWidth > 0 && img.naturalHeight > 0 && innerWidth > 0 && innerHeight > 0)) {
            throw new Error('a imagem capturada tem dimensões inválidas');
        }
        const kx = img.naturalWidth / innerWidth, ky = img.naturalHeight / innerHeight;
        let x0 = 0, y0 = 0, x1 = innerWidth, y1 = innerHeight;
        if (pe) {
            const r = pe.getBoundingClientRect();
            x0 = Math.max(r.left, 0); y0 = Math.max(r.top, 0); x1 = Math.min(r.right, innerWidth); y1 = Math.min(r.bottom, innerHeight);
        }
        const sx = x0 * kx, sy = y0 * ky, sw = (x1 - x0) * kx, sh = (y1 - y0) * ky;
        if (!(sw > 0 && sh > 0 && Number.isFinite(sw) && Number.isFinite(sh))) return '';
        const sc = Math.min(4, Math.max(2, 2000 / sw));
        const pad = 16;
        const c = document.createElement('canvas');
        c.width = Math.round(sw * sc) + pad * 2; c.height = Math.round(sh * sc) + pad * 2;
        const g = c.getContext('2d');
        if (!g || !c.width || !c.height) throw new Error('não consegui preparar a imagem para o OCR');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, sx, sy, sw, sh, pad, pad, sw * sc, sh * sc);
        const rr = await w.recognize(c, {}, { blocks: true, text: true });
        const lines = (rr.data.lines || []).map(l => cleanLine(l, true)).filter(Boolean);
        if (!lines.length) return '';
        const cx = (innerWidth / 2 - x0) * kx * sc + pad, cy = (innerHeight * 0.45 - y0) * ky * sc + pad;
        const dist = l => { const b = l.bbox; return Math.hypot(Math.max(b.x0 - cx, 0, cx - b.x1), Math.max(b.y0 - cy, 0, cy - b.y1)); };
        const sorted = lines.slice().sort((a, b) => dist(a) - dist(b));
        const seed = sorted[0];
        const lh = seed.bbox.y1 - seed.bbox.y0;
        const sel = lines.filter(l => {
            const a = l.bbox, b = seed.bbox;
            return Math.abs(a.y0 - b.y0) < lh * 2 || Math.abs(a.y1 - b.y1) < lh * 2;
        });
        return toSpeech(joinLines(sel));
    }

    async function narrate(st, id) {
        try { await narrate0(st, id); }
        finally { musDuck(false); }
    }
    async function narrate0(st, id) {
        musDuck(true);
        while (alive(id) && paused()) { setStatus('⏸ Em pausa…'); await sleep(200); }
        if (!alive(id) || (cfg.auto && findEndBtn())) return;
        await settle(id);
        if (!alive(id)) return;
        setStatus(`🔎 ${stateLabel(st)} · lendo…`);
        let text = '';
        try { text = await ocrView(); }
        catch (e) { if (alive(id)) finish('🎧 Erro: ' + (e.message || e)); return; }
        if (!alive(id)) return;
        if (!text) { setStatus(`🎧 ${stateLabel(st)} · sem texto`); await humanWait(600, st, id); return; }
        if (cfg.skipJunk && isJunk(text)) { setStatus(`🧹 ${stateLabel(st)} · pulei (sem sentido)`); await humanWait(500, st, id); return; }
        setStatus(`🎧 ${text.length > 70 ? text.slice(0, 67) + '…' : text}`);
        await speak(text, id);
        if (alive(id)) await sleep(250);
    }

    /* ================================================================== *
     * 11. MÚSICA — YouTube (iframe embed) + Drive (Apps Script)
     * ================================================================== */
    const MUS = { list: [], cur: -1, audio: null, blob: null, shuffle: false };
    try { MUS.list = JSON.parse(localStorage.getItem('ink_music_list') || '[]'); } catch (e) { }
    const musVol = () => cfg.musicVol == null ? 0.6 : cfg.musicVol;
    const musStatus = t => { const el = $('ink-music-status'); if (el && el.textContent !== t) el.textContent = t; };
    const DUCK_PCT = 12;

    /* ---- YouTube: player oficial embutido, controlado por postMessage (sem baixar nada) ---- */
    const YT = { active: false, ready: false, playing: false, ducked: false, frame: null, timer: 0 };
    const ytPct = () => YT.ducked ? Math.min(DUCK_PCT, Math.round(musVol() * 100)) : Math.round(musVol() * 100);

    function ytCmd(func, args) {
        try {
            if (YT.frame && YT.frame.contentWindow)
                YT.frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
        } catch (e) { }
    }

    function ytParse(u) {
        u = (u || '').trim();
        if (!u) return null;
        if (/^[\w-]{11}$/.test(u)) return { id: u, list: '' };
        if (/^(PL|UU|OL|FL|RD)[\w-]{10,}$/.test(u)) return { id: '', list: u };
        try {
            const x = new URL(/^https?:/i.test(u) ? u : 'https://' + u);
            const list = x.searchParams.get('list') || '';
            let id = '';
            if (/(^|\.)youtu\.be$/.test(x.hostname)) id = x.pathname.slice(1).split('/')[0];
            else if (/(^|\.)youtube(-nocookie)?\.com$/.test(x.hostname)) {
                id = x.searchParams.get('v') || '';
                const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(x.pathname);
                if (!id && m) id = m[1];
            } else return null;
            if (id && !/^[\w-]{11}$/.test(id)) id = '';
            return (id || list) ? { id, list } : null;
        } catch (e) { return null; }
    }

    function ytStop() {
        clearTimeout(YT.timer);
        const box = $('ink-yt-box');
        if (box) box.textContent = '';
        YT.active = false; YT.ready = false; YT.playing = false; YT.ducked = false; YT.frame = null;
        musPaintBtn();
    }

    function ytLoad() {
        const inp = $('ink-yt-url');
        const p = ytParse(inp ? inp.value : cfg.ytUrl);
        if (!p) { musStatus('⚠ Link do YouTube inválido'); return; }
        cfg.ytUrl = inp ? inp.value.trim() : cfg.ytUrl; saveCfg();
        if (MUS.audio && !MUS.audio.paused) MUS.audio.pause();
        ytStop();
        const q = new URLSearchParams({ enablejsapi: '1', autoplay: '1', playsinline: '1', rel: '0', origin: location.origin });
        if (p.list) q.set('list', p.list);
        const f = document.createElement('iframe');
        f.src = `https://www.youtube.com/embed/${p.id || 'videoseries'}?${q}`;
        f.allow = 'autoplay; encrypted-media; picture-in-picture';
        f.referrerPolicy = 'strict-origin-when-cross-origin';
        f.title = 'YouTube';
        f.addEventListener('load', () => {
            try { f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'); } catch (e) { }
            setTimeout(() => ytCmd('setVolume', [ytPct()]), 900);
        });
        $('ink-yt-box').appendChild(f);
        YT.frame = f; YT.active = true; YT.playing = true;
        musStatus('⏳ Carregando YouTube…');
        musPaintBtn();
        YT.timer = setTimeout(() => { if (!YT.ready) musStatus('⚠ O player não respondeu. O site pode estar bloqueando o YouTube.'); }, 8000);
    }

    window.addEventListener('message', e => {
        if (!YT.frame || e.source !== YT.frame.contentWindow) return;
        let d = e.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
        if (!d || typeof d !== 'object') return;
        if (!YT.ready) { YT.ready = true; clearTimeout(YT.timer); ytCmd('setVolume', [ytPct()]); musStatus('🎵 YouTube'); }
        const s = d.event === 'onStateChange' ? d.info : (d.info && d.info.playerState);
        if (typeof s === 'number') { YT.playing = s === 1 || s === 3; musPaintBtn(); }
        const vd = d.info && d.info.videoData;
        if (vd && vd.title) musStatus('🎵 ' + vd.title);
    });

    // avisa se o CSP do site bloquear o iframe do YouTube
    document.addEventListener('securitypolicyviolation', e => {
        if (/youtube/i.test(e.blockedURI || '')) musStatus('⚠ O site bloqueou o player do YouTube (CSP).');
    });

    /* ---- Drive ---- */
    async function musApi(action, data) {
        if (!cfg.musicUrl) throw new Error('URL do app da web não configurada');
        const r = await fetch(cfg.musicUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action, key: cfg.musicKey || '', ...data })
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.err || 'erro no Drive');
        return j;
    }
    function musSetList(l) {
        MUS.list = l || [];
        try { localStorage.setItem('ink_music_list', JSON.stringify(MUS.list)); } catch (e) { }
        musPaintList();
    }
    async function musSync() {
        try { musStatus('☁ Sincronizando…'); const j = await musApi('sync'); musSetList(j.list); musStatus(`☁ ${j.list.length} faixa(s)`); }
        catch (e) { musStatus('⚠ ' + (e.message || e)); }
    }
    function musAudio() {
        if (!MUS.audio) {
            const a = new Audio();
            a.preload = 'auto'; a.volume = musVol();
            a.addEventListener('ended', () => musNext(1));
            a.addEventListener('play', musPaintBtn);
            a.addEventListener('pause', musPaintBtn);
            MUS.audio = a;
        }
        return MUS.audio;
    }
    // Baixa o volume da música (YouTube ou Drive) enquanto o audiolivro fala
    function musDuck(on) {
        if (on && cfg.duck === false) return;
        if (YT.active) {
            if (on && !YT.ducked) { YT.ducked = true; ytCmd('setVolume', [ytPct()]); }
            else if (!on && YT.ducked) { YT.ducked = false; ytCmd('setVolume', [ytPct()]); }
        }
        const a = MUS.audio;
        if (!a || !a.src || a.paused) return;
        if (on) { if (a._ducked) return; a._ducked = true; a._preVol = a.volume; a.volume = Math.min(a.volume, 0.12); }
        else if (a._ducked) { a._ducked = false; a.volume = a._preVol != null ? a._preVol : musVol(); a._preVol = null; }
    }
    // fade do timer de sono: f vai de 1 (volume normal) até 0
    function musFade(f) {
        f = Math.min(1, Math.max(0, f));
        if (YT.active) ytCmd('setVolume', [Math.round(ytPct() * f)]);
        const a = MUS.audio;
        if (a && a.src && !a._ducked) a.volume = Math.min(1, Math.max(0, musVol() * f));
    }
    function musPauseAll() {
        if (YT.active) { ytCmd('pauseVideo'); YT.playing = false; }
        if (MUS.audio && !MUS.audio.paused) MUS.audio.pause();
        musPaintBtn();
    }
    async function musPlay(i) {
        const t = MUS.list[i];
        if (!t) return;
        if (YT.active) ytStop();
        const a = musAudio();
        MUS.cur = i; musPaintList();
        try {
            let src = t.url;
            if (t.fid) {
                musStatus('⏳ Baixando…');
                const j = await musApi('file', { fid: t.fid });
                if (MUS.cur !== i) return;
                const bin = atob(j.b64), u8 = new Uint8Array(bin.length);
                for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
                if (MUS.blob) URL.revokeObjectURL(MUS.blob);
                MUS.blob = URL.createObjectURL(new Blob([u8], { type: j.mime || 'audio/mpeg' }));
                src = MUS.blob;
            }
            a.src = src;
            await a.play();
            musStatus('🎵 ' + t.title);
        } catch (e) {
            if (MUS.cur !== i) return;
            if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) { musStatus('⚠ Toque ▶ para tocar'); return; }
            musStatus('⚠ ' + (e.message || e));
        }
    }
    function musNext(d) {
        if (YT.active) { ytCmd(d > 0 ? 'nextVideo' : 'previousVideo'); return; }
        const n = MUS.list.length;
        if (!n) return;
        if (MUS.shuffle && n > 1) { let j; do { j = Math.floor(Math.random() * n); } while (j === MUS.cur); musPlay(j); return; }
        const base = MUS.cur < 0 ? (d > 0 ? -1 : 0) : MUS.cur;
        musPlay(((base + d) % n + n) % n);
    }
    function musToggle() {
        if (YT.active) {
            ytCmd(YT.playing ? 'pauseVideo' : 'playVideo');
            YT.playing = !YT.playing; musPaintBtn(); return;
        }
        const a = musAudio();
        if (!a.src) { if (MUS.list.length) musPlay(Math.max(0, MUS.cur)); else musStatus('Cole um link do YouTube ou sincronize o Drive'); return; }
        if (a.paused) a.play().catch(() => { }); else a.pause();
    }
    function musVolStep(d) {
        cfg.musicVol = Math.min(1, Math.max(0, Math.round((musVol() + d) * 10) / 10));
        saveCfg();
        if (YT.active) ytCmd('setVolume', [ytPct()]);
        if (MUS.audio) { if (MUS.audio._ducked) MUS.audio._preVol = cfg.musicVol; else MUS.audio.volume = cfg.musicVol; }
        musPaintBtn();
    }
    function musPaintBtn() {
        const playing = YT.active ? YT.playing : !!(MUS.audio && !MUS.audio.paused && MUS.audio.src);
        const p = $('ink-music-play');
        if (p) p.textContent = playing ? '⏸' : '▶';
        const v = $('ink-music-vol');
        if (v) v.textContent = Math.round(musVol() * 100) + '%';
    }
    function musPaintList() {
        const box = $('ink-music-list');
        if (!box) return;
        box.textContent = MUS.list.length ? '' : 'Sem faixas';
        MUS.list.forEach((t, i) => {
            const row = document.createElement('div');
            row.className = 'ia-trk' + (i === MUS.cur ? ' on' : '');
            const b = document.createElement('button');
            b.className = 'ia-trk-t'; b.textContent = t.title; b.title = t.title;
            b.onclick = () => musPlay(i);
            row.appendChild(b);
            box.appendChild(row);
        });
    }

    /* ================================================================== *
     * 12. MISSÕES
     * ================================================================== */
    const meta = { on: false, done: 0, seen: new Set() };
    const metaKey = st => { const c = st.p != null ? st.p : st.pg; return c == null ? null : location.pathname + '#' + c; };

    function metaToggle() {
        if (meta.on) {
            meta.on = false;
            metaPaint();
            setStatus('🎯 Missão pausada');
            return;
        }
        meta.on = true;
        meta.done = 0;
        meta.seen.clear();
        // A página atual é apenas o ponto de partida; a missão conta as próximas
        // páginas visitadas, inclusive durante navegação manual (sem iniciar o leitor).
        const k = metaKey(readState());
        if (k) meta.seen.add(k);
        metaPaint();
        setStatus(`🎯 Missão iniciada: leia ${cfg.metaGoal} páginas`);
    }
    function metaTick() {
        if (document.hidden) return;
        // Não depender de `running`: a missão também deve acompanhar a leitura manual.
        if (!meta.on || !location.pathname.startsWith('/ler/')) return;
        const k = metaKey(readState());
        if (!k || meta.seen.has(k)) return;
        meta.seen.add(k);
        meta.done++;
        if (meta.done >= cfg.metaGoal) {
            meta.on = false;
            metaPaint();
            const msg = `🏆 Missão cumprida: ${meta.done}/${cfg.metaGoal} páginas`;
            if (running) finish(msg); else setStatus(msg);
            return;
        }
        metaPaint();
    }
    setInterval(metaTick, 500);
    function metaPaint() {
        setText($('ink-meta-lbl'), meta.on ? `${meta.done}/${cfg.metaGoal}` : 'Ligar meta');
        const b = $('ink-meta-btn');
        if (b) b.classList.toggle('on', meta.on);
    }

    /* ================================================================== *
     * 12a. NOVIDADES 4.5.0
     * ================================================================== */

    /* ---- Copiar / compartilhar (no app usa o menu "Compartilhar" do Android) ---- */
    async function copyText(t) {
        try { await navigator.clipboard.writeText(t); return true; } catch (e) { }
        try {
            const ta = document.createElement('textarea');
            ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(ta); ta.focus(); ta.select();
            const ok = document.execCommand('copy'); ta.remove();
            return !!ok;
        } catch (e) { return false; }
    }
    const nativeApp = () => !!(window.InkNative && typeof window.InkNative.share === 'function');
    async function shareText(t) {
        if (!t) return;
        if (nativeApp()) { try { window.InkNative.share(t); return; } catch (e) { } }
        if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
        setStatus(await copyText(t) ? '📋 Copiado (compartilhar não disponível aqui)' : '⚠ Não consegui compartilhar');
    }
    const shareChapter = () => shareText(`${(document.title || 'Ink').trim()}\n${location.href}`);
    const copyCantada = async () => {
        if (!cfg.girl || !TICK.cur) return;
        setStatus(await copyText(TICK.cur) ? '💘 Cantada copiada! (💬 envia pra alguém)' : '⚠ Não consegui copiar');
    };

    /* ---- Continuar de onde parou ---- */
    let _lastRec = '';
    const READ_RESUME = { busy: false };
    function trackRead() {
        if (READ_RESUME.busy || document.hidden || !location.pathname.startsWith('/ler/')) return;
        const st = readState();
        const label = stateLabel(st);
        const path = location.pathname + location.search;
        const sig = path + '|' + label;
        if (sig === _lastRec) return;
        _lastRec = sig;
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const item = { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${label}`, t: Date.now() };
        cfg.last = item;
        const wk = workKey() || location.pathname;
        const hist = Array.isArray(cfg.readHistory[wk]) ? cfg.readHistory[wk] : [];
        const historyChanged = !hist.length || hist[0].path !== path || hist[0].page !== item.page;
        if (historyChanged) cfg.readHistory[wk] = [item, ...hist.filter(x => !(x.path === path && x.page === item.page))].slice(0, 40);
        const hk = Object.keys(cfg.readHistory); while (hk.length > 80) delete cfg.readHistory[hk.shift()];
        saveCfg(); contPaint(); if (historyChanged) historyPaint();
    }
    function contPaint() {
        Prep.paint();
        const b = $('ink-cont'); if (!b) return;
        const l = cfg.last;
        const here = location.pathname + location.search;
        const hide = !l || !l.path || l.path === here;
        if (b.hidden !== hide) b.hidden = hide;
        if (hide) return;
        const s = b.querySelector('span'), v = '↩ Continuar: ' + l.label;
        if (s && s.textContent !== v) { s.textContent = v; b.title = l.label; }
    }
    function goContinue() {
        if (!cfg.last || !cfg.last.path) return;
        try { sessionStorage.setItem('ink_resume', JSON.stringify(cfg.last)); } catch (e) { }
        location.href = cfg.last.path;
    }

    /* ---- Favoritos ---- */
    function favAdd() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra uma página de leitura para favoritar'); return; }
        const path = location.pathname + location.search;
        const st = readState();
        const page = stateLabel(st);
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const inp = $('ink-fav-note'), note = inp ? inp.value.trim().slice(0, 80) : '';
        const fav = { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${page}`, note, t: Date.now() };
        cfg.favs = [fav, ...(cfg.favs || []).filter(f => !(f.path === path && f.label === fav.label))].slice(0, 50);
        if (inp) inp.value = '';
        saveCfg(); favPaint(); setStatus('⭐ Favorito salvo');
    }
    function favPaint() {
        const box = $('ink-fav-list'); if (!box) return;
        box.textContent = '';
        (cfg.favs || []).forEach(f => {
            const row = document.createElement('div'); row.className = 'ia-row';
            const go = document.createElement('button'), del = document.createElement('button');
            go.className = del.className = 'ia-chip'; go.style.flex = '4';
            go.textContent = f.label + (f.note ? ' — ' + f.note : ''); go.title = go.textContent;
            del.textContent = '✕'; del.title = 'Apagar favorito';
            go.onclick = () => { try { sessionStorage.setItem('ink_resume', JSON.stringify(f)); } catch (e) { } location.href = f.path; };
            del.onclick = () => { cfg.favs = cfg.favs.filter(x => x !== f); saveCfg(); favPaint(); };
            row.append(go, del); box.appendChild(row);
        });
    }

    /* ---- Marcadores, lista Ler depois e histórico por obra ---- */
    function currentReadItem() {
        const path = location.pathname + location.search;
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const st = readState();
        return { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 60)} · ${stateLabel(st)}`, t: Date.now() };
    }
    function bookmarkAdd() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra uma página de leitura para marcar'); return; }
        const note = ($('ink-bookmark-note')?.value || '').trim().slice(0,100);
        const item = { ...currentReadItem(), note };
        cfg.bookmarks = [item, ...(cfg.bookmarks || []).filter(x => x.path !== item.path)].slice(0,200);
        if ($('ink-bookmark-note')) $('ink-bookmark-note').value = '';
        saveCfg(); bookmarkPaint(); setStatus('📍 Marcador salvo');
    }
    function readLaterAdd(path, label) {
        const item = { path: path || location.pathname + location.search, label: (label || document.title || 'Capítulo').slice(0,100), t: Date.now() };
        if (!item.path || !/^\//.test(item.path)) { setStatus('⚠ Não consegui identificar o capítulo'); return; }
        cfg.readLater = [item, ...(cfg.readLater || []).filter(x => x.path !== item.path)].slice(0,200);
        saveCfg(); laterPaint(); setStatus('📚 Adicionado à lista Ler depois');
    }
    function laterAddCurrent() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra um capítulo ou use Adicionar capítulos listados'); return; }
        readLaterAdd(location.pathname + location.search, document.title);
    }
    function paintLinks(box, items, empty, removeFn) {
        if (!box) return; box.textContent = '';
        if (!items.length) { box.textContent = empty; return; }
        items.slice(0,30).forEach((it, idx) => {
            const row = document.createElement('div'); row.className = 'ia-row';
            const go = document.createElement('button'), del = document.createElement('button');
            go.className = del.className = 'ia-chip'; go.style.flex='4'; del.style.flex='0 0 42px';
            go.textContent = (it.label || it.path || 'Item') + (it.note ? ' — ' + it.note : '');
            go.title = go.textContent;
            go.onclick = () => { try { sessionStorage.setItem('ink_resume', JSON.stringify(it)); } catch(e){} location.href = it.path; };
            del.textContent = '✕'; del.title = 'Remover'; del.onclick = () => { removeFn(it,idx); };
            row.append(go,del); box.appendChild(row);
        });
    }
    function bookmarkPaint() {
        paintLinks($('ink-bookmark-list'), cfg.bookmarks || [], 'Nenhum marcador salvo', (it) => { cfg.bookmarks = cfg.bookmarks.filter(x=>x!==it); saveCfg(); bookmarkPaint(); });
    }
    function laterPaint() {
        paintLinks($('ink-later-list'), cfg.readLater || [], 'Lista vazia', (it) => { cfg.readLater = cfg.readLater.filter(x=>x!==it); saveCfg(); laterPaint(); });
    }
    function historyPaint() {
        const box = $('ink-history-list'); if (!box) return;
        const wk = workKey() || location.pathname; const items = cfg.readHistory[wk] || [];
        paintLinks(box, items, 'Sem histórico registrado para esta obra', (it) => { cfg.readHistory[wk] = items.filter(x=>x!==it); saveCfg(); historyPaint(); });
    }

    /* ---- Atalhos de teclado (Alt+Shift+tecla) ---- */
    function hotkeys(e) {
        if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
        const f = {
            KeyP: () => $('ink-go') && $('ink-go').click(),
            KeyV: () => toggleVoice(),
            KeyR: () => repeatLine(),
            KeyS: () => favAdd(),
            KeyM: () => { cfg.min = !cfg.min; saveCfg(); applyMin(); }
        }[e.code];
        if (!f) return;
        e.preventDefault(); e.stopPropagation(); f();
    }

    /* ---- Mangá automático: segue o botão MANGÁ do próprio leitor do Ink ---- */
    const SITE = { sig: '', noBtn: 0 };
    const siteShown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('#ink-panel,#ink-news,#ink-auto-row,#ink-order-bar,.bz-order'); };
    const siteLabel = b => `${b.getAttribute('aria-label') || ''} ${b.title || ''}`;
    function siteBtnOn(b) {
        for (const a of ['aria-pressed', 'aria-checked', 'aria-selected']) { const v = b.getAttribute(a); if (v === 'true') return true; if (v === 'false') return false; }
        if (/(^|\s|--|__)(is-)?(active|on|selected|ativo)(\s|$)/i.test(b.getAttribute('class') || '')) return true;
        // sem marcação: o botão aceso tem fundo; compara com os vizinhos
        const fundo = e => { const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(e).backgroundColor); if (!m) return 0; const v = m[1].split(/[,\s/]+/).filter(Boolean); return v.length > 3 ? parseFloat(v[3]) : 1; };
        const eu = fundo(b), outros = [...b.parentElement.children].filter(x => x !== b).map(fundo);
        if (outros.length) {
            if (eu > Math.min(...outros) + 0.03) return true;
            if (eu + 0.03 < Math.max(...outros)) return false;
        }
        return null;
    }
    // 'manga', 'hq' ou null (não dá pra saber agora, ex.: controles escondidos)
    function siteMode() {
        if (!location.pathname.startsWith('/ler/')) return null;
        const btns = $$('button,[role=button],[role=radio],[role=tab]').filter(siteShown);
        const mb = btns.find(b => /^[^\p{L}]*mang[aá][^\p{L}]*$/iu.test(txt(b)) || /(modo|leitura|dire[cç][aã]o)[^|]{0,20}mang[aá]/i.test(siteLabel(b)));
        if (mb) { const on = siteBtnOn(mb); return on === false ? 'hq' : 'manga'; }
        // sem botão MANGÁ: só conclui que é HQ se a barra de modos de página estiver na tela
        const zoom = btns.find(b => /ligar\s*bubble\s*zoom/i.test(siteLabel(b)) && !/desligar/i.test(siteLabel(b)));
        const group = zoom && zoom.parentElement, next = group && group.nextElementSibling;
        return next && $$('button', next).filter(siteShown).length >= 2 ? 'hq' : null;
    }
    function setMode(m) {
        const manga = m === 'manga';
        if (cfg.manga === manga) return;
        cfg.manga = manga; saveCfg(); workSave();
        try { OrderBar.sync(); } catch (e) { }
        refreshPanel();
        setStatus(manga ? '📖 Mangá ativado automaticamente' : '📚 HQ ativado automaticamente');
    }
    // só age quando o site muda, para o botão do painel continuar valendo se você trocar na mão
    function siteTick() {
        if (Prep.on) return;
        const m = siteMode();
        if (!m) { SITE.noBtn = 0; return; }
        // a barra pode aparecer aos poucos: HQ só vale depois de confirmado duas vezes
        if (m === 'hq' && ++SITE.noBtn < 2) return;
        if (m === 'manga') SITE.noBtn = 0;
        const sig = location.pathname + '|' + m;
        if (sig === SITE.sig) return;
        SITE.sig = sig;
        setMode(m);
    }

    /* ---- Por obra ---- */
    const WORK = { path: '', key: '' };
    function applyWork(k) {
        if (!cfg.perWork || !k) return;
        const w = cfg.works[k]; if (!w) return;
        cfg.speed = 1; // velocidade fixa também ao restaurar configurações por obra
        if (typeof w.manga === 'boolean' && w.manga !== cfg.manga) { cfg.manga = w.manga; try { OrderBar.sync(); } catch (e) { } }
        saveCfg(); refreshPanel();
    }
    function workTick() {
        if (location.pathname === WORK.path) return;
        WORK.path = location.pathname;
        if (!location.pathname.startsWith('/ler/') && RX_OBRA.test(location.pathname)) {
            try { sessionStorage.setItem('ink_work', location.pathname); sessionStorage.setItem('ink_work_title', (document.title || '').trim().slice(0, 60)); } catch (e) { }
        }
        const k = workKey();
        if (k !== WORK.key) { WORK.key = k; applyWork(k); }
    }

    /* ---- Timer de sono ---- */
    const SLEEP_MIN = [0, 15, 30, 45, 60, 90];
    const SLEEP_CAP = [0, 1, 2, 3, 5];
    const SLEEP = { endAt: 0, caps: 0, fading: false, t0: 0 };
    const FADE_MS = 20000;
    function sleepArm() {
        SLEEP.fading = false;
        SLEEP.endAt = cfg.sleepMin ? Date.now() + cfg.sleepMin * 60000 : 0;
        SLEEP.caps = cfg.sleepCaps | 0;
    }
    function sleepChapter() {
        if (SLEEP.caps > 0 && --SLEEP.caps === 0 && !SLEEP.fading) { SLEEP.fading = true; SLEEP.t0 = Date.now(); }
    }
    function sleepTick() {
        const st = $('ink-sl-st');
        const now = Date.now();
        if (!running) {
            if (SLEEP.fading) { SLEEP.fading = false; musFade(1); }
            if (st && st.textContent) st.textContent = '';
            return;
        }
        if (!SLEEP.fading && SLEEP.endAt && now >= SLEEP.endAt) { SLEEP.fading = true; SLEEP.t0 = now; }
        if (SLEEP.fading) {
            const f = 1 - (now - SLEEP.t0) / FADE_MS;
            setText(st, '😴 Apagando o som…');
            if (f <= 0) {
                SLEEP.fading = false; SLEEP.endAt = 0; SLEEP.caps = 0;
                stop('😴 Timer de sono: boa noite!');
                musPauseAll(); musFade(1);
            } else musFade(f);
            return;
        }
        if (!st) return;
        const parts = [];
        if (SLEEP.endAt) { const s = Math.max(0, Math.round((SLEEP.endAt - now) / 1000)); parts.push(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }
        if (SLEEP.caps > 0) parts.push(`${SLEEP.caps} cap.`);
        setText(st, parts.length ? '😴 Restam ' + parts.join(' · ') : '');
    }
    setInterval(sleepTick, 1000);
    const stepIn = (arr, cur, d) => { const i = Math.max(0, arr.indexOf(cur)); return arr[Math.min(arr.length - 1, Math.max(0, i + d))]; };

    /* ---- Filtro de olho automático por horário ---- */
    const EYEA = { last: null };
    function eyeWant() {
        const h = new Date().getHours(), a = cfg.eyeFrom | 0, b = cfg.eyeTo | 0;
        if (a === b) return false;
        return a < b ? (h >= a && h < b) : (h >= a || h < b);
    }
    function eyeAutoTick() {
        if (!cfg.eyeAuto) { EYEA.last = null; return; }
        const w = eyeWant();
        if (EYEA.last !== w) {
            EYEA.last = w;
            if (cfg.eye !== w) { cfg.eye = w; saveCfg(); applyEye(); refreshPanel(); }
        }
    }

    /* ---- Tela de bloqueio (Media Session + áudio silencioso) ---- */
    const KA = { a: null };
    function silentUrl() {
        const sr = 8000, n = sr, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
        const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
        w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
        w(36, 'data'); v.setUint32(40, n, true);
        for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
        return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    }
    function mediaMeta() {
        const ms = navigator.mediaSession; if (!ms) return;
        try {
            ms.playbackState = running ? 'playing' : 'paused';
            if (typeof MediaMetadata !== 'undefined') ms.metadata = new MediaMetadata({
                title: (document.title || 'Ink').trim().slice(0, 80), artist: 'Ink Leitor', album: running ? stateLabel(readState()) : 'Parado'
            });
        } catch (e) { }
    }
    function kaStart() {
        if (cfg.media === false) return;
        try {
            if (!KA.a) { KA.a = new Audio(silentUrl()); KA.a.loop = true; KA.a.volume = 0.02; }
            KA.a.play().catch(() => { });
        } catch (e) { }
        mediaMeta();
    }
    function kaStop() {
        try { if (KA.a) KA.a.pause(); } catch (e) { }
        mediaMeta();
    }
    function mediaInit() {
        const ms = navigator.mediaSession; if (!ms) return;
        const set = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) { } };
        set('play', () => { if (!running) mainLoop(); });
        set('pause', () => stop('Parado.'));
        set('stop', () => stop('Parado.'));
        set('nexttrack', () => musNext(1));
        set('previoustrack', () => musNext(-1));
    }

    /* ---- Estatísticas e sequência ---- */
    const STAT = { seen: new Set(), n: 0, day: '' };
    const dkey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const dayOf = k => cfg.stats.days[k] || (cfg.stats.days[k] = { pages: 0, secs: 0 });
    const activeDay = x => !!x && ((x.secs || 0) >= 60 || (x.pages || 0) >= 3);
    function fmtT(s) { s = s | 0; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h${String(m).padStart(2, '0')}` : (m ? `${m} min` : `${s}s`); }
    function streakN() {
        const D = cfg.stats.days; const d = new Date();
        if (!activeDay(D[dkey(d)])) d.setDate(d.getDate() - 1);
        let n = 0;
        while (activeDay(D[dkey(d)]) && n < 4000) { n++; d.setDate(d.getDate() - 1); }
        return n;
    }
    function pruneStats() {
        const ks = Object.keys(cfg.stats.days).sort();
        if (ks.length > 120) ks.slice(0, ks.length - 120).forEach(k => delete cfg.stats.days[k]);
    }
    function statsPaint() {
        const box = $('ink-stats'); if (!box) return;
        const D = cfg.stats.days, t = D[dkey()] || { pages: 0, secs: 0 };
        let tp = 0, ts = 0;
        for (const k in D) { tp += D[k].pages || 0; ts += D[k].secs || 0; }
        const sr = streakN();
        const lines = [
            `Hoje: ${t.pages} págs · ${fmtT(t.secs)}`,
            `🎯 Meta diária: ${Math.min(t.pages, cfg.dailyGoal)}/${cfg.dailyGoal} páginas`,
            `Total: ${tp} págs · ${fmtT(ts)}`,
            `🔥 Sequência: ${sr} dia${sr === 1 ? '' : 's'}`
        ];
        const vals = [];
        for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); vals.push((D[dkey(d)] || {}).secs || 0); }
        const mx = Math.max(60, ...vals);
        // só redesenha quando algum número mudou de verdade
        const sig = lines.join('|') + '|' + vals.map(v => Math.max(6, Math.round(v / mx * 100)) + fmtT(v)).join(',');
        if (box.dataset.sig === sig) return;
        box.dataset.sig = sig;
        box.textContent = '';
        lines.forEach(s => { const d = document.createElement('div'); d.textContent = s; box.appendChild(d); });
        const bars = document.createElement('div'); bars.className = 'ia-bars';
        vals.forEach(v => { const s = document.createElement('span'); s.style.height = Math.max(6, Math.round(v / mx * 100)) + '%'; s.title = fmtT(v); bars.appendChild(s); });
        box.appendChild(bars);
    }
    // Missões de evento: classifica objetivos por tipo e nunca mistura HQs com páginas.
    const EVENT_MISSIONS = { items: [], target: 0, active: false, lastScan: 0 };
    // Uma HQ só é considerada concluída quando o Ink exibe a tela final real.
    // O título funciona como chave para não contar duas vezes a mesma tela.
    const EVENT_BOOK_COMPLETIONS = new Set();
    function detectFinishedBook() {
        let panel = null;
        try {
            panel = document.querySelector('.pre-read__copy');
            const kicker = panel?.querySelector('.pre-read__kicker');
            if (!panel || !kicker || !/^HQ\s+finalizada$/i.test(txt(kicker))) return false;
            const title = txt(panel.querySelector('.pre-read__title'));
            if (!title) return false;
            const key = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const bookMissions = EVENT_MISSIONS.items.filter(item => item.type === 'books');
            if (!bookMissions.length || EVENT_BOOK_COMPLETIONS.has(key)) return false;
            EVENT_BOOK_COMPLETIONS.add(key);
            let changed = false;
            for (const item of bookMissions) {
                const before = Number.isFinite(item.current) ? item.current : 0;
                item.current = Math.min(item.goal, before + 1);
                item.remaining = Math.max(0, item.goal - item.current);
                changed = true;
            }
            if (changed) {
                paintEventMissions();
                setStatus(`✓ HQ concluída: ${title}. Progresso das missões de conclusão atualizado.`);
            }
            return changed;
        } catch (e) { logErr('event-book-finish', e); return false; }
    }
    function observeFinishedBooks() {
        if (!document.body || window.__inkBookFinishObserver) return;
        const check = () => detectFinishedBook();
        window.__inkBookFinishObserver = new MutationObserver(coalesce(check, 250));
        window.__inkBookFinishObserver.observe(document.body, { childList: true, subtree: true });
        check();
    }
    const EVENT_PAGE_RE = /(?:\b(?:ler|leia|leitura|read|reading)\b[^\d]{0,90}(\d{1,4})\s*(?:p[aá]g(?:ina)?s?|pages?)|(\d{1,4})\s*(?:p[aá]g(?:ina)?s?|pages?)[^.!]{0,90}\b(?:ler|leia|leitura|read|reading)\b)/i;
    const EVENT_BOOK_RE = /\b(?:terminar|termine|concluir|conclua|finalizar|finalize|complete|finish)\b[^.!]{0,90}\b(\d{1,3})\s*(?:hqs?|quadrinhos|mangas?|mang[aá]s|volumes?|edi[cç][oõ]es|issues?|comics?|books?)\b|\b(\d{1,3})\s*(?:hqs?|quadrinhos|mangas?|mang[aá]s|volumes?|edi[cç][oõ]es|issues?|comics?|books?)\b[^.!]{0,90}\b(?:terminar|concluir|finalizar|complete|finish)\b/i;
    const EVENT_MISSION_HINT = /\b(?:miss[aã]o|mission|ler|leia|leitura|read|reading|terminar|termine|concluir|conclua|finalizar|complete|finish|fac[cç][aã]o|faction|her[oó]i|hero|cole[cç][aã]o|collection)\b/i;
    function eventScanRoots() {
        const roots = [], seen = new Set();
        const add = root => {
            if (!root || seen.has(root)) return;
            seen.add(root); roots.push(root);
            let all = [];
            try { all = root.querySelectorAll('*'); } catch (e) { }
            for (const el of all) {
                if (el.shadowRoot) add(el.shadowRoot);
                if (el.tagName === 'IFRAME') { try { if (el.contentDocument) add(el.contentDocument); } catch (e) { } }
            }
        };
        add(document);
        return roots;
    }
    function eventProgress(text, candidate, goal) {
        let current = null;
        const fraction = String(text || '').match(/(?:^|\D)(\d{1,4})\s*\/\s*(\d{1,4})(?:\D|$)/);
        if (fraction && Number(fraction[2]) === goal && Number(fraction[1]) <= goal) current = Number(fraction[1]);
        let progress = null;
        try { progress = candidate.querySelector('progress,[role="progressbar"]'); } catch (e) { }
        if (progress) {
            const max = Number(progress.max || progress.getAttribute('aria-valuemax') || goal);
            const val = Number(progress.value ?? progress.getAttribute('aria-valuenow'));
            if (Number.isFinite(val) && Number.isFinite(max) && max > 0) current = Math.min(goal, Math.max(0, Math.round(val / max * goal)));
        }
        return current;
    }
    function scanEventMissions(force = false) {
        const now = Date.now();
        if (!force && (document.hidden || isInkReaderRoute())) return EVENT_MISSIONS.items;
        if (!force && now - EVENT_MISSIONS.lastScan < 1800) return EVENT_MISSIONS.items;
        EVENT_MISSIONS.lastScan = now;
        const found = [], seen = new Set();
        for (const root of eventScanRoots()) {
            let elements = [];
            try { elements = root.querySelectorAll('li,article,[role="listitem"],[class*="mission" i],[class*="quest" i],[class*="task" i],div,section'); } catch (e) { continue; }
            for (const el of elements) {
                if (el.closest && el.closest('#ink-panel')) continue;
                let raw = '';
                try { raw = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(); } catch (e) { }
                if (!raw || raw.length < 5 || raw.length > 650 || !EVENT_MISSION_HINT.test(raw)) continue;
                const pageMatch = raw.match(EVENT_PAGE_RE);
                const bookMatch = raw.match(EVENT_BOOK_RE);
                if (!pageMatch && !bookMatch) continue;
                // Prefere o menor cartão que ainda contenha a descrição e o contador.
                let parentText = '';
                try { parentText = (el.parentElement?.innerText || el.parentElement?.textContent || '').replace(/\s+/g, ' ').trim(); } catch (e) { }
                if (parentText && parentText.length <= 650 && parentText.length > raw.length &&
                    ((pageMatch && EVENT_PAGE_RE.test(parentText)) || (bookMatch && EVENT_BOOK_RE.test(parentText)))) continue;
                try { if (el.getClientRects && !el.getClientRects().length) continue; } catch (e) { }
                const type = bookMatch ? 'books' : 'pages';
                const goal = Number(bookMatch ? (bookMatch[1] || bookMatch[2]) : (pageMatch[1] || pageMatch[2]));
                if (!goal || goal > 10000) continue;
                const current = eventProgress(raw, el, goal);
                const requiresContext = /(fac[cç][aã]o|faction|her[oó]i|hero|cole[cç][aã]o|collection)/i.test(raw);
                const key = `${type}:${raw.toLowerCase()}:${goal}`;
                if (seen.has(key)) continue;
                seen.add(key);
                found.push({ type, title: raw.slice(0, 180), goal, current,
                    remaining: current == null ? null : Math.max(0, goal - current),
                    eligible: type === 'pages' && !requiresContext,
                    requiresContext });
                if (found.length >= 40) break;
            }
            if (found.length >= 40) break;
        }
        // Ao navegar do evento para o leitor, os cartões do evento deixam
        // de existir no DOM. Preserve a última leitura válida para permitir
        // iniciar a missão já dentro da HQ, sem perder os objetivos detectados.
        if (found.length || !isInkReaderRoute()) EVENT_MISSIONS.items = found;
        paintEventMissions();
        return EVENT_MISSIONS.items;
    }
    function paintEventMissions() {
        const box = $('ink-event-missions-list');
        const status = $('ink-event-missions-status');
        const start = $('ink-event-missions-start');
        if (!box || !status) return;
        const items = EVENT_MISSIONS.items;
        box.textContent = '';
        if (!items.length) {
            status.textContent = 'Abra a aba do evento e deixe os cartões de missão visíveis para detectar os objetivos.';
            if (start) start.disabled = true;
            return;
        }
        const pages = items.filter(x => x.type === 'pages');
        const books = items.filter(x => x.type === 'books');
        const actionable = pages.filter(x => x.eligible && x.remaining != null && x.remaining > 0);
        const maxRemaining = actionable.reduce((m, x) => Math.max(m, x.remaining), 0);
        status.textContent = `${items.length} objetivo(s) detectado(s): ${pages.length} de páginas · ${books.length} de conclusão de HQ`;
        if (start) {
            start.disabled = !EVENT_MISSIONS.active && maxRemaining <= 0;
            start.textContent = EVENT_MISSIONS.active ? '⏸ Parar missões' : '▶ Ler para cumprir missões';
        }
        items.forEach(item => {
            const row = document.createElement('div');
            row.className = 'ia-mstat';
            let detail;
            if (item.type === 'books') detail = item.current == null ? `Meta: concluir ${item.goal} HQ(s) · exige finalizar HQ(s)` : `${item.current}/${item.goal} HQ(s) concluída(s) · restante: ${item.remaining}`;
            else if (item.current == null) detail = `Meta: ${item.goal} páginas · progresso oficial não disponível; automação não será iniciada`;
            else detail = `${item.current}/${item.goal} páginas · faltam ${item.remaining}`;
            if (item.requiresContext) detail += ' · abra a HQ/facção exigida';
            row.textContent = `${item.title.slice(0, 110)} — ${detail}`;
            box.appendChild(row);
        });
    }
    // A automação de missões só pode começar dentro do leitor real.
    // Na página do evento, frações como 22/25 podem ser confundidas com
    // contadores de página pelo detector genérico do leitor.
    function isInkReaderRoute() {
        const path = String(location.pathname || '').toLowerCase();
        return /^\/(?:ler|leitor|reader)(?:\/|$)/.test(path);
    }
    function toggleEventMissionRun() {
        if (EVENT_MISSIONS.active) {
            EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
            if (running) stop('Missões pausadas.');
            paintEventMissions(); return;
        }
        const items = scanEventMissions(true);
        if (!items.length) { setStatus('Abra o evento e deixe os cartões de missão visíveis para detectar os objetivos.'); return; }
        if (!isInkReaderRoute()) {
            setStatus('Missões detectadas. Para iniciar sem ficar preso na tela do evento, abra uma HQ, entre no leitor e clique em “Ler para cumprir missões” novamente.');
            return;
        }
        const actionable = items.filter(x => x.type === 'pages' && x.eligible && x.remaining != null && x.remaining > 0);
        const remaining = actionable.reduce((m, x) => Math.max(m, x.remaining), 0);
        if (remaining <= 0) {
            const hasUnknown = items.some(x => x.type === 'pages' && x.remaining == null);
            setStatus(hasUnknown ? 'O evento não expôs o progresso oficial das páginas. Atualize o evento ou confira o contador antes de iniciar.' : 'Não há meta de páginas com progresso confirmado para automatizar. Metas de conclusão de HQ precisam ser finalizadas no fluxo normal.');
            return;
        }
        const today = (cfg.stats.days[dkey()] || {}).pages || 0;
        EVENT_MISSIONS.target = today + remaining;
        EVENT_MISSIONS.active = true;
        if (!running) mainLoop();
        setStatus(`🎯 Leitura iniciada · ${remaining} página(s) restantes conforme o contador do evento; a conclusão de HQs é acompanhada separadamente. Ritmo fixo: 10 s por página para dar margem ao registro do Ink.`);
        paintEventMissions();
    }

    function statTick() {
        STAT.n++;
        const today = dkey();
        if (STAT.day !== today) { STAT.day = today; STAT.seen.clear(); }
        if (running && !paused()) {
            const t = dayOf(dkey()); t.secs++;
            const k = metaKey(readState());
            if (k && !STAT.seen.has(k)) { STAT.seen.add(k); if (STAT.seen.size > 1) t.pages++; }
            if (STAT.n % 5 === 0) mediaMeta();
        }
        if (running && STAT.n % 10 === 0) { pruneStats(); saveCfg(); }
        if (running && cfg.tab === 'more' && !cfg.min && !document.hidden && STAT.n % 3 === 0) statsPaint();
        if (STAT.n % 3 === 0) scanEventMissions();
        if (EVENT_MISSIONS.active && running) {
            if (!isInkReaderRoute()) {
                EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
                stop('Missões pausadas: você saiu do leitor. Abra uma HQ para continuar.');
                scanEventMissions();
                return;
            }
            const pages = (cfg.stats.days[dkey()] || {}).pages || 0;
            if (pages >= EVENT_MISSIONS.target) {
                EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
                stop('✓ Meta local de leitura atingida. Atualize o evento e confirme o progresso oficial antes de coletar recompensas.');
                scanEventMissions();
            }
        }
    }
    setInterval(statTick, 1000);
    // A tela "HQ finalizada" surge após avançar da última página; tanto
    // "Ler a próxima" quanto sair passam por esse mesmo estado final.
    observeFinishedBooks();

    // Resgate automático: só aciona cartões oficialmente marcados como prontos.
    const EVENT_AUTO_CLAIM = { observer: null, states: new WeakMap(), started: false };
    function processReadyEventClaims() {
        if (!document.body) return;
        let buttons = [];
        try { buttons = document.querySelectorAll('.event-mission.is-ready .event-mission__claim'); } catch (e) { return; }
        for (const button of buttons) {
            if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') continue;
            try { if (!button.getClientRects().length) continue; } catch (e) { continue; }
            const card = button.closest('.event-mission');
            if (!card || !card.classList.contains('is-ready')) continue;
            let state = EVENT_AUTO_CLAIM.states.get(button);
            if (state && (state.done || state.pending || state.failed)) continue;
            if (!state) { state = { attempts: 0, pending: false, done: false, failed: false }; EVENT_AUTO_CLAIM.states.set(button, state); }
            state.pending = true; state.attempts++;
            try { button.click(); } catch (e) { state.pending = false; state.failed = true; logErr('event-auto-claim', e); continue; }
            // Aguarda o próprio site atualizar o cartão; no máximo duas tentativas.
            setTimeout(() => {
                const stillReady = button.isConnected && card.isConnected && card.classList.contains('is-ready') && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
                state.pending = false;
                if (!stillReady) { state.done = true; return; }
                if (state.attempts < 2) setTimeout(processReadyEventClaims, 1200);
                else { state.failed = true; console.warn('[Ink] O evento não confirmou o resgate automático; verifique a coleta.'); }
            }, 3500);
        }
    }
    function observeReadyEventClaims() {
        if (EVENT_AUTO_CLAIM.started || !document.body) return;
        EVENT_AUTO_CLAIM.started = true;
        EVENT_AUTO_CLAIM.observer = new MutationObserver(coalesce(processReadyEventClaims, 250));
        EVENT_AUTO_CLAIM.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled'] });
        processReadyEventClaims();
    }
    observeReadyEventClaims();

    /* ---- Backup das configurações ---- */
    async function backupExport() {
        const ta = $('ink-bk'); if (!ta) return;
        let orderCfg = {}; try { orderCfg = JSON.parse(localStorage.getItem('ink_ord_cfg') || '{}'); } catch (e) { }
        const { musicKey: _omitKey, ...cfgOut } = cfg;   // a chave do Apps Script não vai no backup
        const text = JSON.stringify({ app: 'ink-leitor', schema: 3, v: VERSION, exportedAt: new Date().toISOString(), cfg: cfgOut, music: MUS.list, order: orderCfg });
        ta.value = text;
        const ok = await copyText(text);
        let downloaded = false;
        if (nativeApp()) { try { window.InkNative.share(text); } catch (e) { } }
        else {
            try {
                const u = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                const a = document.createElement('a'); a.href = u; a.download = `ink-backup-${VERSION}.json`;
                document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); downloaded = true;
            } catch (e) { }
        }
        setStatus([ok ? '📋 Backup copiado' : '', downloaded ? '💾 arquivo JSON baixado' : ''].filter(Boolean).join(' · ') || '💾 Backup gerado na caixa acima.');
    }
    async function backupImport() {
        const ta = $('ink-bk'); if (!ta) return;
        try {
            const j = JSON.parse(ta.value.trim());
            if (!j || j.app !== 'ink-leitor' || !isRecord(j.cfg)) throw new Error('não parece um backup do Ink');
            const keepKey = cfg.musicKey;
            mergeConfig(j.cfg, true);
            if (!Object.prototype.hasOwnProperty.call(j.cfg, 'musicKey')) cfg.musicKey = keepKey;
            if (Array.isArray(j.music)) { try { localStorage.setItem('ink_music_list', JSON.stringify(j.music)); } catch (e) { } }
            if (j.order && typeof j.order === 'object') { try { localStorage.setItem('ink_ord_cfg', JSON.stringify(j.order)); } catch (e) { } }
            if (!await saveCfgDurable()) throw new Error('não consegui gravar o backup no armazenamento do navegador');
            setStatus('✓ Backup restaurado. Recarregando…');
            setTimeout(() => location.reload(), 700);
        } catch (e) { setStatus('⚠ Backup inválido: ' + (e.message || e)); }
    }

    /* ---- Tela cheia (app: esconde as barras do Android; navegador: Fullscreen API) ---- */
    function applyFull() {
        if (window.InkNative && typeof window.InkNative.fullscreen === 'function') {
            try { window.InkNative.fullscreen(!!cfg.full); } catch (e) { }
            return;
        }
        try {
            if (cfg.full && !document.fullscreenElement) document.documentElement.requestFullscreen();
            else if (!cfg.full && document.fullscreenElement) document.exitFullscreen();
        } catch (e) { }
    }
    function toggleFull() { cfg.full = !cfg.full; saveCfg(); applyFull(); refreshPanel(); }

    /* ================================================================== *
     * 12b. ATUALIZAÇÃO (compara com o content.js do GitHub)
     *  Extensão: o botão "Atualizar" pede ao bg.js para baixar o arquivo novo; depois F5.
     *  App (APK): a ponte nativa baixa e recarrega a página sozinha.
     *  Sem nenhum dos dois (Tampermonkey): baixa o arquivo como fallback.
     * ================================================================== */
    const UPD_URL = 'https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js';
    const UPD = { text: '', ver: '', log: null };
    const vnum = v => String(v).split('.').map(n => parseInt(n, 10) || 0);
    const vGt = (a, b) => {
        const x = vnum(a), y = vnum(b);
        for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
        return false;
    };

    let updSeq = 0;
    const updWait = new Map();
    window.addEventListener('message', e => {
        const d = e.data;
        if (e.source !== window || !d || !d.inkUpdRes) return;
        const f = updWait.get(d.inkUpdRes);
        if (f) { updWait.delete(d.inkUpdRes); f(d); }
    });
    function extSync() {   // pede ao bg.js / app para baixar e registrar o script novo
        return new Promise((res, rej) => {
            const id = ++updSeq;
            const t = setTimeout(() => { updWait.delete(id); rej(new Error('sem extensão')); }, 12000);
            updWait.set(id, d => { clearTimeout(t); d.err ? rej(new Error(d.err)) : res(d.data); });
            window.postMessage({ inkUpd: id }, '*');
        });
    }
    function downloadNew() {
        const url = URL.createObjectURL(new Blob([UPD.text], { type: 'text/javascript' }));
        const a = document.createElement('a'); a.href = url; a.download = 'content.js';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setStatus('Baixado como content.js. Troque o arquivo e recarregue.');
    }
    async function applyUpdate() {
        // PC e APK Android: guarda a versão nova e recarrega a página.
        // No próximo carregamento, o bootstrap executa a cópia guardada antes desta versão embutida.
        if (window.__INK_PC__ || window.InkNative) {
            if (!UPD.text || !UPD.ver) { setStatus('⚠ Toque em verificar atualização e tente de novo.'); return; }
            try { localStorage.setItem('ink_pc_hot', JSON.stringify({ ver: UPD.ver, text: UPD.text })); }
            catch (e) { setStatus('⚠ Não consegui guardar a atualização. Feche e abra o programa.'); return; }
            setStatus('✓ Atualizado! Reiniciando…');
            setTimeout(() => location.reload(), 600);
            return;
        }
        // Android without the native install bridge: download directly, no 12-second extension wait.
        if (/Android/i.test(navigator.userAgent) && UPD.text) {
            downloadNew();
            setStatus('⬇ content.js baixado. Importe/substitua no gerenciador de scripts e recarregue. Aplicação automática exige suporte do APK.');
            return;
        }
        setStatus('⏳ Atualizando…');
        try {
            const r = await extSync();
            if (r && r.ok) setStatus(r.src === 'app' ? '✓ Atualizado! Recarregando…' : `✓ Atualizado (${r.src}). Aperte F5 para aplicar.`);
            else setStatus('⚠ Ative "Permitir scripts de usuário" nos Detalhes da extensão e tente de novo.');
        } catch (e) {
            // A ponte InkNative pode existir para compartilhar/tela cheia, sem implementar atualização.
            // Se o comando inkUpd não responder, não bloqueia o fallback de download por causa disso.
            if (UPD.text) {
                downloadNew();
                setStatus('⬇ O app não respondeu ao pedido de instalação. Solicitei o download de content.js; importe o arquivo no gerenciador de scripts e recarregue o Ink. A instalação automática exige suporte no APK.');
            } else {
                setStatus('⚠ ' + (e.message || e));
            }
        }
    }

    const hideUpd = () => { const b = $('ink-upd'); if (b) b.hidden = true; };
    function showUpd() {
        const b = $('ink-upd'); if (!b) return;
        b.textContent = '';
        const s = document.createElement('span'); s.textContent = `⬆ Nova versão ${UPD.ver} · ver novidades`; s.style.cursor = 'pointer'; s.onclick = () => openNews();
        const dl = document.createElement('button'); dl.className = 'ia-upd-b'; dl.textContent = 'Atualizar';
        dl.onclick = applyUpdate;
        const x = document.createElement('button'); x.className = 'ia-upd-b'; x.textContent = '✕'; x.title = 'Ignorar esta versão';
        x.onclick = () => { cfg.updSkip = UPD.ver; saveCfg(); hideUpd(); };
        b.append(s, dl, x);
        b.hidden = false;
    }
    // O arquivo precisa terminar com o marcador de fim e compilar. Evita instalar uma cópia cortada.
    function validScript(t) {
        if (typeof t !== 'string' || t.length < 20000) return false;
        if (!t.trimEnd().endsWith('/*' + 'INK_EOF' + '*/')) return false;
        try { new Function(t); } catch (e) { if (e instanceof SyntaxError) return false; }   // CSP pode bloquear Function: aí só vale o marcador
        return true;
    }
    async function checkUpdate(manual) {
        try {
            if (manual) setStatus('🔄 Verificando atualização…');
            const r = await fetch(UPD_URL + '?t=' + Date.now(), { cache: 'no-store' });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const t = await r.text();
            if (!validScript(t)) throw new Error('arquivo do GitHub incompleto/cortado, não vou atualizar');
            const m = /const VERSION = '([\d.]+)'/.exec(t);
            if (!m) throw new Error('versão não encontrada no arquivo');
            UPD.text = t; UPD.ver = m[1]; UPD.log = parseCL(t);
            newsDot(); if ($('ink-news')) renderNews();
            if (vGt(m[1], VERSION)) {
                if (manual || cfg.updSkip !== m[1]) showUpd();
                if (manual) setStatus(`⬆ Nova versão ${m[1]} disponível`);
            } else {
                hideUpd();
                if (manual) setStatus(`✓ Já está na versão mais recente (${VERSION})`);
            }
        } catch (e) { if (manual) setStatus('⚠ Não consegui verificar: ' + (e.message || e)); }
    }


    /* ================================================================== *
     * 12b. NOVIDADES (o que veio de novo)
     *  A lista abaixo é lida também do arquivo NOVO no GitHub, então o painel
     *  mostra as novidades ANTES de você atualizar.
     *  REGRA: ao subir a versão, adicione uma entrada NO TOPO e mantenha JSON válido
     *  (aspas duplas, sem vírgula sobrando) entre os marcadores CL_START e CL_END.
     * ================================================================== */
    /*CL_START*/
    const CHANGELOG = [
        { "v": "4.20.46", "d": "2026-12-03", "t": [
            "Menos CPU: a detecção do contador de páginas, do botão de próximo capítulo e dos pop-ups do site passou a testar o texto antes de consultar estilos e posição dos elementos",
            "O comportamento é o mesmo; a leitura e o preparo só ficam mais leves, principalmente em celulares"
        ] },
        { "v": "4.20.45", "d": "2026-12-03", "t": [
            "Corrige o avanço por clique/toque: o clique agora atravessa o painel do Ink em vez de cair nele quando ele cobre o ponto de toque",
            "Corrige a mensagem \"Você parou em: undefined\" quando o ponto salvo não tinha rótulo",
            "No PC o painel fica translúcido durante a leitura e volta ao normal ao passar o mouse",
            "A contagem da missão de páginas não roda com a aba oculta"
        ] },
        { "v": "4.20.44", "d": "2026-12-03", "t": [
            "Remove o modo Ansiedade, que não tinha mais efeito desde o ritmo fixo de 10 s",
            "O modo Menina vem desligado por padrão em novas instalações (quem já usa mantém a escolha)",
            "O backup não inclui mais a chave do Apps Script; ao importar, a chave atual é preservada",
            "Novo atalho Alt+Shift+M para minimizar ou expandir o painel",
            "Abas do painel com aria-selected e painéis com role=tabpanel, melhorando leitores de tela",
            "A verificação de pop-ups do site pausa com a aba oculta, gastando menos bateria"
        ] },
        { "v": "4.20.43", "d": "2026-12-03", "t": [
            "Corrige a busca do botão de próximo capítulo por rel=next/aria-label, que nunca encontrava nada",
            "Atalhos Alt+Shift+I/J, Refazer pendentes e Voltar preparo agora respeitam a exclusão com o Auto Mangá/HQ",
            "Importar backup passa a gravar com carimbo novo, evitando que uma cópia antiga do IndexedDB sobrescreva o backup",
            "A varredura de missões não percorre mais a página inteira dentro do leitor nem com a aba oculta (menos CPU/bateria)",
            "Textos corrigidos: ritmo de 10 s por página e remoção de atalho de velocidade que não existe mais"
        ] },
        { "v": "4.20.42", "d": "2026-11-29", "t": [
            "Corrige: depois de aparecer \"HQ finalizada\" no painel, a próxima leitura não iniciava (o script lia o próprio texto do painel como se fosse a tela do site)",
            "Menos uso de CPU e bateria: os avisos de fim de HQ e de missão pronta rodam no máximo 4 vezes por segundo",
            "Remove código sem uso"
        ] },
        { "v": "4.20.41", "d": "2026-11-29", "t": [
            "A espera automática passa para 10 segundos por página, acima do padrão de 8 segundos usado pelo leitor do Ink no registro normal",
            "No modo de rolagem, identifica primeiro a imagem/página realmente visível e reinicia a contagem ao trocar de imagem",
            "A rolagem automática mantém ritmo fixo, sem acelerações ou reversões do modo Ansiedade",
            "O contador mostra o tempo restante correto e o modo de missões informa o novo ritmo"
        ] },
        { "v": "4.20.40", "d": "2026-11-29", "t": [
            "A tela HQ FINALIZADA encerra a rolagem mesmo se o botão Ler a próxima não for detectado na primeira verificação",
            "Não percorre comentários ou recomendações como se fossem páginas do quadrinho",
            "Auto-próx usa o botão Ler a próxima e informa quando ele não responde"
        ] },
        { "v": "4.20.39", "d": "2026-11-29", "t": [
            "No modo de rolagem, segura cada página/imagem por pelo menos 5 segundos antes de continuar",
            "Reconhece o botão Ler a próxima na tela HQ FINALIZADA e deixa de rolar comentários/recomendações como se fossem páginas do quadrinho",
            "Impede iniciar o leitor fora de uma tela de leitura válida"
        ] },
        { "v": "4.20.35", "d": "2026-11-29", "t": [
            "Leitura automática mantém cada página por cerca de 5 s, inclusive no modo de missões, para dar tempo ao Ink de registrar"
        ] },
        { "v": "4.20.34", "d": "2026-11-29", "t": [
            "O controle de velocidade do Ler sozinho agora fica logo abaixo do botão de ler, com o nome Velocidade da leitura, em vez de ficar escondido no fim da aba"
        ] },
        { "v": "4.20.33", "d": "2026-11-29", "t": [
            "A janela O que há de novo passa a mostrar as versões 4.20.31 e 4.20.32, que estavam sem registro"
        ] },
        { "v": "4.20.32", "d": "2026-11-29", "t": [
            "Corrigida a rolagem automática: durante o Ler sozinho, o painel do Ink não rola mais para baixo sozinho quando está por cima do centro da tela",
            "A leitura passa a rolar apenas a página do quadrinho, ignorando o painel e os demais elementos do próprio Ink"
        ] },
        { "v": "4.20.31", "d": "2026-11-29", "t": [
            "Corrigido: ao preparar o capítulo ou restaurar o preparo anterior, a leitura em voz alta agora é realmente parada antes de começar"
        ] },
        { "v": "4.20.28", "d": "2026-11-29", "t": [
            "No Android, Atualizar baixa content.js imediatamente em vez de esperar por uma extensão/bridge que não responde",
            "Aviso explica que instalação automática exige suporte do APK"
        ] },
        { "v": "4.20.27", "d": "2026-11-29", "t": [
            "O APK Android passa a usar o mesmo mecanismo de atualização persistente do PC, sem depender da resposta inkUpd da extensão",
            "A nova versão é guardada no localStorage e executada automaticamente após recarregar a página; a cópia embutida é substituída quando receber uma versão igual ou mais nova",
            "Se o comando nativo não responder em ambientes sem suporte a atualização persistente, o script solicita o download de content.js como alternativa"
        ] },
        { "v": "4.20.26", "d": "2026-11-29", "t": [
            "Após atualizar pelo app no celular, o leitor recarrega automaticamente para aplicar a versão nova, como no PC",
            "Mostra aviso de reinicialização antes de reabrir a página do leitor"
        ] },
        { "v": "4.20.25", "d": "2026-11-29", "t": [
            "Painel no celular mais compacto: reduzidos a altura máxima e o espaço ocupado pela navegação",
            "Controles e recursos continuam acessíveis pela rolagem interna, sem alterar o layout do computador"
        ] },
        { "v": "4.20.24", "d": "2026-11-29", "t": [
            "Corrigida a identificação da versão no cabeçalho do userscript, que estava diferente da versão interna",
            "Mantida a proteção da leitura automática contra encerramento prematuro após falhas temporárias de avanço"
        ] },
        { "v": "4.20.23", "d": "2026-11-29", "t": [
            "Corrigida a leitura automática que encerrava após apenas 3 falhas de avanço",
            "Agora revalida os contadores e tenta novamente antes de desistir, tolerando atrasos do leitor no Android"
        ] },
        { "v": "4.20.21", "d": "2026-11-29", "t": [
            "Adicionado resgate automático de recompensas para missões oficialmente marcadas como prontas",
            "O painel aguarda a atualização do evento e limita as tentativas para evitar cliques duplicados",
            "O código não altera XP nem contadores: a confirmação continua sendo feita pelo próprio Ink"
        ] },
        { "v": "4.20.20", "d": "2026-11-29", "t": [
            "Missões de conclusão de HQ agora avançam ao detectar a tela oficial HQ finalizada",
            "A conclusão é reconhecida antes da escolha entre Ler a próxima e sair, sem contar páginas comuns",
            "O título da HQ impede que a mesma tela final seja contabilizada duas vezes durante a sessão"
        ] },
        { "v": "4.20.19", "d": "2026-11-28", "t": [
            "Corrigido o arraste das bolhas: os eventos de movimento e soltura acompanham o elemento que está sob o ponteiro",
            "O preparo agora reproduz a mudança de alvo durante o gesto, permitindo que o ordenador reconheça a posição de destino"
        ] },
        { "v": "4.20.18", "d": "2026-11-29", "t": [
            "Corrigido o clique em Ler sozinho para preservar a aba que já estava selecionada no painel",
            "O botão compacto de leitura usa a mesma proteção e não propaga o clique para a navegação",
            "Iniciar, pausar ou retomar a leitura não força a abertura da aba Mais"
        ] },
        { "v": "4.20.17", "d": "2026-11-29", "t": [
            "Corrigido o início das missões na página do evento: agora a leitura só começa dentro do leitor de HQ",
            "Evita confundir frações dos cartões do evento (como 22/25) com contadores de página do leitor",
            "Se sair do leitor durante uma missão, o modo de missão é pausado em vez de continuar preso na tela do evento",
            "A orientação do painel informa que é necessário abrir uma HQ e entrar no leitor antes de iniciar a missão",
            "Os objetivos detectados no evento são preservados ao navegar para o leitor, permitindo iniciar a missão sem perder a lista"
        ] },
        { "v": "4.20.16", "d": "2026-11-29", "t": [
            "Separadas missões de leitura de páginas e missões de conclusão de HQs/volumes",
            "O detector reconhece objetivos como Terminar 2 HQs e apresenta o progresso sem convertê-los em páginas",
            "A automação de leitura só inicia com progresso de páginas exposto pelo evento; metas sem contador e metas de conclusão de HQ não iniciam leitura genérica",
            "O encerramento informa que a meta local precisa ser confirmada no contador oficial do evento"
        ] },
        { "v": "4.20.15", "d": "2026-11-29", "t": [
            "Corrigida a detecção de missões: agora examina cartões menores, iframes de mesma origem e shadow roots abertos",
            "Reconhecimento de metas de leitura com variações de texto e progresso exposto em barras ou frações",
            "Metas de facção, herói e coleção também entram no acompanhamento, respeitando a necessidade de abrir o conteúdo correto",
            "A varredura manual força uma nova leitura da página do evento antes de iniciar a automação"
        ] },
        { "v": "4.20.29", "d": "2026-11-29", "t": [
            "Corrigida a busca do botão Próximo capítulo com textos normalizados, rótulos acessíveis e links rel=next",
            "A leitura automática agora tenta reconhecer botões de capítulo com variações de texto e elementos de ícone"
        ] },
        { "v": "4.20.14", "d": "2026-11-29", "t": [
            "Adicionado detector genérico de missões de leitura em eventos do Ink, sem depender do nome do evento",
            "O painel identifica metas de páginas e exibe progresso quando o próprio evento disponibiliza um contador",
            "Novo modo Ler para cumprir missões usa a leitura existente e para ao atingir a meta estimada; recompensas continuam no fluxo oficial"
        ] },
        { "v": "4.20.13", "d": "2026-11-28", "t": [
            "Painel de missão voltou a contar páginas também durante a navegação manual, sem exigir que Ler sozinho esteja ligado",
            "Ativar uma missão não inicia mais a leitura automática por conta própria",
            "Ao concluir a meta, o painel atualiza o progresso e encerra a leitura automática somente se ela estiver em execução"
        ] },
        { "v": "4.20.12", "d": "2026-11-28", "t": [
            "Corrigida a largura efetiva do painel no computador: a regra compacta antiga não reduz mais o Painel 2.0",
            "Aumentado o espaço útil da área de conteúdo e estabilizadas as colunas da navegação lateral",
            "Ajustados cabeçalho, rolagem interna e barra inferior para evitar atalhos cortados em telas menores"
        ] },
        { "v": "4.20.11", "d": "2026-11-28", "t": [
            "Painel 2.0 reconstruído com identidade visual Avengers: Doomsday em acabamento verde metálico e grafite",
            "Navegação lateral no computador e barra inferior no celular, com conteúdo organizado e responsivo",
            "Preservadas as funções existentes, os identificadores dos controles e os mecanismos do organizador"
        ] },
        { "v": "4.20.10", "d": "2026-11-28", "t": [
            "Corrigida a aplicação das skins: a seleção agora funciona independentemente do botão legado Menina",
            "Impedida a classe visual antiga boy de sobrescrever as cores das skins selecionadas",
            "O painel e a janela de novidades passam a aplicar a mesma skin ativa imediatamente"
        ] },
        { "v": "4.20.9", "d": "2026-11-28", "t": [
            "Corrigida a detecção do layout do painel em dispositivos com toque, inclusive tablets e computadores com tela sensível ao toque",
            "O painel agora atualiza o layout automaticamente ao redimensionar a janela ou girar o celular/tablet",
            "Evitado manter o painel preso ao modo celular ou computador depois de uma mudança de orientação ou tamanho"
        ] },
        { "v": "4.20.8", "d": "2026-11-28", "t": [
            "Adicionada a skin Avengers: Doomsday ao seletor de aparência",
            "Visual inspirado na identidade verde metálica, aço envelhecido e capa verde escura associada ao Doutor Destino",
            "Aplicados acabamento metálico, brilho verde discreto e cartões escuros no painel e na janela de novidades",
            "Mantida a adaptação da skin para celular, tablet e computador, sem imagens pesadas ou animações contínuas"
        ] },
        { "v": "4.20.7", "d": "2026-11-28", "t": [
            "Adicionadas cinco novas skins: Dark Neon, Clean White, AMOLED, Cyberpunk e Sakura, mantendo Gatinha e Lobo",
            "Seletor de skins agora usa grade responsiva com prévia de cores e indicação acessível da opção ativa",
            "No celular, aumentadas as áreas de toque e respeitadas as margens seguras da tela",
            "No PC, painel mais largo e compacto, com realce visual ao passar o mouse",
            "Ajustados o painel e a janela de novidades para telas estreitas e modo paisagem"
        ] },
        { "v": "4.20.6", "d": "2026-11-28", "t": [
            "Criado o SmartOrganizer como coordenador único das operações de ordenação",
            "Auto Mangá/HQ e Preparar capítulo agora compartilham exclusão mútua para impedir operações concorrentes",
            "Mantidos os módulos internos de arraste, confirmação, recuperação, checkpoints e auditoria",
            "A auditoria final agora informa explicitamente quando ainda existem páginas com falha pendentes"
        ] },
        { "v": "4.20.5", "d": "2026-11-28", "t": [
            "Ritmo adaptativo agora considera o tempo real entre o início do arraste e a confirmação do movimento; respostas lentas reduzem o ritmo mesmo quando o gesto acaba funcionando",
            "Cada movimento continua aguardando a posição nova ficar estável antes de iniciar o próximo",
            "Preparar capítulo confere a ordem real das miniaturas com o mesmo algoritmo de HQ/Mangá antes de permitir salvar a página",
            "Se a verificação da ordem falhar, a página entra no fluxo de recuperação automática com até duas novas tentativas",
            "O fechamento do capítulo só considera concluídas as páginas efetivamente salvas ou confirmadas como vazias; falhas permanecem como pendências"
        ] },
        { "v": "4.20.4", "d": "2026-11-28", "t": [
            "Os três ritmos de arraste agora são realmente utilizados: moderado, lento e extra lento",
            "Auto Mangá/HQ, Preparar capítulo e Desfazer começam no ritmo lento equilibrado",
            "Quando o Ink não confirma um arraste, a próxima tentativa usa um ritmo mais lento",
            "Após 12 movimentos confirmados, o sistema testa gradualmente um ritmo mais rápido",
            "Reduzidos os tempos dos gestos sem retirar a confirmação de posição e a espera de estabilização"
        ] },
        { "v": "4.20.3", "d": "2026-11-28", "t": [
            "Preparar capítulo agora aguarda 900 ms após localizar a página antes de abrir o organizador",
            "Espera 1,1 s após abrir Arrumar as bolhas e exige 850 ms de estabilidade das miniaturas",
            "Aguarda 1,2 s antes de salvar e 1,1 s depois do fechamento do organizador",
            "A pausa entre páginas foi aumentada de no máximo 180 ms para 2,6 s, seguida de 1,4 s após a troca",
            "Páginas puladas e páginas com falha também recebem intervalos seguros antes de avançar",
            "O arraste extra lento da versão anterior foi mantido e continua sendo usado no preparo do capítulo"
        ] },
        { "v": "4.20.2", "d": "2026-11-28", "t": [
            "Auto Mangá/HQ e Preparar capítulo agora usam por padrão o ritmo extra lento de arraste",
            "Aumentado o tempo de pressão, a quantidade de passos e o intervalo entre movimentos do ponteiro",
            "Aumentadas as esperas para o Ink registrar a soltura e confirmar que a bolha estabilizou na nova posição",
            "Desativada qualquer aceleração automática: o ritmo permanece lento durante toda a execução",
            "Aumentado o intervalo entre tentativas quando um arraste não é reconhecido"
        ] },
        { "v": "4.20.1", "d": "2026-11-28", "t": [
            "Arraste das bolhas desacelerado: mantém o ponteiro pressionado, percorre o caminho em vários passos e aguarda o site registrar cada movimento",
            "A confirmação agora exige que a bolha permaneça na nova posição antes de iniciar o próximo arraste",
            "Desativados os saltos de várias posições e a aceleração automática após acertos; o sorter move uma posição por gesto para priorizar confiabilidade",
            "Cada tentativa recalcula a posição real da bolha, evitando continuar com índices antigos durante animações",
            "Aumentado o limite de movimentos por bolha para páginas com muitas miniaturas"
        ] },
        { "v": "4.20.0", "d": "2026-11-28", "t": [
            "Checkpoint do preparo agora é gravado imediatamente antes de avançar página; o progresso não depende do debounce comum das configurações",
            "Persistência reforçada: tenta localStorage, usa IndexedDB como cópia de segurança quando necessário e recupera a cópia mais recente na próxima abertura",
            "Se o armazenamento local estiver cheio, cria uma cópia compacta preservando o estado e as páginas pendentes, priorizando o progresso sobre históricos e snapshots antigos",
            "Remove a duplicação dos snapshots durante o preparo; o histórico de desfazer é consolidado ao concluir",
            "Adicionada recuperação automática de falhas transitórias do controlador, Bubble Zoom e abertura do organizador, com até duas novas tentativas por página",
            "Reduzida a frequência das buscas amplas do contador, da engrenagem e da linha de varredura para diminuir o uso de CPU",
            "Relatório inclui tentativas de recuperação e estado do armazenamento"
        ] },
        { "v": "4.19.0", "d": "2026-11-28", "t": [
            "Preparo não marca mais páginas como vazias quando o contador, a varredura ou a engrenagem falham; erros de detecção ficam como pendências para revisão",
            "A espera da varredura agora depende da estabilidade do contador e da linha de leitura; a engrenagem é localizada em uma etapa separada",
            "Busca do controlador reforçada com sliders, atributos acessíveis, rótulos de página e tentativas seguras de revelar os controles",
            "Congelamento registra todas as barras alteradas e restaura os estilos mesmo quando o site recria o controlador",
            "Relatório copiável inclui diagnóstico do controlador e progresso visual acompanha as páginas concluídas"
        ] },
        { "v": "4.18.6", "d": "2026-11-28", "t": [
            "A detecção do contador agora aceita contador simples, contador combinado, rótulos de página e atributos acessíveis do leitor",
            "A busca também examina nós de texto dentro de barras com vários botões e reduz varreduras repetidas do DOM",
            "O congelamento visual da barra só começa depois que o contador é localizado, evitando esconder o próprio controle usado pelo preparo",
            "O leitor recebe um evento de movimento não clicável para revelar controles por hover, sem avançar a página"
        ] },
        { "v": "4.18.5", "d": "2026-11-28", "t": [
            "Corrigido o contador de páginas que deixava de ser reconhecido quando o preparo congelava a barra do leitor",
            "O contador original continua legível internamente mesmo com a barra transparente; se o site recriar a barra, a busca é refeita",
            "Mantido o congelamento visual da barra para evitar que ela se mova durante o preparo"
        ] },
        { "v": "4.18.4", "d": "2026-11-28", "t": [
            "Preparar capítulo agora processa cada página uma única vez, sem a pré-varredura duplicada que atrasava o início",
            "A detecção aceita o contador da página mesmo quando o site não mostra o contador separado de balões",
            "Páginas em que o ordenador abre sem tiles são registradas como vazias, não como falhas"
        ] },
        { "v": "4.18.3", "d": "2026-11-28", "t": [
            "Toques, cliques, arrastes e rolagens dentro do painel do Ink não pausam mais a leitura automática",
            "A leitura inicia sem herdar a pausa do toque ou atalho usado para acioná-la; interações na página continuam pausando normalmente",
            "O botão Pausar e os atalhos de controle continuam funcionando"
        ] },
        { "v": "4.18.2", "d": "2026-11-28", "t": [
            "Configurações e backups agora passam pela mesma validação, aceitando apenas campos conhecidos e corrigindo valores inválidos",
            "Reduzido o polling agressivo durante arrastes e esperas do preparo para diminuir o uso de CPU",
            "Corrigida uma condição de corrida na criação do worker OCR quando o idioma é alterado durante o carregamento",
            "Adicionadas verificações para capturas e imagens inválidas antes de executar o OCR",
            "Falhas na inicialização e na limpeza do preparo agora encerram o estado de execução com mais segurança"
        ] },
        { "v": "4.16.1", "d": "2026-11-27", "t": [
            "Preparar capítulo agora espera a linha vermelha de varredura do site terminar antes de continuar a página",
            "Só depois que a varredura acaba e os balões aparecem é que o preparo abre o Arrumar as bolhas; páginas sem balões continuam sendo puladas sem travar",
            "Vale também para o botão Voltar preparo"
        ] },
        { "v": "4.16.0", "d": "2026-11-27", "t": [
            "Mega atualização: simulação de preparo sem salvar, estimativa de bolhas que mudariam e tempo por página",
            "Relatório copiável, lista de páginas com falha, refazer somente pendentes, barra de progresso e tempo restante",
            "Atalhos Alt+Shift+I/K/J para iniciar, parar e continuar; aviso sonoro e notificações opcionais",
            "Fila de capítulos da obra com preparo em sequência, retomada automática e ritmo adaptativo do arraste",
            "Histórico por obra, retomada da leitura, marcadores, lista Ler depois e metas diárias com sequência",
            "Backup completo em JSON: inclui fila, progresso, relatórios, histórico, marcadores, favoritos e configurações",
            "Snapshots por página e botão Voltar para restaurar o estado anterior do preparo; temporizadores e observadores são limpos ao concluir"
        ] },
        { "v": "4.15.0", "d": "2026-11-27", "t": [
            "Fila de capítulos e preparo em sequência para os capítulos listados na página da obra",
            "Preparo da obra inteira com retomada após navegar ou reabrir o Ink e estimativa de ritmo baseada no histórico"
        ] },
        { "v": "4.14.0", "d": "2026-11-27", "t": [
            "Preparo avançado: simulação, medição por página, relatório de falhas, refazer pendentes, progresso e ETA",
            "Atalhos de preparo, histórico de ordem por página e restauração do preparo anterior",
            "Limpeza dos timers/observers do preparo ao parar, terminar ou falhar"
        ] },
        { "v": "4.13.18", "d": "2026-11-27", "t": [
            "Corrigido o histórico do painel de novidades: a lista agora inclui a nota da versão 4.13.17, que estava ausente",
            "A versão 4.13.18 também registra esta correção para que o programa detecte a atualização e mostre a novidade"
        ] },
        { "v": "4.13.17", "d": "2026-11-27", "t": [
            "Auto Mangá: organiza os quadros por faixas, de cima para baixo e da direita para a esquerda, considerando quadros de tamanhos diferentes",
            "Modo HQ mantém a lógica anterior; prévia, desfazer e controles do ordenador continuam disponíveis"
        ] },
        { "v": "4.13.16", "d": "2026-11-27", "t": [
            "Leitura automática mais leve: assinatura visual e verificação do botão de próximo capítulo agora usam caches curtos",
            "Menos varreduras repetidas da página ao procurar o modal de bolhas e a lista de capítulos"
        ] },
        { "v": "4.13.15", "d": "2026-11-27", "t": [
            "Preparar capítulo pula as páginas que já ficaram salvas num preparo anterior (se sobraram só algumas, refaz só elas). \"Recomeçar do zero\" continua refazendo tudo",
            "Novo botão \"Parar se as Tintas acabarem\" (desligado por padrão): quando o site avisa que as Tintas de hoje caíram, o preparo para depois de salvar a página e você continua depois em Continuar"
        ] },
        { "v": "4.13.14", "d": "2026-11-27", "t": [
            "A barra de páginas do site não avança mais com o Preparar capítulo ligado: acha a faixa inteira (número + barra deslizante), copia o valor da barra e, se não achar, congela pelo menos o número"
        ] },
        { "v": "4.13.13", "d": "2026-11-27", "t": [
            "A barra de páginas congelada durante o preparo agora fica mesmo parada na tela: antes a cópia seguia a barra original e subia quando o site mudava o layout (ex.: ao aparecer 2/8 · 158/178)"
        ] },
        { "v": "4.13.12", "d": "2026-11-27", "t": [
            "Arrumar bolhas agora mostra quantas bolhas precisam mesmo ser movidas (\"Movendo 2 de 7 · as outras 5 já estão no lugar\"); as que já estão na ordem certa não são tocadas"
        ] },
        { "v": "4.13.11", "d": "2026-11-27", "t": [
            "Preparar capítulo no máximo: arraste rápido em 1 passo, conferências do site a cada ~2 ms e esperas mínimas ao carregar as bolhas e ao assentar a animação",
            "Se o arraste de 1 passo falhar, ele sobe sozinho para o ritmo médio/lento e volta ao rápido depois de acertar 10 vezes seguidas"
        ] },
        { "v": "4.13.10", "d": "2026-11-27", "t": [
            "No programa de PC, o botão Atualizar agora aplica a versão nova e reinicia a página sozinho, sem precisar fechar e abrir o programa"
        ] },
        { "v": "4.13.9", "d": "2026-11-27", "t": [
            "Arrumar bolhas mais rápido: move só as bolhas que estão fora do lugar (a maior sequência já certa fica parada), com bem menos arrastes por página",
            "Espera um pouco menos as bolhas carregarem ao abrir cada página"
        ] },
        { "v": "4.13.8", "d": "2026-11-27", "t": [
            "A barra de páginas do site (ex.: 109/178) fica parada enquanto o Preparar capítulo está ligado; o preparo segue arrumando as páginas normalmente e a barra volta ao normal quando ele termina"
        ] },
        { "v": "4.13.7", "d": "2026-11-27", "t": [
            "Preparar capítulo tenta trocar de página sem desligar e ligar o Bubble Zoom a cada página (mais rápido); se o site não aceitar, volta sozinho ao jeito anterior"
        ] },
        { "v": "4.13.6", "d": "2026-11-27", "t": [
            "Preparar capítulo e Auto Mangá/HQ no limite: arraste em 2 passos quase sem pausa e sem esperas fixas ao trocar de página e ao salvar",
            "Páginas sem balões esperam até 1 s (antes 1,5 s)"
        ] },
        { "v": "4.13.5", "d": "2026-11-27", "t": [
            "Preparar capítulo e Auto Mangá/HQ de novo mais rápidos: arraste com ainda menos passos e quase sem pausas, e conferências mais frequentes do site",
            "Páginas sem balões esperam até 1,5 s (antes 2,5 s) e as pausas ao trocar de página e ao salvar quase sumiram"
        ] },
        { "v": "4.13.4", "d": "2026-11-26", "t": [
            "Preparar capítulo e Auto Mangá/HQ ainda mais rápidos: o arraste das bolhas usa menos passos e esperas bem menores em todos os ritmos",
            "O preparo confere o site com mais frequência e espera menos ao trocar de página, ao carregar as bolhas e ao fechar a tela de arrumar",
            "Páginas sem balões agora esperam até 2,5 s (antes eram 4 s)"
        ] },
        { "v": "4.13.3", "d": "2026-11-26", "t": [
            "O painel não pula mais durante o Preparar capítulo: o status e a linha de progresso têm altura fixa (texto longo rola dentro da caixa)",
            "A linha Continuar não some quando o preparo começa, então nada se mexe de lugar",
            "O detalhe de cada posição das bolhas aparece só no status do topo; o painel só reescreve um texto quando ele realmente mudou"
        ] },
        { "v": "4.13.2", "d": "2026-11-26", "t": [
            "Preparar capítulo e Auto Mangá/HQ bem mais rápidos: o arraste das bolhas ficou mais curto, sem esperas fixas, e quando dá move a bolha direto para o lugar certo",
            "Se o arraste rápido falhar, ele volta sozinho para o modo lento e seguro, e depois de acertar várias vezes tenta o rápido de novo",
            "Páginas sem balões agora esperam até 4 s (antes eram 7 s) e as pausas entre as páginas ficaram menores"
        ] },
        { "v": "4.13.1", "d": "2026-11-26", "t": [
            "No programa de PC, o botão Atualizar não baixa mais arquivos: avisa para fechar e abrir"
        ] },
        { "v": "4.13.0", "d": "2026-11-26", "t": [
            "Mangá automático: o painel segue o botão MANGÁ do leitor do Ink",
            "Preparar capítulo confere o modo do site antes de começar"
        ] },
        { "v": "4.12.0", "d": "2026-11-26", "t": [
            "Novo botão Continuar: o preparo volta da página onde parou",
            "Recomeçar do zero agora pede um segundo toque, para evitar toque por engano"
        ] },
        { "v": "4.11.0", "d": "2026-11-26", "t": [
            "Novo botão Preparar capítulo: arruma e salva as bolhas página por página e volta para a página 1",
            "Páginas que não derem certo não são salvas e aparecem na lista para revisar"
        ] },
        { "v": "4.10.0", "d": "2026-11-26", "t": [
            "Arrumar as bolhas: novos botões Prévia, Desfazer e Parar, e andamento durante o arraste",
            "Dicionário de pronúncia e botão para repetir a última fala",
            "Páginas favoritas com anotação",
            "Atalhos de teclado no PC com Alt+Shift"
        ] },
        { "v": "4.9.3", "d": "2026-11-26", "t": [
            "Arraste das bolhas ajustado: move uma posição por vez, rolando a fileira para a bolha ficar visível",
            "Bolhas empilhadas agora são lidas de cima para baixo"
        ] },
        { "v": "4.9.2", "d": "2026-11-26", "t": [
            "Auto Mangá/HQ: o quadrado + não é mais contado como bolha, o que causava o erro de não ler a posição das bolhas"
        ] },
        { "v": "4.9.1", "d": "2026-11-26", "t": [
            "Auto Mangá/HQ corrigido: quando as miniaturas das bolhas não permitem calcular a posição, o painel agora lê pelas caixas numeradas desenhadas sobre a página",
            "A mensagem de erro agora diz o que tentou, para facilitar achar o problema"
        ] },
        { "v": "4.9.0", "d": "2026-11-26", "t": [
            "Interface refeita: botões principais na aba Ler e o resto em seções que abrem e fecham",
            "Controles de − e + maiores e padronizados; o status agora fica no topo",
            "Arrastar o painel não vigia mais os toques da página inteira",
            "No modo leve o título fica parado e o painel não usa sombra",
            "Menos atualizações da tela quando nada muda ou o app está em segundo plano"
        ] },
        { "v": "4.8.3", "d": "2026-11-26", "t": [
            "Erros do próprio script não chegam mais no tratador de erros do site (timers, observadores, leitura e início protegidos)",
            "Popups e cortinas escuras agora são escondidos em vez de removidos, para não quebrar o app do site",
            "Se o site mostrar \"O Ink não abriu neste aparelho\", o painel recarrega 1x e, se repetir, entra em modo seguro por 30 min",
            "Erros do script ficam registrados no console como [Ink] erro em… (e em window.__inkErrs)"
        ] },
        { "v": "4.8.2", "d": "2026-11-25", "t": [
            "Versão completa reenviada (a cópia anterior no GitHub tinha vindo cortada) e novo build do APK",
            "Regra nova no cabeçalho: o arquivo sempre termina com o marcador de fim"
        ] },
        { "v": "4.8.1", "d": "2026-11-25", "t": [
            "Proteção contra arquivo cortado: o painel só oferece atualizar se o arquivo do GitHub estiver completo e sem erro",
            "Se o arquivo do GitHub vier incompleto, o painel avisa em vez de instalar uma versão quebrada"
        ] },
        { "v": "4.8.0", "d": "2026-11-25", "t": [
            "Novo botão ⏭ Pular telas iniciais na aba Ler: fecha os avisos e novidades que o site abre ao entrar",
            "Pula sozinho nos primeiros segundos depois de abrir (liga/desliga em Mais → Pular telas sozinho)",
            "Só clica em fechar / agora não / pular; nunca em Ver agora ou Aceitar"
        ] },
        { "v": "4.7.0", "d": "2026-11-25", "t": [
            "Painel bem menor e compacto, escuro em todos os temas (inclusive no PC)",
            "Nova aba Ajustes: voz, filtro de olho, skins e missão saíram da aba Ler",
            "A aba Ler agora cabe sem rolar: só o botão de ler, velocidade e os atalhos"
        ] },
        { "v": "4.6.0", "d": "2026-11-25", "t": [
            "Painel de novidades: toque no botão 🆕 do topo para ver o que mudou",
            "Mostra as novidades da versão nova antes de você atualizar, com botão Atualizar agora",
            "Abre sozinho uma vez depois que o app atualiza; bolinha vermelha avisa quando há novidade"
        ] },
        { "v": "4.5.1", "d": "2026-11-25", "t": [
            "Interface mobile nova: escura, opaca e com botões maiores",
            "Corrigido o painel claro demais no modo menina (texto sumia nos botões)",
            "A versão do APK agora é sempre igual à do content.js"
        ] },
        { "v": "4.5.0", "d": "", "t": [
            "Continuar de onde parou, com botão no painel",
            "Velocidade e direção lembradas por obra",
            "Timer de sono por minutos ou capítulos",
            "Filtro de olho automático por horário",
            "Controles na tela de bloqueio e opção de pular balões sem sentido",
            "OCR em português, inglês e japonês",
            "Estatísticas de leitura, tela cheia, backup e compartilhar"
        ] }
    ];
    /*CL_END*/

    function parseCL(text) {
        try {
            const m = /\/\*CL_START\*\/\s*const CHANGELOG = (\[[\s\S]*?\]);?\s*\/\*CL_END\*\//.exec(text);
            if (!m) return null;
            const a = JSON.parse(m[1]);
            return Array.isArray(a) ? a : null;
        } catch (e) { return null; }
    }
    function newsEntries() {
        const map = new Map();
        (UPD.log || []).forEach(e => { if (e && e.v) map.set(e.v, e); });
        CHANGELOG.forEach(e => map.set(e.v, e));
        return [...map.values()].sort((a, b) => (vGt(a.v, b.v) ? -1 : vGt(b.v, a.v) ? 1 : 0));
    }
    const hasNewer = () => !!(UPD.ver && vGt(UPD.ver, VERSION));
    function newsDot() {
        const d = $('ink-news-dot'); if (!d) return;
        d.hidden = !(cfg.seenVer !== VERSION || hasNewer());
    }
    function newsTheme() {
        const n = $('ink-news'); if (!n) return;
        n.classList.toggle('boy', !cfg.girl && curSkin().id === 'gato');
        SKINS.forEach(k => n.classList.toggle('skin-' + k.id, curSkin().id === k.id));
    }
    function closeNews() {
        const n = $('ink-news'); if (n) n.remove();
        document.removeEventListener('keydown', newsKey, true);
    }
    function newsKey(e) { if (e.key === 'Escape') closeNews(); }
    function renderNews() {
        const box = $('ink-news-body'); if (!box) return;
        box.textContent = '';
        const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };

        const ban = el('div', 'nw-ban' + (hasNewer() ? ' up' : ''));
        if (hasNewer()) {
            ban.append(el('div', 'nw-ban-t', `⬆ Nova versão ${UPD.ver} disponível`), el('div', 'nw-ban-s', `Você está na ${VERSION}.`));
            const b = el('button', 'nw-btn', 'Atualizar agora');
            b.onclick = async () => { b.disabled = true; b.textContent = '⏳ Atualizando…'; await applyUpdate(); b.textContent = window.__INK_PC__ ? '⏳ Reiniciando…' : '✓ Pedido enviado'; };
            ban.append(b);
        } else {
            ban.append(el('div', 'nw-ban-t', `✓ Versão ${VERSION} (mais recente conhecida)`));
            const b = el('button', 'nw-btn', 'Verificar agora');
            b.onclick = async () => { b.disabled = true; b.textContent = '🔄 Verificando…'; await checkUpdate(true); if ($('ink-news')) renderNews(); };
            ban.append(b);
        }
        box.append(ban);

        if (hasNewer() && !newsEntries().some(e => e.v === UPD.ver)) {
            box.append(el('div', 'nw-card new', 'Esta versão ainda não tem notas de novidades.'));
        }
        newsEntries().forEach(e => {
            const isNew = vGt(e.v, VERSION), cur = e.v === VERSION;
            const c = el('div', 'nw-card' + (isNew ? ' new' : ''));
            const h = el('div', 'nw-ch');
            h.append(el('span', 'nw-v', 'v' + e.v));
            if (isNew) h.append(el('span', 'nw-tag', 'NOVA'));
            else if (cur) h.append(el('span', 'nw-tag cur', 'INSTALADA'));
            if (e.d) h.append(el('span', 'nw-d', e.d.split('-').reverse().join('/')));
            c.append(h);
            const ul = el('ul');
            (Array.isArray(e.t) ? e.t : []).forEach(x => ul.append(el('li', null, String(x))));
            c.append(ul);
            box.append(c);
        });
    }
    function openNews() {
        if ($('ink-news')) { closeNews(); return; }
        const n = document.createElement('div');
        n.id = 'ink-news';
        n.innerHTML = `<div class="nw-box" role="dialog" aria-label="Novidades">
  <div class="nw-head"><div class="nw-title">🆕 O que há de novo</div><button class="nw-x" id="ink-news-x" aria-label="Fechar">✕</button></div>
  <div class="nw-body" id="ink-news-body"></div></div>`;
        n.addEventListener('click', e => { if (e.target === n) closeNews(); });
        document.body.appendChild(n);
        $('ink-news-x').onclick = closeNews;
        document.addEventListener('keydown', newsKey, true);
        newsTheme(); renderNews();
        cfg.seenVer = VERSION; saveCfg(); newsDot();
        if (!UPD.ver) checkUpdate(false).then(() => { if ($('ink-news')) renderNews(); });
    }

    /* ================================================================== *
     * 13. ÍCONES + CSS
     * ================================================================== */
    const svg = (p, fill) => `<svg viewBox="0 0 24 24" width="16" height="16" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${p}</svg>`;
    const ICO = {
        play: svg('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>', true),
        pause: svg('<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>', true),
        sort: svg('<path d="M7 4v16M7 4L3.5 7.5M7 4l3.5 3.5M17 20V4M17 20l-3.5-3.5M17 20l3.5-3.5"/>'),
        clean: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>'),
        reset: svg('<path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/>'),
        book: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5v16"/>'),
        min: svg('<path d="M6 9l6 6 6-6"/>'),
        max: svg('<path d="M6 15l6-6 6 6"/>'),
        voice: svg('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>'),
    };

    const CSS = `
/* interface 4.9.0: um bloco só, sem desfoque; tamanhos por variável (.mob = celular) */
#ink-panel{--ib-bg:#2a1622;--ib-card:#43233a;--ib-line:#6d3654;--ib-txt:#ffeef5;--ib-dim:#e2b0c7;--ib-ac:#ff4f9a;
--h:30px;--hgo:36px;--r:9px;--g:4px;--fs:11.5px;
position:fixed;bottom:12px;right:12px;z-index:2147483000;box-sizing:border-box;width:min(224px,calc(100vw - 16px));max-height:calc(100dvh - 24px);overflow:hidden auto;overscroll-behavior:contain;
padding:8px;border:1px solid var(--ib-line);border-radius:16px;background:var(--ib-bg);color:var(--ib-txt);font:var(--fs)/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.45)}
#ink-panel.mob{--h:44px;--hgo:50px;--r:12px;--g:6px;--fs:13px;width:min(320px,calc(100vw - 16px));max-height:min(76dvh,calc(100dvh - 24px));padding:10px;border-radius:20px}
#ink-panel.skin-lobo{--ib-bg:#161c2a;--ib-card:#252e43;--ib-line:#3f4c6b;--ib-txt:#eef2fa;--ib-dim:#a3afc8;--ib-ac:#5f8fd0}
#ink-panel.skin-neon{--ib-bg:#15131f;--ib-card:#252039;--ib-line:#514478;--ib-txt:#f5f0ff;--ib-dim:#b9abd8;--ib-ac:#a78bfa}
#ink-panel.skin-white{--ib-bg:#f7f8fc;--ib-card:#e9ecf5;--ib-line:#cbd2e4;--ib-txt:#20263a;--ib-dim:#626d87;--ib-ac:#6757d9;color-scheme:light}
#ink-panel.skin-amoled{--ib-bg:#000;--ib-card:#111116;--ib-line:#292933;--ib-txt:#f5f5fa;--ib-dim:#aaaabc;--ib-ac:#9b7cff}
#ink-panel.skin-cyber{--ib-bg:#0c1020;--ib-card:#1b1a32;--ib-line:#51426e;--ib-txt:#f8efff;--ib-dim:#c3acd9;--ib-ac:#ff4fa3}
#ink-panel.skin-sakura{--ib-bg:#fff1f7;--ib-card:#ffe1ed;--ib-line:#f0b7d0;--ib-txt:#592a45;--ib-dim:#9e6681;--ib-ac:#e65396;color-scheme:light}
#ink-panel.skin-doomsday{--ib-bg:#0a100d;--ib-card:#17221b;--ib-line:#4b5c4c;--ib-txt:#e9efe7;--ib-dim:#aab8a8;--ib-ac:#527647;color-scheme:dark;
background-color:var(--ib-bg);background-image:radial-gradient(ellipse at 92% 0%,rgba(130,169,91,.22),transparent 42%),linear-gradient(145deg,rgba(205,218,194,.065),transparent 36%),linear-gradient(155deg,#111a14,#080c0a 78%);
border-color:#60765e;box-shadow:0 8px 28px rgba(0,0,0,.62),0 0 0 1px rgba(145,180,120,.12),inset 0 1px rgba(225,235,218,.09)}
#ink-panel.skin-doomsday .ia-title{color:#c1d7a7;text-shadow:0 0 13px rgba(147,190,105,.28)}
#ink-panel.skin-doomsday .ia-sec{color:#b9c8ad}
#ink-panel.skin-doomsday .ia-go{background:linear-gradient(135deg,#688b53,#38543b);border:1px solid #829b70;box-shadow:inset 0 1px rgba(255,255,255,.13),0 3px 10px rgba(0,0,0,.25)}
#ink-panel.skin-doomsday .ia-tab.on{background:linear-gradient(135deg,#64834e,#3f6040);color:#fff}
#ink-panel.skin-doomsday .ia-chip.on,#ink-panel.skin-doomsday .ia-skin.on,#ink-panel.skin-doomsday .ia-trk.on{background:linear-gradient(135deg,#66864f,#466443);color:#fff}
#ink-panel.skin-doomsday .ia-fold{border-top-color:rgba(158,185,142,.24)}
#ink-panel.skin-doomsday .ia-skin{border-color:rgba(150,177,137,.32)}
#ink-panel.boy{--ib-bg:#121216;--ib-card:#222228;--ib-line:#393942;--ib-txt:#f4f2ef;--ib-dim:#b0adba;--ib-ac:#e8573f}
#ink-panel.lite{box-shadow:none}
#ink-panel *{box-sizing:border-box}
#ink-panel button{all:unset;box-sizing:border-box;cursor:pointer;user-select:none;touch-action:manipulation;-webkit-tap-highlight-color:transparent;display:inline-flex;align-items:center;justify-content:center;gap:5px}
#ink-panel button:active{filter:brightness(1.3)}
#ink-panel button:focus-visible{outline:2px solid var(--ib-txt);outline-offset:-2px}
#ink-panel [hidden]{display:none!important}

#ink-panel .ia-head{display:flex;align-items:center;gap:var(--g);cursor:grab;touch-action:none}
#ink-panel .ia-title{flex:1;min-width:0;font-weight:800;color:var(--ib-ac);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ink-panel .ia-title.tick:not(.still){text-overflow:clip}
#ink-panel .ia-tick-in{display:inline-block;padding-left:100%;white-space:nowrap}
@keyframes ink-tick{from{transform:translateX(0)}to{transform:translateX(-100%)}}
#ink-panel .ia-ib{position:relative;flex:none;width:calc(var(--h) - 4px);height:calc(var(--h) - 4px);border-radius:var(--r);background:var(--ib-card)}
#ink-panel .ia-dot{position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;background:#ff3b3b}

/* 4.13.3: status com altura FIXA (2 linhas, o que passar rola dentro da caixa): o painel não cresce nem encolhe quando a mensagem muda */
#ink-panel .ia-status{height:calc(2.6em + 8px);margin-top:var(--g);padding:4px 2px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ib-line) transparent;color:var(--ib-dim);overflow-wrap:anywhere}
#ink-panel.run .ia-status{color:var(--ib-txt)}
/* 4.13.3: progresso do "Preparar capítulo", também com altura fixa */
#ink-panel .ia-pst{height:calc(2 * 1.35em + 2px);margin-top:var(--g);padding:0 2px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ib-line) transparent;font-size:.85em;line-height:1.35;color:var(--ib-dim);overflow-wrap:anywhere}

#ink-panel .ia-tabs{display:flex;gap:2px;margin-top:var(--g);padding:2px;border-radius:calc(var(--r) + 2px);background:var(--ib-card)}
#ink-panel .ia-tab{flex:1;min-width:0;min-height:calc(var(--h) - 4px);flex-direction:column;gap:0;border-radius:var(--r);color:var(--ib-dim);font-size:.85em;font-weight:700;white-space:nowrap;overflow:hidden}
#ink-panel .ia-tab.on{background:var(--ib-ac);color:#fff}
#ink-panel .ia-pane.hide{display:none}
/* fora da tela (não display:none) para o YouTube continuar tocando */
#ink-panel .ia-pane.ghost,#ink-panel.min #ink-body{position:absolute;left:-9999px;top:0;width:220px;visibility:hidden}
#ink-panel .ia-pane.ghost #ink-yt-box,#ink-panel.min #ink-yt-box{visibility:visible}

#ink-panel .ia-go{width:100%;height:var(--hgo);margin-top:var(--g);border-radius:var(--r);background:var(--ib-ac);color:#fff;font-size:1.15em;font-weight:800}
#ink-panel.run .ia-go{background:var(--ib-card);box-shadow:inset 0 0 0 2px var(--ib-ac);color:var(--ib-txt)}
#ink-panel .ia-cont{display:flex;justify-content:flex-start;width:100%;min-height:var(--h);margin-top:var(--g);padding:4px 10px;border-radius:var(--r);box-shadow:inset 0 0 0 1px var(--ib-ac);font-weight:700}
#ink-panel .ia-cont span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

#ink-panel .ia-row{display:flex;gap:var(--g);margin-top:var(--g);align-items:stretch}
#ink-panel .ia-chip{flex-direction:column;gap:2px;min-height:var(--h);padding:3px;border-radius:var(--r);background:var(--ib-card);color:var(--ib-txt);font-size:.88em;font-weight:600;text-align:center}
#ink-panel .ia-row>.ia-chip{flex:1;flex-direction:row;gap:4px;font-size:1em}
#ink-panel .ia-chip.on,#ink-panel .ia-skin.on,#ink-panel .ia-trk.on{background:var(--ib-ac);color:#fff}
#ink-panel .ia-chip svg{width:1.35em;height:1.35em}
#ink-panel .ia-step>.ia-chip{flex:0 0 calc(var(--h) + 10px);font-size:1.35em}
#ink-panel .ia-val{flex:1;min-width:0;align-self:center;text-align:center;font-weight:700}
#ink-panel .ia-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--g);margin-top:var(--g)}
#ink-panel .ia-grid.four{grid-template-columns:repeat(4,1fr)}
#ink-panel .ia-grid>.ia-chip{min-height:calc(var(--h) + 8px)}

#ink-panel .ia-fold{margin-top:var(--g);border-top:1px solid var(--ib-line)}
#ink-panel .ia-fold>summary{display:flex;align-items:center;justify-content:space-between;min-height:var(--h);padding:0 2px;cursor:pointer;list-style:none;font-weight:700;user-select:none;-webkit-tap-highlight-color:transparent}
#ink-panel .ia-fold>summary::-webkit-details-marker{display:none}
#ink-panel .ia-fold>summary::after{content:"+";color:var(--ib-ac);font-size:1.3em}
#ink-panel .ia-fold[open]>summary::after{content:"−"}
#ink-panel .ia-fold>:last-child{margin-bottom:var(--g)}

#ink-panel .ia-sec{margin:calc(var(--g)*2) 2px 2px;font-size:.82em;letter-spacing:.6px;text-transform:uppercase;color:var(--ib-dim);font-weight:700}
#ink-panel .ia-skins{display:flex;gap:var(--g)}
#ink-panel .ia-skin{flex:1;min-height:var(--h);border-radius:var(--r);background:var(--ib-card);font-weight:600}
#ink-panel .ia-inp{display:block;width:100%;min-height:var(--h);margin-top:var(--g);padding:5px 8px;border-radius:var(--r);border:1px solid var(--ib-line);background:var(--ib-card);color:var(--ib-txt);font:inherit;outline:none}
#ink-panel .ia-inp:focus{border-color:var(--ib-ac)}
#ink-panel .ia-inp::placeholder{color:var(--ib-dim)}
#ink-panel textarea.ia-inp{min-height:54px;resize:none;font-size:.9em}
#ink-panel .ia-statbox{margin-top:var(--g);padding:7px 10px;border-radius:var(--r);background:var(--ib-card);line-height:1.55}
#ink-panel .ia-bars{display:flex;align-items:flex-end;gap:3px;height:30px;margin-top:5px}
#ink-panel .ia-bars span{flex:1;background:var(--ib-ac);border-radius:3px 3px 0 0}

#ink-panel #ink-upd{display:flex;align-items:center;gap:6px;margin-top:var(--g);padding:5px 8px;border-radius:var(--r);background:var(--ib-ac);color:#fff;font-weight:700}
#ink-panel #ink-upd span{flex:1}
#ink-panel .ia-upd-b{min-height:calc(var(--h) - 8px);padding:3px 9px;border-radius:7px;background:rgba(0,0,0,.25);color:#fff;font-weight:700}

#ink-panel.min{width:auto;padding:5px;border-radius:14px;overflow:visible}
#ink-panel.min .ia-title,#ink-panel.min #ink-upd-chk,#ink-panel.min #ink-news-btn{display:none}
#ink-panel #ink-mini-go{display:none;background:var(--ib-ac);color:#fff}
#ink-panel.min #ink-mini-go{display:inline-flex}

#ink-panel #ink-yt-box{margin-top:var(--g);border-radius:var(--r);overflow:hidden;aspect-ratio:16/9;background:#000}
#ink-panel #ink-yt-box:empty{display:none}
#ink-panel #ink-yt-box.off{position:absolute;left:-9999px;top:0;width:200px;height:113px;margin:0}
#ink-panel #ink-yt-box iframe{width:100%;height:100%;border:0;display:block}
#ink-panel .ia-mstat{margin-top:var(--g);color:var(--ib-dim);overflow-wrap:anywhere}
#ink-panel .ia-mstat:empty{display:none}
#ink-panel .ia-music-list{max-height:140px;overflow:auto;overscroll-behavior:contain;margin-top:var(--g);padding:3px;border-radius:var(--r);background:var(--ib-card);color:var(--ib-dim)}
#ink-panel .ia-trk{display:flex;border-radius:6px;content-visibility:auto;contain-intrinsic-size:auto 36px}
#ink-panel .ia-trk-t{flex:1;justify-content:flex-start;min-height:calc(var(--h) - 8px);padding:3px 6px;color:inherit;text-align:left}

#ink-panel .ia-prep-progress{margin-top:5px;padding:0 2px}
#ink-panel .ia-prep-progress-track{height:7px;border-radius:99px;overflow:hidden;background:var(--ib-card)}
#ink-panel .ia-prep-progress-track span{display:block;width:0;height:100%;border-radius:99px;background:var(--ib-ac);transition:width .18s ease}
#ink-panel .ia-prep-progress-meta{display:flex;flex-direction:column;gap:2px;margin-top:4px;color:var(--ib-dim);font-size:11px;line-height:1.35}
#ink-panel .ia-prep-progress-meta span{overflow-wrap:anywhere}
#ink-panel .ia-prep-progress:has(#ink-prep-progress-label:empty){display:none}
/* ---------- painel de novidades ---------- */
#ink-news{position:fixed;inset:0;z-index:2147483200;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--n-bg:#2a1622;--n-card:rgba(255,130,180,.14);--n-line:rgba(255,150,195,.38);--n-txt:#ffeef5;--n-dim:#e2b0c7;--n-ac:#ff4f9a}
#ink-news.skin-lobo{--n-bg:#161c2a;--n-card:rgba(150,170,205,.16);--n-line:rgba(170,190,225,.34);--n-txt:#eef2fa;--n-dim:#a3afc8;--n-ac:#5f8fd0}
#ink-news.skin-neon{--n-bg:#15131f;--n-card:rgba(167,139,250,.13);--n-line:rgba(167,139,250,.34);--n-txt:#f5f0ff;--n-dim:#b9abd8;--n-ac:#a78bfa}
#ink-news.skin-white{--n-bg:#f7f8fc;--n-card:rgba(103,87,217,.08);--n-line:rgba(75,85,120,.22);--n-txt:#20263a;--n-dim:#626d87;--n-ac:#6757d9}
#ink-news.skin-amoled{--n-bg:#000;--n-card:rgba(255,255,255,.07);--n-line:rgba(255,255,255,.17);--n-txt:#f5f5fa;--n-dim:#aaaabc;--n-ac:#9b7cff}
#ink-news.skin-cyber{--n-bg:#0c1020;--n-card:rgba(255,79,163,.11);--n-line:rgba(255,79,163,.3);--n-txt:#f8efff;--n-dim:#c3acd9;--n-ac:#ff4fa3}
#ink-news.skin-sakura{--n-bg:#fff1f7;--n-card:rgba(230,83,150,.09);--n-line:rgba(180,85,130,.25);--n-txt:#592a45;--n-dim:#9e6681;--n-ac:#e65396}
#ink-news.skin-doomsday{--n-bg:#0a100d;--n-card:rgba(124,157,104,.13);--n-line:rgba(160,188,142,.32);--n-txt:#e9efe7;--n-dim:#aab8a8;--n-ac:#78975f;color-scheme:dark}
#ink-news.skin-doomsday .nw-box{background-image:radial-gradient(ellipse at 95% 0%,rgba(130,169,91,.19),transparent 48%),linear-gradient(155deg,#111a14,#080c0a 80%);border-color:#60765e;box-shadow:0 12px 42px rgba(0,0,0,.62),0 0 22px rgba(122,160,94,.08)}
#ink-news.skin-doomsday .nw-title{color:#c1d7a7;text-shadow:0 0 12px rgba(147,190,105,.24)}
#ink-news.skin-doomsday .nw-btn,#ink-news.skin-doomsday .nw-tag{background:linear-gradient(135deg,#66864f,#466443);color:#fff}
#ink-news.skin-doomsday .nw-card.new,#ink-news.skin-doomsday .nw-ban.up{border-color:#8aa777;box-shadow:inset 0 0 0 1px rgba(138,167,119,.12)}
#ink-news.boy{--n-bg:#121216;--n-card:rgba(255,255,255,.08);--n-line:rgba(255,255,255,.16);--n-txt:#f4f2ef;--n-dim:#b0adba;--n-ac:#e8573f}
#ink-news *{box-sizing:border-box}
#ink-news .nw-box{width:min(480px,100%);max-height:84dvh;display:flex;flex-direction:column;background:var(--n-bg);color:var(--n-txt);border:1.5px solid var(--n-line);border-bottom:0;border-radius:22px 22px 0 0;box-shadow:0 -10px 40px rgba(0,0,0,.5)}
@media (min-width:700px){#ink-news{align-items:center}#ink-news .nw-box{border-bottom:1.5px solid var(--n-line);border-radius:22px}}
#ink-news .nw-head{display:flex;align-items:center;gap:8px;padding:14px 16px 8px}
#ink-news .nw-title{flex:1;font-weight:800;font-size:18px;color:var(--n-ac)}
#ink-news .nw-x{width:38px;height:38px;border-radius:12px;border:1px solid var(--n-line);background:var(--n-card);color:var(--n-txt);font:inherit;font-size:16px;cursor:pointer;touch-action:manipulation}
#ink-news .nw-body{overflow-y:auto;overscroll-behavior:contain;padding:4px 16px max(18px,env(safe-area-inset-bottom))}
#ink-news .nw-ban{padding:12px;border-radius:14px;background:var(--n-card);border:1px solid var(--n-line)}
#ink-news .nw-ban.up{border-color:var(--n-ac)}
#ink-news .nw-ban-t{font-weight:800}
#ink-news .nw-ban-s{color:var(--n-dim);font-size:12.5px;margin-top:2px}
#ink-news .nw-btn{display:block;width:100%;min-height:44px;margin-top:10px;border:0;border-radius:12px;background:var(--n-ac);color:#fff;font:inherit;font-weight:800;cursor:pointer;touch-action:manipulation}
#ink-news .nw-btn:disabled{opacity:.6}
#ink-news .nw-card{margin-top:10px;padding:10px 12px;border-radius:14px;background:var(--n-card);border:1px solid var(--n-line)}
#ink-news .nw-card.new{border-color:var(--n-ac)}
#ink-news .nw-ch{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#ink-news .nw-v{font-weight:800;font-size:15px}
#ink-news .nw-tag{padding:2px 8px;border-radius:99px;background:var(--n-ac);color:#fff;font-size:10.5px;font-weight:800;letter-spacing:.5px}
#ink-news .nw-tag.cur{background:transparent;border:1px solid var(--n-ac);color:var(--n-ac)}
#ink-news .nw-d{margin-left:auto;color:var(--n-dim);font-size:12px}
#ink-news ul{margin:7px 0 0;padding-left:18px}
#ink-news li{margin:4px 0}

#ink-order{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0 4px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
#ink-order .io-pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#f1efec;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);border-radius:11px;padding:8px 12px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#ink-order .io-pill:hover{background:rgba(255,255,255,.14)}
#ink-order .io-seg{display:flex;gap:2px;margin-left:auto;padding:3px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.1);border-radius:13px}
#ink-order .io-seg button{font-size:12.5px;font-weight:600;border:0;border-radius:10px;padding:7px 12px;cursor:pointer;color:#bdbac6;background:transparent;touch-action:manipulation}
#ink-order .io-seg button.on{color:#fff;background:linear-gradient(135deg,#e8573f,#ff8a4c)}
#ink-order-status{font:12.5px/1.4 system-ui,-apple-system,sans-serif;padding:8px 11px;margin:6px 0 2px;border-radius:10px;background:rgba(90,170,255,.1);border:1px solid rgba(90,170,255,.22);color:#a9d2ff}
#ink-order-status:empty{display:none}
@media (pointer:coarse),(max-width:700px){
#ink-order{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#ink-order .io-pill{justify-content:center;min-height:48px;font-size:13.5px}
#ink-order .io-seg{grid-column:1/-1;margin:0;width:100%}
#ink-order .io-seg button{flex:1;min-height:44px;font-size:14px}
}

/* 4.17.0 — redesenho compacto: menos largura, altura e ruído visual */
#ink-panel{
  --h:32px;--hgo:38px;--r:10px;--g:5px;--fs:12px;
  width:min(218px,calc(100vw - 14px));max-height:min(72dvh,calc(100dvh - 16px));
  padding:7px;border-radius:15px;border:1px solid color-mix(in srgb,var(--ib-ac) 35%,var(--ib-line));
  background:linear-gradient(155deg,color-mix(in srgb,var(--ib-bg) 94%,#fff 6%),var(--ib-bg));
  box-shadow:0 10px 32px rgba(0,0,0,.38),0 1px 0 rgba(255,255,255,.06) inset;
  font-size:var(--fs);line-height:1.25;backdrop-filter:blur(12px)
}
#ink-panel.mob{
  --h:36px;--hgo:42px;--r:10px;--g:5px;--fs:12px;
  width:min(268px,calc(100vw - 14px));max-height:min(70dvh,calc(100dvh - 16px));
  padding:8px;border-radius:17px
}
#ink-panel .ia-head{gap:4px;min-height:27px;padding-bottom:3px}
#ink-panel .ia-title{font-size:13px;letter-spacing:.1px}
#ink-panel .ia-ib{width:27px;height:27px;border-radius:8px;font-size:12px}
#ink-panel .ia-status{
  height:auto;min-height:0;max-height:2.7em;overflow:auto;
  margin-top:3px;padding:4px 6px;border-radius:7px;
  background:color-mix(in srgb,var(--ib-card) 72%,transparent);
  font-size:10.5px;line-height:1.3
}
#ink-panel .ia-tabs{gap:3px;margin-top:5px;padding:3px;border-radius:10px}
#ink-panel .ia-tab{min-height:29px;border-radius:7px;font-size:10.5px;flex-direction:row;gap:3px}
#ink-panel .ia-go{height:var(--hgo);min-height:var(--hgo);margin-top:5px;border-radius:10px;font-size:1em;letter-spacing:.1px}
#ink-panel .ia-cont{min-height:30px;margin-top:5px;padding:4px 7px;border-radius:8px;font-size:11px}
#ink-panel .ia-row{gap:4px;margin-top:4px}
#ink-panel .ia-chip{min-height:var(--h);padding:3px 5px;border-radius:8px;font-size:10.5px}
#ink-panel .ia-row>.ia-chip{gap:3px;font-size:10.5px}
#ink-panel .ia-chip svg{width:1.1em;height:1.1em}
#ink-panel .ia-step>.ia-chip{flex-basis:32px;font-size:1.15em}
#ink-panel .ia-grid{gap:4px;margin-top:4px}
#ink-panel .ia-grid>.ia-chip{min-height:36px}
#ink-panel .ia-fold{margin-top:5px;border-color:color-mix(in srgb,var(--ib-line) 70%,transparent)}
#ink-panel .ia-fold>summary{min-height:29px;font-size:11px}
#ink-panel .ia-sec{margin:8px 2px 2px;font-size:9.5px;letter-spacing:.45px}
#ink-panel .ia-inp{min-height:32px;margin-top:4px;padding:5px 7px;border-radius:8px;font-size:11px}
#ink-panel textarea.ia-inp{min-height:48px}
#ink-panel .ia-statbox{margin-top:5px;padding:6px 8px;border-radius:9px;font-size:10.5px}
#ink-panel .ia-prep-progress{margin-top:4px}
#ink-panel .ia-prep-progress-track{height:5px}
#ink-panel .ia-prep-progress-meta{flex-direction:row;justify-content:space-between;font-size:9.5px}
#ink-panel #ink-prep-scan{font-size:9.5px;white-space:normal;line-height:1.15}
#ink-panel #ink-prep{font-weight:750}
#ink-panel .ia-pst{height:auto;max-height:2.5em;font-size:10px}
#ink-panel .ia-music-list{max-height:110px}
#ink-panel.min{padding:4px;border-radius:12px}
@media(max-width:380px){
  #ink-panel.mob{width:min(248px,calc(100vw - 12px));right:6px;bottom:6px}
}
@media(prefers-reduced-motion:no-preference){
  #ink-panel button{transition:background .14s ease,transform .14s ease,filter .14s ease}
  #ink-panel button:active{transform:scale(.97)}
}

/* 4.20.7 — skins e painel responsivos para celular e computador */
#ink-panel .ia-skins{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--g);width:100%}
#ink-panel .ia-skin{display:flex;align-items:center;justify-content:flex-start;gap:7px;min-width:0;min-height:36px;padding:5px 7px;border:1px solid var(--ib-line);border-radius:var(--r);background:var(--ib-card);color:var(--ib-txt);font-size:.88em;text-align:left;overflow:hidden}
#ink-panel .ia-skin-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ink-panel .ia-swatch{display:block;flex:none;width:17px;height:17px;border-radius:50%;border:1px solid rgba(127,127,127,.35);background:linear-gradient(135deg,#2a1622 0 50%,#ff4f9a 50%)}
#ink-panel .sw-lobo{background:linear-gradient(135deg,#161c2a 0 50%,#5f8fd0 50%)}
#ink-panel .sw-neon{background:linear-gradient(135deg,#15131f 0 50%,#a78bfa 50%)}
#ink-panel .sw-white{background:linear-gradient(135deg,#f7f8fc 0 50%,#6757d9 50%)}
#ink-panel .sw-amoled{background:linear-gradient(135deg,#000 0 50%,#9b7cff 50%)}
#ink-panel .sw-cyber{background:linear-gradient(135deg,#0c1020 0 50%,#ff4fa3 50%)}
#ink-panel .sw-sakura{background:linear-gradient(135deg,#fff1f7 0 50%,#e65396 50%)}
#ink-panel .sw-doomsday{background:linear-gradient(135deg,#080d0a 0 43%,#9ca99b 44% 60%,#557b48 61%);box-shadow:inset 0 0 0 1px rgba(220,235,210,.2)}
#ink-panel .ia-skin.on{border-color:var(--ib-ac);background:color-mix(in srgb,var(--ib-ac) 18%,var(--ib-card));color:var(--ib-txt);box-shadow:inset 0 0 0 1px var(--ib-ac)}
#ink-panel.skin-white .ia-skin.on,#ink-panel.skin-sakura .ia-skin.on{color:var(--ib-txt)}
#ink-panel.skin-white .ia-swatch,#ink-panel.skin-sakura .ia-swatch{border-color:rgba(40,40,60,.3)}

/* Computador: painel um pouco mais largo, controles compactos e hover */
@media (min-width:701px) and (pointer:fine){
  #ink-panel:not(.mob){width:min(286px,calc(100vw - 24px));max-height:min(82dvh,calc(100dvh - 24px));padding:10px}
  #ink-panel:not(.mob) .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  #ink-panel:not(.mob) .ia-skin{min-height:34px;padding:5px 8px;font-size:11.5px}
  #ink-panel:not(.mob) .ia-swatch{width:16px;height:16px}
  #ink-panel:not(.mob) .ia-skin:hover{border-color:var(--ib-ac);filter:brightness(1.08);transform:translateY(-1px)}
}

/* Celular/tablet: alvos de toque maiores, safe-area e rolagem sem cortar opções */
@media (max-width:700px),(pointer:coarse){
  #ink-panel{--h:42px;--hgo:48px;--g:6px;--fs:13px;width:min(340px,calc(100vw - 14px));right:max(7px,env(safe-area-inset-right));bottom:max(7px,env(safe-area-inset-bottom));max-width:calc(100vw - 14px);max-height:min(78dvh,calc(100dvh - env(safe-area-inset-top) - 14px));}
  #ink-panel.mob{--h:42px;--hgo:48px;--g:6px;width:min(340px,calc(100vw - 14px));padding:9px;border-radius:17px}
  #ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  #ink-panel .ia-skin{min-height:44px;padding:7px 8px;font-size:12px;gap:8px}
  #ink-panel .ia-swatch{width:19px;height:19px}
  #ink-panel button{touch-action:manipulation}
  #ink-news{padding-top:env(safe-area-inset-top)}
  #ink-news .nw-box{max-height:calc(88dvh - env(safe-area-inset-top));padding-bottom:env(safe-area-inset-bottom)}
}

/* Celular estreito e modo paisagem */
@media (max-width:360px){
  #ink-panel.mob{width:calc(100vw - 12px);right:6px;bottom:max(6px,env(safe-area-inset-bottom));padding:7px}
  #ink-panel .ia-skin{min-height:42px;padding:6px;font-size:11px;gap:5px}
  #ink-panel .ia-swatch{width:16px;height:16px}
}
@media (max-height:500px) and (max-width:900px){
  #ink-panel.mob{max-height:84dvh;width:min(320px,calc(100vw - 14px))}
  #ink-panel .ia-skins{gap:4px}
  #ink-panel .ia-skin{min-height:36px}
}

/* 4.20.11 — Painel 2.0: Avengers Doomsday, navegação lateral no PC e inferior no celular */
#ink-panel{
  --ib-bg:#080d0a;--ib-card:#17221b;--ib-line:#53644f;--ib-txt:#edf2e9;--ib-dim:#aab8a8;--ib-ac:#78975f;
  width:min(760px,calc(100vw - 32px));max-height:min(86dvh,900px);right:18px;bottom:18px;
  padding:12px;border:1px solid #71836a;border-radius:20px;
  background:radial-gradient(ellipse at 100% 0%,rgba(133,165,103,.2),transparent 38%),linear-gradient(145deg,#111a14,#080c0a 78%);
  box-shadow:0 18px 60px rgba(0,0,0,.72),0 0 0 1px rgba(190,210,175,.08),inset 0 1px rgba(235,245,225,.12);
  color:var(--ib-txt);font-size:13px;backdrop-filter:blur(18px)
}
#ink-panel.skin-doomsday{--ib-bg:#080d0a;--ib-card:#17221b;--ib-line:#53644f;--ib-txt:#edf2e9;--ib-dim:#aab8a8;--ib-ac:#78975f}
#ink-panel .ia-head{min-height:42px;padding:2px 3px 9px;border-bottom:1px solid rgba(160,185,145,.2);gap:8px}
#ink-panel .ia-title{font-size:17px;letter-spacing:.35px;color:#c1d7a7;text-shadow:0 0 14px rgba(147,190,105,.25)}
#ink-panel .ia-ib{width:34px;height:34px;border:1px solid rgba(160,185,145,.25);background:linear-gradient(145deg,#263329,#111813);border-radius:10px}
#ink-panel #ink-body{display:grid;grid-template-columns:148px minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr);grid-template-areas:"update update" "status status" "nav content";gap:9px 12px;min-height:320px;height:min(690px,calc(86dvh - 70px));max-height:calc(min(86dvh,900px) - 70px)}
#ink-panel #ink-upd{grid-area:update;min-width:0}
#ink-panel .ia-status{grid-area:status;min-height:30px;height:auto;max-height:54px;margin:0;padding:7px 10px;border:1px solid rgba(160,185,145,.17);border-radius:10px;background:rgba(20,31,23,.82);font-size:11.5px}
#ink-panel .ia-tabs{grid-area:nav;display:flex;flex-direction:column;align-self:start;gap:6px;margin:0;padding:7px;border:1px solid rgba(160,185,145,.2);border-radius:13px;background:rgba(10,16,12,.78)}
#ink-panel .ia-tab{justify-content:flex-start;flex-direction:row;gap:10px;min-height:43px;padding:0 12px;border:1px solid transparent;border-radius:9px;color:#b9c7b2;font-size:12.5px;font-weight:750;letter-spacing:.15px}
#ink-panel .ia-tab span{display:inline}
#ink-panel .ia-tab.on{color:#f5faef;background:linear-gradient(135deg,#607d4c,#344b36);border-color:#819b70;box-shadow:inset 0 1px rgba(255,255,255,.14),0 4px 14px rgba(0,0,0,.22)}
#ink-panel .ia-pane{grid-area:content;min-width:0;min-height:0;max-height:100%;overflow:auto;overscroll-behavior:contain;padding:2px 4px 8px 0;scrollbar-width:thin;scrollbar-color:#53644f transparent}
#ink-panel .ia-pane.hide{display:none}
#ink-panel .ia-pane.ghost{position:absolute;left:-9999px;top:0;width:220px;visibility:hidden;overflow:visible}
#ink-panel .ia-go{min-height:46px;height:46px;border-radius:12px;background:linear-gradient(135deg,#688b53,#38543b);border:1px solid #829b70;box-shadow:inset 0 1px rgba(255,255,255,.13),0 4px 14px rgba(0,0,0,.28);font-size:14px}
#ink-panel .ia-chip,#ink-panel .ia-skin{border:1px solid rgba(145,173,132,.22);background:linear-gradient(145deg,rgba(37,53,40,.92),rgba(19,29,22,.95));color:#e8efe3}
#ink-panel .ia-chip{min-height:38px;border-radius:10px}
#ink-panel .ia-sec{color:#b9c8ad;font-size:10px;letter-spacing:1px;margin-top:13px}
#ink-panel .ia-fold{border-top-color:rgba(158,185,142,.24)}
#ink-panel .ia-fold>summary{min-height:38px}
#ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
#ink-panel .ia-skin{min-height:42px;padding:7px 9px}
#ink-panel .ia-skin.on{border-color:#a2bd8b;background:linear-gradient(135deg,rgba(104,139,83,.48),rgba(42,65,46,.8));box-shadow:inset 0 0 0 1px #78975f}
#ink-panel .ia-prep-progress-track span{background:linear-gradient(90deg,#78975f,#c1d7a7)}
#ink-panel button:focus-visible,#ink-panel input:focus-visible,#ink-panel select:focus-visible,#ink-panel textarea:focus-visible{outline:2px solid #c1d7a7;outline-offset:2px}
#ink-panel.min{width:auto;max-height:none;padding:7px}
@media(max-width:700px),(pointer:coarse){
  #ink-panel,#ink-panel.mob{width:min(620px,calc(100vw - 12px));max-height:min(88dvh,900px);right:6px;bottom:max(6px,env(safe-area-inset-bottom));padding:9px;border-radius:17px}
  #ink-panel #ink-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr) auto;grid-template-areas:"update" "status" "content" "nav";gap:6px;height:min(78dvh,calc(88dvh - 62px));min-height:250px;max-height:calc(min(88dvh,900px) - 62px)}
  #ink-panel .ia-tabs{grid-area:nav;position:sticky;z-index:4;bottom:0;order:5;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));flex-direction:row;gap:4px;margin:0;padding:5px;padding-bottom:max(5px,env(safe-area-inset-bottom));border:1px solid rgba(160,185,145,.25);border-radius:13px;background:rgba(7,12,9,.97);box-shadow:0 -8px 22px rgba(0,0,0,.3)}
  #ink-panel .ia-status{max-height:42px;min-height:27px;padding:5px 8px;font-size:10.5px}
  #ink-panel .ia-pane{grid-area:content;max-height:100%;padding:1px 2px 8px 0}
  #ink-panel .ia-tab{justify-content:center;flex-direction:column;gap:1px;min-height:43px;padding:3px 1px;font-size:10.5px;white-space:normal}
  #ink-panel .ia-tab span{display:block;font-size:10px}
  #ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr))}
  #ink-panel .ia-go{min-height:46px}
  #ink-panel .ia-chip{min-height:40px}
  #ink-panel.min{width:auto}
}
@media(max-width:380px){
  #ink-panel,#ink-panel.mob{width:calc(100vw - 10px);right:5px;padding:7px}
  #ink-panel .ia-tab{font-size:9.5px}
  #ink-panel .ia-tab span{font-size:9px}
}
@media(prefers-reduced-motion:no-preference){
  #ink-panel .ia-tab,#ink-panel .ia-chip,#ink-panel .ia-skin{transition:background .16s ease,border-color .16s ease,transform .16s ease}
  #ink-panel .ia-tab:hover,#ink-panel .ia-chip:hover,#ink-panel .ia-skin:hover{border-color:rgba(193,215,167,.65);filter:brightness(1.12)}
}


/* 4.20.12 — correção de dimensionamento: vence as regras compactas legadas */
#ink-panel.cmp:not(.min){
  box-sizing:border-box!important;
  width:min(640px,calc(100vw - 36px))!important;
  max-width:calc(100vw - 36px)!important;
  max-height:min(86dvh,900px)!important;
  padding:13px!important;
  overflow:hidden!important;
}
#ink-panel.cmp:not(.min) #ink-body{
  box-sizing:border-box;
  width:100%;min-width:0;
  grid-template-columns:136px minmax(0,1fr)!important;
  grid-template-rows:auto auto minmax(0,1fr)!important;
  grid-template-areas:"update update" "status status" "nav content"!important;
  gap:10px 13px!important;
  height:min(720px,calc(86dvh - 82px))!important;
  min-height:280px!important;max-height:calc(86dvh - 82px)!important;
}
#ink-panel.cmp:not(.min) .ia-head{min-width:0;display:flex;align-items:center;gap:7px}
#ink-panel.cmp:not(.min) .ia-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ink-panel.cmp:not(.min) .ia-ib{flex:0 0 36px;width:36px;height:36px}
#ink-panel.cmp:not(.min) .ia-tabs{min-width:0;width:100%;align-self:start}
#ink-panel.cmp:not(.min) .ia-tab{min-width:0;width:100%;white-space:nowrap}
#ink-panel.cmp:not(.min) .ia-pane{box-sizing:border-box;width:100%;min-width:0;max-width:100%;overflow-x:hidden;overflow-y:auto;padding:2px 6px 12px 0}
#ink-panel.cmp:not(.min) .ia-row{display:flex;flex-wrap:wrap;min-width:0;gap:7px}
#ink-panel.cmp:not(.min) .ia-row>.ia-chip{flex:1 1 110px;min-width:0;white-space:normal;overflow-wrap:anywhere}
#ink-panel.cmp:not(.min) .ia-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}
#ink-panel.cmp:not(.min) .ia-grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}
#ink-panel.cmp:not(.min) .ia-grid>.ia-chip{min-width:0;white-space:normal;overflow-wrap:anywhere}
#ink-panel.cmp:not(.min) .ia-fold>summary{white-space:normal;overflow-wrap:anywhere}
@media(max-width:700px),(pointer:coarse){
  #ink-panel:not(.min),#ink-panel.mob:not(.min){
    box-sizing:border-box!important;width:min(440px,calc(100vw - 16px))!important;
    max-width:calc(100vw - 16px)!important;right:8px!important;
    bottom:max(8px,env(safe-area-inset-bottom))!important;
    max-height:min(88dvh,calc(100dvh - 16px))!important;padding:9px!important;
    overflow:hidden!important
  }
  #ink-panel:not(.min) #ink-body{
    box-sizing:border-box;width:100%;min-width:0;
    grid-template-columns:minmax(0,1fr)!important;
    grid-template-rows:auto auto minmax(0,1fr) auto!important;
    grid-template-areas:"update" "status" "content" "nav"!important;
    gap:6px!important;height:min(78dvh,calc(88dvh - 76px))!important;
    min-height:220px!important;max-height:calc(88dvh - 76px)!important
  }
  #ink-panel:not(.min) .ia-tabs{grid-area:nav;display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:4px!important;min-width:0;width:100%;margin:0!important;position:relative;bottom:auto;padding:5px!important}
  #ink-panel:not(.min) .ia-tab{min-width:0;min-height:45px;padding:3px 1px!important;white-space:normal!important;flex-direction:column!important;justify-content:center;gap:2px!important;font-size:10.5px!important}
  #ink-panel:not(.min) .ia-tab span{display:block!important;font-size:10px}
  #ink-panel:not(.min) .ia-pane{grid-area:content;min-height:0;max-height:100%;overflow-x:hidden;overflow-y:auto;padding:2px 2px 10px 0}
  #ink-panel:not(.min) .ia-row{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
  #ink-panel:not(.min) .ia-row>.ia-chip{flex:1 1 125px;min-width:0;white-space:normal;overflow-wrap:anywhere}
  #ink-panel:not(.min) .ia-grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}
}
@media(max-width:700px){
  #ink-panel.cmp:not(.min){width:min(440px,calc(100vw - 16px))!important;max-width:calc(100vw - 16px)!important;right:8px!important}
  #ink-panel.cmp:not(.min) #ink-body{grid-template-columns:minmax(0,1fr)!important;grid-template-rows:auto auto minmax(0,1fr) auto!important;grid-template-areas:"update" "status" "content" "nav"!important;height:min(78dvh,calc(88dvh - 76px))!important;min-height:220px!important;max-height:calc(88dvh - 76px)!important}
  #ink-panel.cmp:not(.min) .ia-tabs{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;flex-direction:row!important}
  #ink-panel.cmp:not(.min) .ia-tab{flex-direction:column!important;justify-content:center;white-space:normal!important}
}
@media(max-width:380px){
  #ink-panel:not(.min){width:calc(100vw - 10px)!important;max-width:calc(100vw - 10px)!important;right:5px!important;padding:7px!important}
  #ink-panel:not(.min) .ia-row>.ia-chip{flex-basis:105px}
  #ink-panel:not(.min) .ia-grid.four{grid-template-columns:repeat(2,minmax(0,1fr))}
}

/* 4.20.25 — painel compacto em telas de celular; o conteúdo continua rolável */
@media(max-width:700px),(pointer:coarse){
  #ink-panel:not(.min),#ink-panel.mob:not(.min){
    box-sizing:border-box!important;
    width:min(380px,calc(100vw - 32px))!important;
    max-width:calc(100vw - 32px)!important;
    right:16px!important;
    max-height:min(64dvh,calc(100dvh - 24px))!important;
    padding:8px!important;
    border-radius:15px!important
  }
  #ink-panel:not(.min) #ink-body{
    height:min(54dvh,calc(64dvh - 68px))!important;
    min-height:170px!important;
    max-height:calc(64dvh - 68px)!important;
    gap:5px!important
  }
  #ink-panel:not(.min) .ia-head{min-height:36px!important;padding:1px 2px 6px!important;gap:6px!important}
  #ink-panel:not(.min) .ia-title{font-size:15px!important}
  #ink-panel:not(.min) .ia-ib{width:32px!important;height:32px!important}
  #ink-panel:not(.min) .ia-status{min-height:24px!important;max-height:34px!important;padding:4px 7px!important;font-size:10px!important}
  #ink-panel:not(.min) .ia-tab{min-height:38px!important}
  #ink-panel:not(.min) .ia-go{height:42px!important;min-height:42px!important;font-size:13px!important}
  #ink-panel:not(.min) .ia-chip{min-height:35px!important;font-size:12px!important}
}

/* 4.20.45 — no PC, o painel fica translúcido enquanto lê e volta ao normal ao passar o mouse */
@media (hover:hover) and (pointer:fine){
  #ink-panel.run:not(:hover):not(:focus-within){opacity:.6;transition:opacity .2s ease}
  #ink-panel.run:hover,#ink-panel.run:focus-within{opacity:1;transition:opacity .15s ease}
}
`;

    function injectCSS() {
        if ($('ink-css') && $('ink-css').dataset.v === VERSION) return;
        const old = $('ink-css'); if (old) old.remove();
        const s = document.createElement('style');
        s.id = 'ink-css'; s.dataset.v = VERSION; s.textContent = CSS;
        (document.head || document.documentElement).appendChild(s);
    }

    /* ================================================================== *
     * 14. PAINEL
     * ================================================================== */
    function panelUsesTouchLayout() {
        const width = Number(window.innerWidth) || document.documentElement.clientWidth || 1024;
        try { return width < 700 || window.matchMedia('(pointer: coarse)').matches; }
        catch (e) { return width < 700; }
    }
    let panelViewportEventsBound = false;
    function syncPanelViewport() {
        const panel = $('ink-panel');
        if (!panel) return;
        const mobile = panelUsesTouchLayout();
        const desiredClass = mobile ? 'mob' : 'cmp';
        if (panel.classList.contains(desiredClass)) return;
        panel.classList.toggle('mob', mobile);
        panel.classList.toggle('cmp', !mobile);
    }

    function buildPanel() {
        if ($('ink-panel')) return;
        const u = document.createElement('div');
        u.id = 'ink-panel';
        u.classList.add(panelUsesTouchLayout() ? 'mob' : 'cmp');   // acompanha largura e tipo de ponteiro
        if (cfg.min) u.classList.add('min');
        u.innerHTML = `
<div class="ia-head" id="ink-head">
  <div class="ia-title" id="ink-title">Ink ${VERSION}</div>
  <button class="ia-ib" id="ink-news-btn" title="Novidades">🆕<i class="ia-dot" id="ink-news-dot" hidden></i></button>
  <button class="ia-ib" id="ink-upd-chk" title="Verificar atualização">🔄</button>
  <button class="ia-ib" id="ink-mini-go" title="Ler">${ICO.play}</button>
  <button class="ia-ib" id="ink-min" title="minimizar">${ICO.min}</button>
</div>
<div id="ink-body">
  <div id="ink-upd" hidden></div>
  <div class="ia-status" id="ink-status" role="status"></div>
  <nav class="ia-tabs" aria-label="Navegação principal">
    <button class="ia-tab" data-tab="read" type="button" role="tab" aria-label="Início e leitura">📖 <span>Ler</span></button>
    <button class="ia-tab" data-tab="music" type="button" role="tab" aria-label="Música">🎵 <span>Música</span></button>
    <button class="ia-tab" data-tab="tune" type="button" role="tab" aria-label="Aparência e ajustes">🎚 <span>Ajustes</span></button>
    <button class="ia-tab" data-tab="more" type="button" role="tab" aria-label="Estatísticas e ferramentas">⚙ <span>Mais</span></button>
  </nav>

  <div class="ia-pane" data-pane="read">
    <button class="ia-cont" id="ink-cont" hidden><span></span></button>
    <button class="ia-go" id="ink-go">${ICO.play}<span>Ler sozinho</span></button>
    <div class="ia-sec">Ritmo automático fixo: 10 segundos por página</div>
    <details class="ia-fold" id="ink-event-missions" open>
      <summary>🎯 Missões de eventos</summary>
      <div id="ink-event-missions-status" class="ia-mstat">Detectando missões de leitura…</div>
      <div id="ink-event-missions-list"></div>
      <div class="ia-row"><button class="ia-chip" id="ink-event-missions-scan">↻ Atualizar missões</button><button class="ia-chip" id="ink-event-missions-start" disabled>▶ Ler para cumprir missões</button><button class="ia-chip" id="ink-event-missions-all">⚡ Atualizar + resgatar</button></div>
      <div class="ia-mstat">Compatível com eventos que exibem metas de leitura na página. A coleta de XP/recompensas continua no botão oficial do evento.</div>
    </details>
    <div class="ia-row"><button class="ia-chip" id="ink-prep" title="Arruma e salva as bolhas de todas as páginas">🧰 Preparar capítulo</button><button class="ia-chip" id="ink-prep-scan" title="Alterna para detecção por estabilidade do contador, sem depender da linha vermelha">🔴 Varredura: normal</button></div>
    <div class="ia-row"><button class="ia-chip" id="ink-tinta" title="Para o preparo quando o site avisar que as Tintas de hoje acabaram; continue depois em Continuar">⏸ Parar se as Tintas acabarem</button></div>
    <div class="ia-row" hidden><button class="ia-chip" id="ink-prep-go">▶ Continuar</button></div>
    <div class="ia-pst" id="ink-prep-st" hidden></div>
    <div class="ia-prep-progress" id="ink-prep-progress-wrap" hidden><div class="ia-prep-progress-track"><span id="ink-prep-progress"></span></div><div class="ia-prep-progress-meta"><span id="ink-prep-progress-label">0/0 páginas</span><span id="ink-prep-eta"></span></div></div>
    <details class="ia-fold">
      <summary>🧰 Ferramentas avançadas de preparo</summary>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-sim">🧪 Simular sem salvar</button><button class="ia-chip" id="ink-prep-copy">📋 Copiar relatório</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-retry">↻ Refazer pendentes</button><button class="ia-chip" id="ink-prep-undo">↶ Voltar preparo</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-notify">🔔 Avisos: ligados</button><button class="ia-chip" id="ink-prep-permission">Ativar notificação</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-pace">⚡ Ritmo adaptativo: ligado</button></div>
      <div class="ia-sec">Fila de capítulos</div>
      <div class="ia-row"><button class="ia-chip" id="ink-queue-add">＋ Adicionar capítulos listados</button><button class="ia-chip" id="ink-queue-run">▶ Preparar fila</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-queue-current">＋ Adicionar capítulo atual</button><button class="ia-chip" id="ink-queue-pause">⏸ Pausar fila</button><button class="ia-chip" id="ink-queue-clear">Limpar fila</button></div>
      <div id="ink-queue-status" class="ia-mstat"></div><div id="ink-queue-list" class="ia-music-list"></div>
      <div class="ia-sec">Atalhos: Alt+Shift+I iniciar · K parar · J continuar</div>
    </details>
    <div class="ia-grid four">
      <button class="ia-chip" id="ink-manga">${ICO.book}<span>Mangá</span></button>
      <button class="ia-chip" id="ink-auto">✓<span>Auto-próx</span></button>
      <button class="ia-chip" id="ink-voice">${ICO.voice}<span>Voz</span></button>
      <button class="ia-chip" id="ink-eye">🌙<span>Olho</span></button>
    </div>
    <details class="ia-fold">
      <summary>Mais atalhos</summary>
      <div class="ia-grid">
        <button class="ia-chip" id="ink-perf">⚡<span>Leve</span></button>
        <button class="ia-chip" id="ink-full">⛶<span>Tela cheia</span></button>
        <button class="ia-chip" id="ink-girl">👧<span>Menina</span></button>
        <button class="ia-chip" id="ink-sharec">🔗<span>Compartilhar</span></button>
        <button class="ia-chip" id="ink-skipintro" title="Fecha avisos e novidades que o site abre ao entrar">⏭<span>Pular telas</span></button>
      </div>
    </details>
  </div>

  <div class="ia-pane hide" data-pane="tune">
    <div class="ia-sec">Voz do audiolivro</div>
    <select class="ia-inp" id="ink-vsel"></select>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-vr-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-vr">1×</span>
      <button class="ia-chip" id="ink-vr+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Filtro de olho</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyel-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyel">25%</span>
      <button class="ia-chip" id="ink-eyel+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Skins</div>
    <div class="ia-skins" role="group" aria-label="Escolher aparência">
      ${SKINS.map(k => `<button class="ia-skin" data-skin="${k.id}" type="button" aria-pressed="${cfg.skin === k.id}" title="Aplicar skin ${k.nome}"><span class="ia-swatch sw-${k.id}" aria-hidden="true"></span><span class="ia-skin-name">${k.emo} ${k.nome}</span></button>`).join('')}
    </div>
    <div class="ia-sec">Missão: meta de páginas</div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-meta-btn">🎯 <span id="ink-meta-lbl">Ligar meta</span></button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-meta-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-meta-val">10</span>
      <button class="ia-chip" id="ink-meta+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Meta diária de leitura</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-daily-" aria-label="Diminuir meta diária">−</button>
      <span class="ia-val" id="ink-daily-val">10 páginas</span>
      <button class="ia-chip" id="ink-daily+" aria-label="Aumentar meta diária">+</button>
    </div>
  </div>

  <div class="ia-pane" data-pane="music">
    <div class="ia-sec">YouTube</div>
    <input class="ia-inp" id="ink-yt-url" type="text" inputmode="url" autocomplete="off" placeholder="Cole o link (vídeo ou playlist)">
    <div class="ia-row">
      <button class="ia-chip" id="ink-yt-go" style="flex:2">▶ Tocar link</button>
      <button class="ia-chip" id="ink-yt-show" title="Mostrar/ocultar vídeo">🎬</button>
      <button class="ia-chip" id="ink-yt-x" title="Fechar player">✖</button>
    </div>
    <div id="ink-yt-box"></div>
    <div class="ia-sec">Controles</div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-music-prev">⏮</button>
      <button class="ia-chip" id="ink-music-play">▶</button>
      <button class="ia-chip" id="ink-music-next">⏭</button>
    </div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-music-vol-">🔉 −</button>
      <span class="ia-val" id="ink-music-vol">60%</span>
      <button class="ia-chip" id="ink-music-vol+">🔊 +</button>
    </div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-duck">🎧 Baixar volume na fala</button>
    </div>
    <div class="ia-mstat" id="ink-music-status"></div>
    <details class="ia-fold">
      <summary>☁ Drive (opcional)</summary>
    <input class="ia-inp" id="ink-mus-url" type="text" autocomplete="off" placeholder="URL do app da web (Apps Script)">
    <input class="ia-inp" id="ink-mus-key" type="password" autocomplete="off" placeholder="Chave">
    <div class="ia-row">
      <button class="ia-chip" id="ink-mus-sync">☁ Sincronizar</button>
      <button class="ia-chip" id="ink-mus-shuf">🔀</button>
    </div>
    <div class="ia-music-list" id="ink-music-list"></div>
    </details>
  </div>

  <div class="ia-pane hide" data-pane="more">
    <div class="ia-statbox" id="ink-stats"></div>
    <details class="ia-fold">
      <summary>😴 Timer de sono</summary>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-slm-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-slm">Desligado</span>
      <button class="ia-chip" id="ink-slm+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-slc-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-slc">Sem limite de cap.</span>
      <button class="ia-chip" id="ink-slc+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-mstat" id="ink-sl-st"></div>
    </details>
    <details class="ia-fold">
      <summary>🌙 Filtro automático</summary>
    <div class="ia-row"><button class="ia-chip" id="ink-eyeauto">Auto por horário</button></div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyef-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyef">das 20h</span>
      <button class="ia-chip" id="ink-eyef+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyet-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyet">às 7h</span>
      <button class="ia-chip" id="ink-eyet+" aria-label="Aumentar">+</button>
    </div>
    </details>
    <details class="ia-fold">
      <summary>📖 Leitura e idioma</summary>
    <div class="ia-grid">
      <button class="ia-chip" id="ink-perwork">📌<span>Por obra</span></button>
      <button class="ia-chip" id="ink-skip">🧹<span>Pular lixo</span></button>
      <button class="ia-chip" id="ink-media">🔒<span>Tela bloq.</span></button>
    </div>
    <div class="ia-row"><button class="ia-chip" id="ink-skipauto">⏭ Pular telas sozinho</button></div>
    <div class="ia-sec">Idioma do OCR / voz</div>
    <select class="ia-inp" id="ink-ocrl"></select>
    </details>
    <details class="ia-fold">
      <summary>💘 Cantada</summary>
    <div class="ia-row">
      <button class="ia-chip" id="ink-cp">📋 Copiar</button>
      <button class="ia-chip" id="ink-sharep">💬 Enviar</button>
    </div>
    </details>
    <details class="ia-fold">
      <summary>🔁 Pronúncia e fala</summary>
    <div class="ia-row"><button class="ia-chip" id="ink-repeat">🔁 Repetir última fala</button></div>
    <textarea class="ia-inp" id="ink-dict" spellcheck="false" placeholder="Uma por linha: Luffy=Lúfi"></textarea>
    </details>
    <details class="ia-fold">
      <summary>⭐ Favoritos</summary>
    <input class="ia-inp" id="ink-fav-note" maxlength="80" placeholder="Anotação (opcional)">
    <div class="ia-row"><button class="ia-chip" id="ink-fav-add">⭐ Salvar esta página</button></div>
    <div id="ink-fav-list"></div>
    </details>
    <details class="ia-fold">
      <summary>⌨ Atalhos (PC)</summary>
    <div style="white-space:pre-line">Alt+Shift+P: ler / pausar
Alt+Shift+V: voz
Alt+Shift+R: repetir fala
Alt+Shift+S: salvar favorito
Alt+Shift+M: minimizar / expandir painel
Alt+Shift+I: iniciar preparo · K: parar · J: continuar</div>
    </details>
    <details class="ia-fold">
      <summary>📍 Marcadores e Ler depois</summary>
      <input class="ia-inp" id="ink-bookmark-note" maxlength="100" placeholder="Anotação do marcador (opcional)">
      <div class="ia-row"><button class="ia-chip" id="ink-bookmark-add">📍 Marcar página</button><button class="ia-chip" id="ink-later-add">＋ Ler depois</button></div>
      <div class="ia-sec">Marcadores</div><div id="ink-bookmark-list"></div>
      <div class="ia-sec">Ler depois</div><div id="ink-later-list"></div>
      <div class="ia-sec">Histórico desta obra</div><div id="ink-history-list"></div>
    </details>
    <details class="ia-fold">
      <summary>💾 Backup completo</summary>
    <textarea class="ia-inp" id="ink-bk" spellcheck="false" placeholder="Exporte aqui, ou cole um backup e toque em Importar"></textarea>
    <div class="ia-row">
      <button class="ia-chip" id="ink-bk-ex">💾 Exportar tudo</button>
      <button class="ia-chip" id="ink-bk-im">📥 Importar texto</button>
      <button class="ia-chip" id="ink-bk-file-btn">📂 Abrir arquivo</button>
      <input id="ink-bk-file" type="file" accept=".json,application/json" hidden>
    </div>
    </details>
  </div>
</div>`;
        (document.body || document.documentElement).appendChild(u);
        if (!panelViewportEventsBound) {
            window.addEventListener('resize', syncPanelViewport, { passive: true });
            window.addEventListener('orientationchange', syncPanelViewport, { passive: true });
            panelViewportEventsBound = true;
        }

        // ---- Handlers ----
        // O botão de leitura não deve trocar a aba do painel. Mantém a aba
        // realmente selecionada antes do clique e bloqueia qualquer clique
        // acidental propagado para os controles de navegação.
        const toggleReadFromPanel = ev => {
            if (ev) { ev.preventDefault(); ev.stopPropagation(); }
            const panel = $('ink-panel');
            const selected = panel && panel.querySelector('.ia-tab.on[data-tab]');
            const tabBefore = selected ? selected.dataset.tab : (cfg.tab || 'read');
            if (cfg.tab !== tabBefore) { cfg.tab = tabBefore; saveCfg(); }
            if (Prep.on) setStatus('⚠ Espere o preparo terminar ou pare-o');
            else if (running) stop('Parado.');
            else mainLoop();
            // refreshPanel() atualiza os botões de execução; a navegação fica
            // sob controle do usuário e permanece na aba que estava aberta.
            if (cfg.tab !== tabBefore) { cfg.tab = tabBefore; saveCfg(); }
            applyTab();
        };
        $('ink-go').onclick = toggleReadFromPanel;
        $('ink-mini-go').onclick = toggleReadFromPanel;
        $('ink-event-missions-scan').onclick = () => { EVENT_MISSIONS.lastScan = 0; scanEventMissions(); setStatus('Missões do evento atualizadas.'); };
        $('ink-event-missions-start').onclick = toggleEventMissionRun;
        $('ink-event-missions-all').onclick = () => {
            EVENT_MISSIONS.lastScan = 0;
            scanEventMissions(true);
            processReadyEventClaims();
            setStatus('⚡ Missões verificadas e resgates disponíveis acionados. Confira o evento para confirmar.');
        };
        scanEventMissions();
        $('ink-prep').onclick = () => Prep.start(false, { simulate: cfg.prepQueueAuto ? !!cfg.prepQueueSim : !!cfg.prepSimMode });
        $('ink-prep-scan').onclick = () => {
            cfg.prepScanAlt = !cfg.prepScanAlt;
            saveCfg();
            $('ink-prep-scan').textContent = cfg.prepScanAlt ? '🔴 Varredura: alternativa' : '🔴 Varredura: normal';
            $('ink-prep-scan').classList.toggle('on', cfg.prepScanAlt);
            setStatus(cfg.prepScanAlt
                ? '🔴 Varredura alternativa ligada: aguardando contador estável e controles das bolhas'
                : '🔴 Varredura normal ligada: reconhecendo a linha vermelha do site');
        };
        $('ink-prep-scan').textContent = cfg.prepScanAlt ? '🔴 Varredura: alternativa' : '🔴 Varredura: normal';
        $('ink-prep-scan').classList.toggle('on', !!cfg.prepScanAlt);
        $('ink-prep-go').onclick = () => Prep.start(true);
        $('ink-prep-sim').onclick = () => { cfg.prepSimMode = !cfg.prepSimMode; saveCfg(); $('ink-prep-sim').classList.toggle('on', cfg.prepSimMode); setStatus(cfg.prepSimMode ? '🧪 Simulação ligada: o preparo não salva alterações' : '🧰 Modo normal de preparo'); };
        $('ink-prep-copy').onclick = () => Prep.copyReport();
        $('ink-prep-retry').onclick = () => Prep.retryFailed();
        $('ink-prep-undo').onclick = () => Prep.rollback();
        $('ink-prep-notify').onclick = () => { cfg.prepNotify = cfg.prepNotify === false; saveCfg(); $('ink-prep-notify').textContent = cfg.prepNotify ? '🔔 Avisos: ligados' : '🔕 Avisos: desligados'; };
        $('ink-prep-pace').onclick = () => { cfg.prepAutoPace = cfg.prepAutoPace === false; saveCfg(); $('ink-prep-pace').textContent = cfg.prepAutoPace ? '⚡ Ritmo adaptativo: ligado' : '⏸ Ritmo adaptativo: desligado'; $('ink-prep-pace').classList.toggle('on', cfg.prepAutoPace); };
        $('ink-prep-permission').onclick = async () => { if (!('Notification' in window)) { setStatus('Notificações não suportadas neste navegador'); return; } try { const p = await Notification.requestPermission(); cfg.prepNotifications = p === 'granted'; saveCfg(); $('ink-prep-permission').textContent = cfg.prepNotifications ? '🔔 Notificações ativadas' : 'Ativar notificação'; setStatus(cfg.prepNotifications ? '✓ Notificações ativadas' : 'Notificações não autorizadas'); } catch(e) { setStatus('⚠ Não consegui ativar notificações'); } };
        $('ink-queue-add').onclick = () => PrepQueue.addListed();
        $('ink-queue-current').onclick = () => PrepQueue.addCurrent();
        $('ink-queue-run').onclick = () => PrepQueue.start();
        $('ink-queue-clear').onclick = () => PrepQueue.clear();
        $('ink-queue-pause').onclick = () => PrepQueue.pause();
        $('ink-tinta').classList.toggle('on', !!cfg.tintaStop);
        $('ink-tinta').onclick = () => { cfg.tintaStop = !cfg.tintaStop; saveCfg(); $('ink-tinta').classList.toggle('on', cfg.tintaStop); setStatus(cfg.tintaStop ? '⏸ O preparo vai parar quando as Tintas de hoje acabarem' : '▶ O preparo segue mesmo com as Tintas acabadas'); };
        $('ink-upd-chk').onclick = () => checkUpdate(true);
        $('ink-news-btn').onclick = () => openNews();
        $('ink-min').onclick = () => { cfg.min = !cfg.min; saveCfg(); applyMin(); };
        $$('[data-tab]', u).forEach(b => b.onclick = () => { cfg.tab = b.dataset.tab; saveCfg(); applyTab(); });
        $('ink-cont').onclick = goContinue;
        $('ink-manga').onclick = () => { cfg.manga = !cfg.manga; saveCfg(); workSave(); OrderBar.sync(); refreshPanel(); };
        $('ink-auto').onclick = () => { cfg.auto = !cfg.auto; saveCfg(); refreshPanel(); };
        $('ink-voice').onclick = toggleVoice;
        $('ink-eye').onclick = toggleEye;
        $('ink-girl').onclick = () => { cfg.girl = !cfg.girl; saveCfg(); applyTheme(); };
        $('ink-perf').onclick = () => { cfg.perf = !isPerf(); saveCfg(); tickStop(); applyTheme(); refreshPanel(); };
        $('ink-full').onclick = toggleFull;
        $('ink-sharec').onclick = shareChapter;
        $('ink-skipintro').onclick = () => { SkipIntro.now(); };
        $$('[data-skin]', u).forEach(b => b.onclick = () => { cfg.skin = b.dataset.skin; saveCfg(); applyTheme(); });
        $('ink-meta-btn').onclick = metaToggle;
        $('ink-meta-').onclick = () => { cfg.metaGoal = Math.max(1, cfg.metaGoal - 1); saveCfg(); metaPaint(); refreshPanel(); };
        $('ink-meta+').onclick = () => { cfg.metaGoal = Math.min(300, cfg.metaGoal + 1); saveCfg(); metaPaint(); refreshPanel(); };
        $('ink-daily-').onclick = () => { cfg.dailyGoal = Math.max(1, cfg.dailyGoal - 1); saveCfg(); statsPaint(); refreshPanel(); };
        $('ink-daily+').onclick = () => { cfg.dailyGoal = Math.min(300, cfg.dailyGoal + 1); saveCfg(); statsPaint(); refreshPanel(); };

        // voz
        $('ink-vsel').onchange = e => { cfg.vname = e.target.value; saveCfg(); };
        const stepRate = d => {
            let i = 0, best = 1e9;
            VRATES.forEach((v, k) => { const dd = Math.abs(v - cfg.vrate); if (dd < best) { best = dd; i = k; } });
            cfg.vrate = VRATES[Math.min(VRATES.length - 1, Math.max(0, i + d))];
            saveCfg(); refreshPanel();
        };
        $('ink-vr-').onclick = () => stepRate(-1);
        $('ink-vr+').onclick = () => stepRate(1);

        // olho
        const stepEye = d => { cfg.eyeLvl = Math.min(0.6, Math.max(0.05, Math.round((cfg.eyeLvl + d) * 100) / 100)); saveCfg(); applyEye(); refreshPanel(); };
        $('ink-eyel-').onclick = () => stepEye(-0.05);
        $('ink-eyel+').onclick = () => stepEye(0.05);

        // música
        $('ink-yt-url').value = cfg.ytUrl || '';
        $('ink-yt-url').addEventListener('keydown', e => { if (e.key === 'Enter') ytLoad(); });
        $('ink-yt-go').onclick = ytLoad;
        $('ink-yt-x').onclick = () => { ytStop(); musStatus('Player fechado'); };
        $('ink-yt-show').onclick = () => { cfg.ytShow = !cfg.ytShow; saveCfg(); refreshPanel(); };
        $('ink-music-play').onclick = musToggle;
        $('ink-music-prev').onclick = () => musNext(-1);
        $('ink-music-next').onclick = () => musNext(1);
        $('ink-music-vol-').onclick = () => musVolStep(-0.1);
        $('ink-music-vol+').onclick = () => musVolStep(0.1);
        $('ink-duck').onclick = () => { cfg.duck = cfg.duck === false; saveCfg(); if (cfg.duck === false) musDuck(false); refreshPanel(); };
        $('ink-mus-url').value = cfg.musicUrl || '';
        $('ink-mus-key').value = cfg.musicKey || '';
        $('ink-mus-url').onchange = e => { cfg.musicUrl = e.target.value.trim(); saveCfg(); };
        $('ink-mus-key').onchange = e => { cfg.musicKey = e.target.value.trim(); saveCfg(); };
        $('ink-mus-sync').onclick = musSync;
        $('ink-mus-shuf').onclick = () => { MUS.shuffle = !MUS.shuffle; $('ink-mus-shuf').classList.toggle('on', MUS.shuffle); };

        // mais
        $('ink-slm-').onclick = () => { cfg.sleepMin = stepIn(SLEEP_MIN, cfg.sleepMin | 0, -1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slm+').onclick = () => { cfg.sleepMin = stepIn(SLEEP_MIN, cfg.sleepMin | 0, 1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slc-').onclick = () => { cfg.sleepCaps = stepIn(SLEEP_CAP, cfg.sleepCaps | 0, -1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slc+').onclick = () => { cfg.sleepCaps = stepIn(SLEEP_CAP, cfg.sleepCaps | 0, 1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-eyeauto').onclick = () => { cfg.eyeAuto = !cfg.eyeAuto; EYEA.last = null; saveCfg(); eyeAutoTick(); refreshPanel(); };
        const hr = (k, d) => { cfg[k] = ((cfg[k] | 0) + d + 24) % 24; EYEA.last = null; saveCfg(); eyeAutoTick(); refreshPanel(); };
        $('ink-eyef-').onclick = () => hr('eyeFrom', -1);
        $('ink-eyef+').onclick = () => hr('eyeFrom', 1);
        $('ink-eyet-').onclick = () => hr('eyeTo', -1);
        $('ink-eyet+').onclick = () => hr('eyeTo', 1);
        $('ink-perwork').onclick = () => { cfg.perWork = !cfg.perWork; saveCfg(); if (cfg.perWork) workSave(); refreshPanel(); };
        $('ink-skip').onclick = () => { cfg.skipJunk = !cfg.skipJunk; saveCfg(); refreshPanel(); };
        $('ink-skipauto').onclick = () => { cfg.skipIntro = !cfg.skipIntro; saveCfg(); refreshPanel(); };
        $('ink-media').onclick = () => { cfg.media = cfg.media === false; saveCfg(); if (cfg.media === false) kaStop(); else if (running) kaStart(); refreshPanel(); };
        const sel = $('ink-ocrl');
        OCR_LANGS.forEach(l => { const o = document.createElement('option'); o.value = l.id; o.textContent = l.nome; sel.appendChild(o); });
        sel.onchange = e => {
            cfg.ocrLang = e.target.value; cfg.vname = ''; saveCfg(); fillVoices(); refreshPanel();
            if (cfg.voice) ocrWorker().catch(x => setStatus('⚠ OCR: ' + (x.message || x)));
        };
        $('ink-cp').onclick = copyCantada;
        $('ink-sharep').onclick = () => shareText(TICK.cur || '');
        $('ink-bk-ex').onclick = backupExport;
        $('ink-bk-im').onclick = backupImport;
        $('ink-bk-file-btn').onclick = () => $('ink-bk-file').click();
        $('ink-bk-file').onchange = async e => {
            const file = e.target.files && e.target.files[0]; if (!file) return;
            try { $('ink-bk').value = await file.text(); backupImport(); }
            catch (err) { setStatus('⚠ Não consegui ler o arquivo de backup'); }
            e.target.value = '';
        };
        $('ink-repeat').onclick = repeatLine;
        $('ink-dict').value = cfg.dict || '';
        $('ink-dict').oninput = e => { cfg.dict = e.target.value; saveCfg(); };
        $('ink-fav-add').onclick = favAdd;
        $('ink-bookmark-add').onclick = bookmarkAdd;
        $('ink-later-add').onclick = laterAddCurrent;
        favPaint(); bookmarkPaint(); laterPaint(); historyPaint(); PrepQueue.paint();
        $('ink-prep-sim').classList.toggle('on', !!cfg.prepSimMode);
        $('ink-prep-notify').textContent = cfg.prepNotify === false ? '🔕 Avisos: desligados' : '🔔 Avisos: ligados';
        $('ink-prep-pace').textContent = cfg.prepAutoPace === false ? '⏸ Ritmo adaptativo: desligado' : '⚡ Ritmo adaptativo: ligado';
        $('ink-prep-pace').classList.toggle('on', cfg.prepAutoPace !== false);
        $('ink-prep-permission').textContent = cfg.prepNotifications ? '🔔 Notificações ativadas' : 'Ativar notificação';
        document.addEventListener('keydown', hotkeys, true);

        // campos de texto: não deixa as teclas vazarem pros atalhos do site
        ['keydown', 'keyup', 'keypress'].forEach(t => u.addEventListener(t, e => {
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.stopPropagation();
        }));

        // Drag (e toque no título = copiar a cantada)
        const head = $('ink-head');
        let drag = null;
        const onDown = e => {
            if (e.button > 0 || e.target.closest('button')) return;
            const r = u.getBoundingClientRect();
            drag = { id: e.pointerId, ox: e.clientX - r.left, oy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, w: r.width, h: r.height, moved: false, title: !!e.target.closest('#ink-title') };
            try { head.setPointerCapture(e.pointerId); } catch (x) { }
            e.preventDefault();
        };
        const onMove = e => {
            if (!drag || e.pointerId !== drag.id) return;
            if (!drag.moved) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return; drag.moved = true; }
            const x = Math.max(0, Math.min(innerWidth - drag.w, e.clientX - drag.ox));
            const y = Math.max(0, Math.min(innerHeight - drag.h, e.clientY - drag.oy));
            u.style.left = x + 'px'; u.style.top = y + 'px'; u.style.bottom = 'auto'; u.style.right = 'auto';
            cfg.pos = { x, y };
        };
        const onUp = e => {
            if (!drag || e.pointerId !== drag.id) return;
            const d = drag; drag = null;
            if (d.moved) saveCfg();
            else if (d.title && e.type === 'pointerup') copyCantada();
        };
        head.addEventListener('pointerdown', onDown);
        head.addEventListener('pointermove', onMove);
        head.addEventListener('pointerup', onUp);
        head.addEventListener('pointercancel', onUp);
        // abrir/fechar uma seção muda a altura: mantém o painel dentro da tela
        u.addEventListener('toggle', applyPos, true);

        fillVoices(); musPaintList(); musPaintBtn();
        refreshPanel(); applyTheme(); applyTab(); applyMin(); applyEye(); metaPaint(); contPaint(); statsPaint();
    }

    function applyTab() {
        const u = $('ink-panel'); if (!u) return;
        const t = ['music', 'tune', 'more'].includes(cfg.tab) ? cfg.tab : 'read';
        $$('[data-tab]', u).forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
        $$('[data-pane]', u).forEach(pn => pn.setAttribute('role', 'tabpanel'));
        const r = u.querySelector('[data-pane="read"]'), m = u.querySelector('[data-pane="music"]'), x = u.querySelector('[data-pane="more"]'), tu = u.querySelector('[data-pane="tune"]');
        if (r) r.classList.toggle('hide', t !== 'read');
        if (tu) tu.classList.toggle('hide', t !== 'tune');
        if (x) x.classList.toggle('hide', t !== 'more');
        if (m) m.classList.toggle('ghost', t !== 'music'); // fica fora da tela (não some) p/ o YouTube continuar tocando
        if (t === 'more') statsPaint();
        applyPos();
    }
    function applyMin() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('min', !!cfg.min);
        const b = $('ink-min');
        if (b) b.innerHTML = cfg.min ? ICO.max : ICO.min;
        applyPos();
    }
    function applyPos() {
        const u = $('ink-panel'); if (!u || !cfg.pos) return;
        const r = u.getBoundingClientRect();
        const x = Math.min(Math.max(0, cfg.pos.x), Math.max(0, innerWidth - r.width));
        const y = Math.min(Math.max(0, cfg.pos.y), Math.max(0, innerHeight - r.height));
        u.style.left = x + 'px'; u.style.top = y + 'px'; u.style.bottom = 'auto'; u.style.right = 'auto';
    }
    /* ---- Modo menina: cantadas rolando no lugar do título/versão ---- */
    const CANTADAS = [
        "Você tem um mapa? Porque eu me perdi no brilho dos seus olhos.",
        "Você não é pescoço, mas mexeu com a minha cabeça.",
        "Se você fosse um sanduíche, seu nome seria x-princesa!",
        "Me chama de espírito obsessor e me deixa te possuir.",
        "Eu perdi meu número de telefone, me empresta o seu?",
        "Você não usa calcinha, você usa um porta-joias",
        "Havia dois ursos o Beijaeu e o Mebeija, então, o Beijaeu morreu. Quem sobrou?",
        "Seu nome é Tamara, né? Por que você TAMARAvilhosa.",
        "Estou fazendo uma campanha de doação de órgãos! Então, não quer doar seu coração pra mim?",
        "Você é o ovo que faltava na minha marmita.",
        "Você não foi feita com velas, fitinhas vermelhas, mel e rosas, mas é uma simpatia!",
        "Eu vou te dar um beijo. Se você não gostar, me devolve, tá?",
        "Não me formei em cardiologia, mas quero cuidar do seu coração.",
        "Você achou a minha chave, porque só ela abre o cadeado do seu coração.",
        "Se te fizer sorrir e com o olhar te conquistar, não a deixa partir, chegou a hora de amar.",
        "Nos detalhes da vida, você é o arco-íris que sempre enfeita o meu céu.",
        "Fazer Enem, só se for pra entrar no seu coração.",
        "No Whatsapp é ruim, deixa eu falar no seu ouvidinho.",
        "Se nada é para sempre, então, vem ser meu nada.",
        "Você é linda, mas está um pouco pálida: talvez seja cansaço de estar sempre passando no meu pensamento.",
        "Se beleza brotasse em ovos você seria dona da granja inteira!",
        "Você é o doce de leite que falta no meu churros.",
        "Seu pai é dono da Tam? — Não, por quê? — Porque queria saber como é que faz pra ter um avião desse em casa!",
        "Papo de urubu, pena de galinha, se você quer um beijinho dê uma risadinha.",
        "Eu não sou o Luciano Huck, mas eu quero você no meu lar doce lar, sua linda!",
        "Em cima da colina passa boi passa boiada, só saio da sua frente quando for minha namorada.",
        "Você não é piso molhado, mas eu já tô pronto, pra te passar o rodo, sua linda!",
        "Gata, eu rezo 1/3, para achar 1/2 De te levar pra 1/4!",
        "Me chama de previsão do tempo e diz que tá rolando um clima.",
        "Não sou traficante, mas eu quero a sua boca.",
        "Meu nome é Arnaldo, mas pode me chamar de Naldo, pois quando eu te vi perdi o ar.",
        "Seu pai é mecânico? Porque você é uma graxinha!",
        "Meu nome é muito grande. Melhor você me chamar de “Amor”.",
        "Você acredita em amor à primeira vista ou devo passar por aqui mais uma vez?",
        "Gata, você não é semáforo, mas é de parar o trânsito.",
        "Não sou o Papai Noel, mas eu poderia te proporcionar uma noite feliz.",
        "Você não é GPS quebrado, mas me deixa sem rumo.",
        "Você não é colesterol, mas afetou meu coração.",
        "Fica comigo que eu faço esquecer o João. — Que João? — Viu só, já está esquecendo…",
        "A pressa é sua inimiga? Porque eu ouvi dizer que a pressa é inimiga da perfeição.",
        "Pode até ter muita gente interessada, mas só consigo achar você interessante.",
        "Com você, parei de entender matemática. Sinto que somos sempre 1, apesar de sermos 2.",
        "Você é tão desejada quanto uma sexta-feira!",
        "Me perdi dentro de mim mesmo. E, quando me encontrei, foi com saudades de você.",
        "Aquele chocolate que faz declaração: Serenata de Amor.",
        "Black Friday do meu beijo: pede um e leva dois.",
        "Pessoas tentam agradar pessoas com coisas de valores. Eu tento te agradar com tudo que sou. Tem algo mais valioso do que isso?",
        "Você é poesia personificada.",
        "Agora, eu entendo qual a razão de chamarem de borboletas no estômago.",
        "Não existe amor à primeira vista. O que existe é a pessoa certa, no momento certo. Você por acaso estava lá!",
        "Casando comigo você nunca vai pegar na enxada! Só vai ter que fazer amor desde a manhã até a madrugada!",
        "Primeiramente, você é tão linda que não caga, lança bombom!",
        "Eu não sou plano de saúde, mas, se você quiser, eu acabo com a sua carência, sua linda.",
        "“Pulei na água até o umbigo, então, quer ficar comigo?”",
        "Gata, me pega no colo? É que minha mãe vem vindo e eu queria contar que andei de avião.",
        "Será que desligaram o wi-fi da horta? Meu chuchuzinho não está online.",
        "Tem certeza de que você não é um extraterrestre? Porque você abduziu o meu coração.",
        "Gata, seu nome é Camila? — Sim, por quê? — Então, vem “camilamber”!",
        "Você tem um band-aid? Porque ralei meu joelho caindo de amores por você.",
        "Se você está aqui, quem está gerenciando o céu?",
        "Você é tão gata que se eu te matar de amor ainda sobram mais 6 vidas.",
        "A economia grega anda tão ruim assim? — Por quê? — Porque até uma deusa grega como você veio morar aqui!",
        "Se felicidade fosse dinheiro, você seria o Banco Central e eu seria o maior investidor.",
        "Me passa o seu Twitter? O meu pai disse que eu devo seguir o meu sonho.",
        "Gata, você deve comer Photoshop no café da manhã! Pra ser tão linda assim!",
        "Desculpe, eu não já fiquei com você antes? Não? Vamos dar um jeito nisso.",
        "Não sou manteiga de cacau, mas adoraria amaciar seus lábios.",
        "Gata, que roupa feia, tira isso agora, sua linda!",
        "Sabe qual a diferença entre você e um milhão de reais? É que um milhão de reais eu tenho na minha casa.",
        "Vamos viajar o mundo usando meus créditos de desconto no Airbnb?",
        "Você é sempre gostosa assim ou hoje tá fantasiada de lasanha?",
        "Gata, você é uma paçoca? Porque só de sentir o cheiro já dá vontade de comer, sua linda!",
        "Você tem brigadeiro? — Não. — Então, me dá um beijinho.",
        "Você gosta de Toddy? Se você quiser, eu posso ser Toddynho seu.",
        "Você é como um bom café da manhã… Dá energia para um novo dia.",
        "Me chama de demaquilante e me deixa tirar seu batom.",
        "Gata, por você eu dou até um stop no jogo online, bebê.",
        "Eu até ficaria comigo mesmo, mas vou deixar essa oportunidade para você.",
        "Você não é Receita Federal, mas poderia se declarar pra mim.",
        "É melhor você controlar sua língua. Guarde ela aqui, junto da minha.",
        "Gata, queria saber se doeu quando você caiu do céu.",
        "O Natal está chegando, e eu não acredito em Papai Noel, mas queria que ele me desse você de presente de fim de ano.",
        "O único mal que eu quero para você, é que a sua mãe seja minha sogra.",
        "Eu só posso estar com problema de visão, porque eu não vejo a hora de te dar uns pega.",
        "Você não é horário de verão, mas eu gostaria de perder uma hora com você.",
        "Você não é GPS, mas queria encontrar o caminho das curvas do seu corpo.",
        "Nessa brincadeira de dizer que te amei, muitas vezes já fui campeão. Agora, me dê a recompensa e deixe eu entrar no teu coração.",
        "Quer saber uma verdade constrangedora? Eu nunca fui beijado por um anjo. Então, quer ser a primeira?",
        "Soube que você é a chave perfeita para abrir a porta do meu coração.",
        "Alguém sabe me dizer se Cicatricure já está curando as feridas do coração?",
        "Eu não sou o Yoshi, mas daria minha vida por você.",
        "Você não é o Pikachu, mas é sempre a minha primeira escolha.",
        "Meu amor é igual level no Tibia, infinito.",
        "Gata, desliga esse firewall e me deixa entrar em você.",
        "Você não é o Death Note, mas também causa ataque cardíaco.",
        "Quando eu te vi até joguei fora o meu Memory Card, você é inesquecível.",
        "Você vai receber a carta de Hogwarts, porque o que você faz com o meu coração só pode ser bruxaria.",
        "Meu sonho era ser o Batman para que você me chamasse sempre que precisasse de alguém. Como não tenho bat-sinal, vem de zap!",
        "Você conhece o Mario? Então, vem ser minha Peach!",
        "Eu sei que não sou herói da DC, mas você, com certeza, é, porque olha… que Maravilha.",
        "Não sou o Stephen King, mas meu coração fica iluminado quando você olha pra mim.",
        "Você não é Tesseract, entretanto, é a única pessoa capaz de abrir as portas do meu coração.",
        "Quando eu te vi deu tela azul…",
        "Me chama de Ash Ketchum, que eu te mostro meu Pikachu.",
        "Não sei sua composição corporal, mas chutaria lítio, neodímio, oxigênio e carbono. Sabe por quê? Porque você é Li-Nd-O-NA.",
        "Nosso amor é de outro mundo, porque mesmo fora da gravidade da Terra, eu ainda ficaria caidinho por você.",
        "Gata, entre Star Wars e Star Trek, eu queria mesmo era star com você.",
        "Se você fosse um algoritmo, seria o mais eficiente em roubar meu coração",
        "Gata, você é a senha do meu wi-fi, porque, sempre que te vejo, minha conexão fica mais forte.",
        "Você não é o Google, mas tem tudo o que eu procuro, sua linda!",
        "Desculpa, não te ouvi. Ah, você não falou nada? E não quer começar a falar comigo agora?",
        "Sempre fui bom em língua portuguesa, mas depois que te conheci notei que o dicionário ainda não tem uma palavra que defina com exatidão a tua perfeição.",
        "A previsão do meu horóscopo acertou em cheio. Ela dizia que hoje seria um dia de grandes emoções por causa da entrada de um novo amor na minha vida.",
        "Vou guardar para sempre esse dia na memória, porque foi o dia que eu conheci você, o amor da minha vida.",
        "Baixou a temperatura? Não? É que desde que você se aproximou de mim senti tantos arrepios.",
        "Hoje escutei uma música que me lembrou a que vai tocar no nosso casamento.",
        "Ei, o cupido te ligou? Ele queria pedir para você devolver o meu coração.",
        "Eu não sou dinheiro, mas posso te fazer feliz!",
        "Meu amor por você é igual à obra do governo: nunca acaba.",
        "Você é muito fofo(a), mas temos um problema: você gosta ou não de passas?",
        "O meu telefone continua corrigindo automaticamente seu nome para “Amor”. Acredito que seja um sinal.",
        "Você não é massagem cardíaca, mas reanima o meu coração!",
        "Eu queria ser grego, mas grego eu não posso ser, porque grego tem várias deusas e minha única deusa é você.",
        "Vontade de fazer aquilo que começa com s: ser o amor da sua vida.",
        "Com licença, você teria um amigo em comum que pudesse nos apresentar?",
        "Está vendo este meu amigo? Então, ele quer saber se você me acha fofo(a).",
        "Existe um vazio no meu coração que tem as suas medidas.",
        "Se preto fosse paixão e branco fosse carinho, o que eu sinto por você seria xadrezinho.",
        "Posso tirar uma foto sua? É para mostrar ao Papai Noel o que eu quero de presente.",
        "Da próxima vez que alguém me perguntar qual é meu tipo, irei mostrar a sua foto de perfil.",
        "Está calor, né? Mas não é de hoje que eu me derreto por você.",
        "Eu tenho uma memória terrível. Felizmente, você é inesquecível.",
        "Não sou poeta, mas seus olhos são a inspiração que eu precisava.",
        "Quando estou ao seu lado, sinto como se estivesse flutuando nas nuvens.",
        "Você é a definição perfeita de fofura. Não consigo resistir!",
        "Seu sorriso é como um raio de sol em um dia chuvoso. Não consigo evitar sorrir quando estou perto de você.",
        "Sua mãe é uma rosa e seu pai um jasmim, admiro os dois porque fizeram você especialmente para mim.",
        "Você pode não ser o meu primeiro/minha primeira, mas pode ser meu último/minha última.",
        "Estou escrevendo um artigo sobre as coisas boas da vida. Posso te incluir nele?",
        "Sua presença é tão cativante que o tempo parece parar quando você entra em uma sala.",
        "A sua companhia ilumina qualquer ambiente.",
        "Em um mundo repleto de imitações, você é uma obra-prima original que impressiona a todos ao redor.",
        "Seu charme e graça são como uma dança delicada que encanta a todos que têm o privilégio de testemunhar.",
        "Seus olhos brilham como safiras preciosas, e sua voz é como um suave acorde de violino.",
        "Você é uma poesia em movimento, sua delicadeza encanta a todos ao seu redor.",
        "Em um mundo ruidoso, sua elegância se destaca em um sussurro suave, conquistando corações sem esforço.",
        "Nada na vida é perfeito, mas você é o que mais se aproxima da perfeição.",
        "Seu pai é astronauta? Porque você é uma estrela.",
        "Você é de Brasília? Porque é um tesouro nacional.",
        "Ei, acabei de notar que você me notou. Então só queria avisar que notei você também.",
        "Onde é que eu deixo meu currículo para concorrer à vaga de amor da sua vida?",
        "Seu nome é VIVO? Porque você é tudo o que eu mais quero.",
        "Você acredita em amor à primeira vista? Nem eu. Espera, deixa eu te olhar de novo.",
        "Gata, você não é enquete do Datafolha, mas me deixa com a curiosidade de saber o resultado.",
        "Você é a tradução da palavra perfeição no dicionário.",
        "Eu não sou jardineiro, mas eu quero cuidar do seu jardim.",
        "Você é o arco-íris da minha vida.",
        "Me chama de outdoor e deixa eu fazer propaganda da sua beleza.",
        "Você é o meu mundo, mas eu quero ser o seu universo.",
        "Seu sorriso é a chave para o meu coração.",
        "Você é tão linda que até as flores invejam você.",
        "Me dê uma chance de te fazer feliz.",
        "Você é a música que eu mais gosto de ouvir.",
        "Você é a molécula de hidrogênio? Porque sem você não posso existir.",
        "Gata, eu sou um elétron e você é um próton. Nós dois juntos formamos um átomo de amor.",
        "Se eu fosse um ácido nucleico, você seria a minha hélice complementar.",
        "Você é uma equação matemática? Porque sem você não faz sentido.",
        "Querida, eu sou como o DNA helicase, eu quero desembrulhar seu código genético.",
        "Gato, você é um neutrino? Porque você é extremamente rápido e passa por mim sem nenhum impedimento.",
        "Você é um exoplaneta? Porque eu quero estudar tudo sobre você.",
        "Você é a minha constante de Planck. Sem você, nada faz sentido.",
        "Você é a hipótese de Riemann? Porque eu não posso deixar de pensar em você.",
        "Você é como um campo magnético, eu sou a carga elétrica e juntos nós podemos criar algo incrível.",
        "Gato, eu sou um químico e você é meu experimento favorito.",
        "Você é como uma molécula de hidrocarboneto, simples, mas com um potencial ilimitado.",
        "Você é uma força fundamental da natureza? Porque eu não posso resistir a você.",
        "Você é uma molécula aromática? Porque você é excepcionalmente bonita e única.",
        "Gata, você é um fóton? Porque você ilumina meu mundo.",
        "Você é tão linda(o) que acelera meu batimento cardíaco mais rápido do que um reator nuclear.",
        "Você é o carbono? Porque eu sinto uma ligação especial entre nós.",
        "Meu amor por você é como a entropia, sempre aumentando e nunca diminuindo.",
        "Você é o potencial de ação do meu neurônio, porque me deixa eletrizado(a) sempre que te vejo.",
        "Se você fosse um fóssil, eu te desenterraria e te chamaria de tesouro, sua linda.",
        "Se eu fosse uma enzima, seria helicase para despir seu DNA e replicar nosso amor.",
        "Você deve ser a força gravitacional, porque você atrai meu olhar onde quer que esteja.",
        "Meu amor por você é como pi: irracional, infinito e impossível de ser calculado.",
        "Eu só quero que você saiba, que eu estou pensando em você agora mesmo.",
        "Se você me der um beijo eu te dou um doce, um doce, um doce",
        "Você é a luz que ilumina o meu caminho, é o amor que eu sinto todo dia",
        "Você é como uma canção de amor, que não sai da minha cabeça",
        "Você é a música que eu quero tocar, a razão do meu cantar",
        "Você é a minha melodia preferida, não consigo tirar você da minha mente",
        "Você é como uma música que eu não consigo parar de ouvir, sempre presente em minha mente",
        "Você é a letra mais bonita que eu já escrevi, a canção que eu sempre quis ouvir",
        "Você é o meu ritmo, a batida do meu coração, a música que me faz feliz",
        "Você é como uma sinfonia perfeita, cada nota, cada acorde, é como música para os meus ouvidos",
        "Você é como uma música que toca no meu coração, que me faz sorrir, que me faz sonhar",
        "Você é a trilha sonora da minha vida, a melodia que eu quero cantar para sempre",
        "Você é como uma música que eu não consigo parar de ouvir, que me faz dançar, que me faz feliz",
        "Você é a música que eu sempre quis escrever, a canção que eu sempre quis cantar",
        "Você é como uma música que me faz sentir vivo, que me faz sonhar, que me faz amar",
        "Você é o meu filme favorito, não consigo parar de assistir a você.",
        "Você é o meu par perfeito para assistir ao filme ‘Um Amor Para Recordar’",
        "Eu gostaria de convidá-lo para assistir a um filme comigo. Qualquer um, desde que você esteja lá.",
        "Você é a minha cena favorita em cada filme",
        "Você é tão incrível que eu me sinto como se estivesse em um filme de ação toda vez que estou com você",
        "Eu queria ser a sua mocinha em um filme de aventura",
        "Você é o meu final feliz em cada filme romântico",
        "Você é a minha ‘Era Uma Vez’ preferida. E eu adoraria ser o seu ‘Felizes Para Sempre’",
        "Gato, você é tão lindo que poderia ser o protagonista de qualquer filme",
        "Você é o meu filme de terror favorito, porque eu sempre tenho um susto quando você chega perto.",
        "Eu poderia passar o dia inteiro assistindo a filmes com você. Vamos tentar isso?",
        "Gato, eu adoraria ser a protagonista do seu filme de amor",
        "Você é o meu ator favorito, e eu adoraria ter uma cena romântica com você",
        "Gata, você é tão incrível que eu sinto como se estivesse em um filme de comédia romântica toda vez que estou com você",
        "Você é o meu herói de ação preferido, e eu adoraria ser a sua parceira em qualquer missão",
        "Você é um sol em um dia de chuva.",
        "Com você, o meu clima interno está sempre ensolarado.",
        "Não precisa chover, só quero você molhada(o) de suor.",
        "Você é como um arco-íris em um dia cinzento.",
        "Você me faz sentir como se estivesse em um dia ensolarado mesmo quando está chovendo.",
        "Com você, o clima sempre fica quente.",
        "Você é a brisa fresca que eu preciso em um dia quente.",
        "Você é como uma tempestade de verão, intensa e inesquecível.",
        "Você é o meu clima ideal para qualquer dia.",
        "Com você, eu não preciso de sol para me aquecer.",
        "Você é como uma nevasca, linda e mágica.",
        "Com você, o inverno se torna a minha estação favorita.",
        "Você é a brisa suave que me acalma em um dia quente.",
        "Com você, até mesmo uma tempestade fica tranquila.",
        "Você é como um raio de sol em um dia nublado.",
        "Seu sorriso é como a resposta certa na prova, me faz sentir um verdadeiro vencedor.",
        "Você é como o lápis HB, sempre presente nas minhas anotações.",
        "Com você, eu me sinto como em uma aula de química, atraído pela sua química pessoal.",
        "Com você, eu sinto que posso conquistar qualquer coisa, assim como conquistei minha formatura.",
        "Com você, eu me sinto como em uma aula de matemática, encontrando a solução perfeita.",
        "Com você, eu me sinto como em uma aula de artes, apreciando a beleza de cada detalhe.",
        "Você é a luz do meu palco, iluminando todos os meus passos.",
        "Com você, eu me sinto como em uma peça de Shakespeare, vivendo um amor proibido.",
        "Você é como um ator de primeira classe, me fazendo querer aplaudir cada gesto seu.",
        "Você é como uma obra-prima teatral, capaz de me fazer sentir emoções intensas.",
        "Você é como uma trilha sonora emocionante, capaz de me fazer sentir cada nota.",
        "Seu sorriso é como o motor de um carro, me faz acelerar o coração.",
        "Você é como uma Harley Davidson, intensa e cheia de estilo.",
        "Você é como uma Lamborghini, exótica e fascinante.",
        "Se eu tivesse que escolher entre ter uma Ferrari e passar um tempo com você, escolheria você. Porque a única coisa melhor do que uma Ferrari é uma companhia maravilhosa."
    ];
    const TICK = { order: [], i: 0, on: false, t: 0, cur: '' };
    const tickNext = () => {
        if (TICK.i >= TICK.order.length) {
            TICK.order = CANTADAS.map((_, k) => k);
            for (let k = TICK.order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [TICK.order[k], TICK.order[j]] = [TICK.order[j], TICK.order[k]]; }
            TICK.i = 0;
        }
        return CANTADAS[TICK.order[TICK.i++]];
    };
    function tickStart() {
        const t = $('ink-title'); if (!t) return;
        if (TICK.on && t.querySelector('.ia-tick-in')) return;
        clearTimeout(TICK.t);
        TICK.on = true;
        t.textContent = '';
        t.classList.add('tick');
        const sp = document.createElement('span');
        sp.className = 'ia-tick-in';
        t.appendChild(sp);
        let reduce = false; try { reduce = matchMedia('(prefers-reduced-motion:reduce)').matches; } catch (e) { }
        const still = reduce || isPerf();   // modo leve: texto parado, sem redesenhar a tela o tempo todo
        t.classList.toggle('still', still);
        if (still) sp.style.paddingLeft = '0';
        const show = () => {
            if (!TICK.on || !sp.isConnected) return;
            if (still && TICK.cur && (document.hidden || cfg.min)) { TICK.t = setTimeout(show, 20000); return; }
            const s = tickNext();
            TICK.cur = s;
            sp.textContent = s;
            if (still) { sp.style.display = 'inline'; TICK.t = setTimeout(show, 20000); return; }
            sp.style.animation = 'none'; void sp.offsetWidth;
            sp.style.animation = `ink-tick ${Math.max(9, (s.length * 5.5 + 170) / 38).toFixed(1)}s linear 1`;
        };
        sp.addEventListener('animationend', show);
        show();
    }
    function tickStop() {
        TICK.on = false; clearTimeout(TICK.t);
        const t = $('ink-title'); if (!t) return;
        t.classList.remove('tick');
        t.textContent = '';
    }

    function applyTheme() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('boy', !cfg.girl && curSkin().id === 'gato');
        SKINS.forEach(k => u.classList.toggle('skin-' + k.id, curSkin().id === k.id));
        $$('[data-skin]', u).forEach(b => {
            const selected = b.dataset.skin === curSkin().id;
            b.classList.toggle('on', selected);
            b.setAttribute('aria-pressed', selected ? 'true' : 'false');
        });
        const t = $('ink-title');
        if (t) {
            t.title = curSkin().nome + ' ' + VERSION;
            if (cfg.girl) tickStart();
            else { tickStop(); t.textContent = curSkin().nome + ' ' + VERSION; }
        }
        const g = $('ink-girl');
        if (g) g.classList.toggle('on', cfg.girl);
        newsTheme();
    }
    function applyEye() {
        let o = $('ink-eye-el');
        if (!cfg.eye || !location.pathname.startsWith('/ler/')) { if (o) o.remove(); }
        else {
            if (!o) {
                o = document.createElement('div');
                o.id = 'ink-eye-el';
                o.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482000' + (IS_MOBILE ? '' : ';mix-blend-mode:multiply');
                document.body.appendChild(o);
            }
            const a = Math.min(0.6, Math.max(0.05, cfg.eyeLvl));
            o.style.background = IS_MOBILE ? `rgba(255,150,40,${0.04 + a * 0.3})` : `rgba(255,${Math.round(190 - a * 150)},${Math.round(110 - a * 150)},${0.35 + a * 0.9})`;
        }
        const b = $('ink-eye'); if (b) b.classList.toggle('on', cfg.eye);
    }
    function toggleEye() { cfg.eye = !cfg.eye; saveCfg(); applyEye(); }
    function toggleVoice() {
        cfg.voice = !cfg.voice; saveCfg(); refreshPanel();
        if (!cfg.voice) { cancelSpeech(); musDuck(false); return; }
        if (!TTS || !ptVoices().length) setStatus('⚠ Nenhuma voz encontrada para este idioma');
        else ocrWorker().then(() => { if (!running) setStatus('Audiolivro pronto'); }).catch(e => setStatus('⚠ OCR: ' + (e.message || e)));
    }
    function fillVoices() {
        const sel = $('ink-vsel'); if (!sel) return;
        const list = ptVoices();
        const cur = currentVoice();
        sel.textContent = '';
        if (!list.length) { const o = document.createElement('option'); o.textContent = 'Nenhuma voz para este idioma'; sel.appendChild(o); return; }
        list.forEach(v => {
            const o = document.createElement('option');
            o.value = v.name; o.textContent = (isNatural(v) ? '★ ' : '') + v.name.replace(/^Microsoft\s+/, '');
            if (cur && v.name === cur.name) o.selected = true;
            sel.appendChild(o);
        });
    }
    function refreshPanel() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('run', running);
        u.classList.toggle('lite', isPerf());
        const g = $('ink-go');
        const mg = $('ink-mini-go');
        // só recria os ícones quando o estado muda
        if (g && g.dataset.run !== String(running)) {
            g.dataset.run = String(running);
            g.innerHTML = running ? ICO.pause + '<span>Pausar</span>' : ICO.play + '<span>Ler sozinho</span>';
            if (mg) mg.innerHTML = running ? ICO.pause : ICO.play;
        }
        // 4.13.3: cada texto só é reescrito se mudou (setText)
        const ma = $('ink-manga'); if (ma) ma.classList.toggle('on', cfg.manga);
        const au = $('ink-auto'); if (au) au.classList.toggle('on', cfg.auto);
        const vo = $('ink-voice'); if (vo) vo.classList.toggle('on', cfg.voice);
        const pe = $('ink-perf'); if (pe) pe.classList.toggle('on', isPerf());
        const ey = $('ink-eye'); if (ey) ey.classList.toggle('on', cfg.eye);
        setText($('ink-vr'), String(cfg.vrate) + '×');
        setText($('ink-eyel'), Math.round(cfg.eyeLvl * 100) + '%');
        setText($('ink-meta-val'), String(cfg.metaGoal));
        setText($('ink-daily-val'), `${cfg.dailyGoal} páginas`);
        const dk = $('ink-duck'); if (dk) dk.classList.toggle('on', cfg.duck !== false);
        const ys = $('ink-yt-show'); if (ys) ys.classList.toggle('on', cfg.ytShow !== false);
        const yb = $('ink-yt-box'); if (yb) yb.classList.toggle('off', cfg.ytShow === false);
        // novidades 4.5.0
        const fu = $('ink-full'); if (fu) fu.classList.toggle('on', !!cfg.full);
        setText($('ink-slm'), cfg.sleepMin ? cfg.sleepMin + ' min' : 'Desligado');
        setText($('ink-slc'), cfg.sleepCaps ? cfg.sleepCaps + (cfg.sleepCaps === 1 ? ' capítulo' : ' capítulos') : 'Sem limite de cap.');
        const ea = $('ink-eyeauto'); if (ea) ea.classList.toggle('on', !!cfg.eyeAuto);
        setText($('ink-eyef'), 'das ' + (cfg.eyeFrom | 0) + 'h');
        setText($('ink-eyet'), 'às ' + (cfg.eyeTo | 0) + 'h');
        const pw = $('ink-perwork'); if (pw) pw.classList.toggle('on', !!cfg.perWork);
        const sk = $('ink-skip'); if (sk) sk.classList.toggle('on', !!cfg.skipJunk);
        const me = $('ink-media'); if (me) me.classList.toggle('on', cfg.media !== false);
        const sa = $('ink-skipauto'); if (sa) sa.classList.toggle('on', cfg.skipIntro !== false);
        const ol = $('ink-ocrl'); if (ol && ol.value !== curLang().id) ol.value = curLang().id;
        contPaint();
        musPaintBtn();
    }

    /* ================================================================== *
     * 15. INIT
     * ================================================================== */
    function init() {
        injectCSS();
        buildPanel();
        applyPos();
        BubbleSorter.start();
        OrderBar.build();
        mediaInit();
        SkipIntro.start();
        if (window.InkNative && cfg.full) applyFull();
        // Retoma o ponto exato da leitura guardado no histórico, se a obra abrir na mesma página.
        let resumeRecord = null;
        try {
            resumeRecord = JSON.parse(sessionStorage.getItem('ink_resume') || 'null');
            if (resumeRecord) sessionStorage.removeItem('ink_resume');
        } catch (e) { }
        resumeRecord = resumeRecord || cfg.last;
        if (!cfg.prepQueueAuto && !(cfg.prep && cfg.prep.path === location.pathname) && resumeRecord && resumeRecord.path === location.pathname + location.search && Number(resumeRecord.page) > 1) {
            READ_RESUME.busy = true;
            let touched = false;
            const cancelResume = () => { touched = true; READ_RESUME.busy = false; };
            document.addEventListener('pointerdown', cancelResume, { once: true, capture: true });
            document.addEventListener('keydown', cancelResume, { once: true, capture: true });
            setTimeout(async () => {
                try {
                    if (!touched) {
                        const st = await new Promise(resolve => {
                            const t0 = Date.now();
                            const poll = () => { const v = readState(); const n = v.p != null ? v.p : v.pg; if (n != null || Date.now() - t0 > 7000) return resolve(v); setTimeout(poll, 100); };
                            poll();
                        });
                        const currentPage = st.p != null ? st.p : st.pg;
                        if (!touched && currentPage != null && currentPage < Number(resumeRecord.page)) await Prep.resumeToPage(resumeRecord.page);
                        else if (!touched) setStatus('↩ Você parou em: ' + (resumeRecord.label || `página ${resumeRecord.page}`));
                    }
                } finally {
                    READ_RESUME.busy = false;
                    document.removeEventListener('pointerdown', cancelResume, true);
                    document.removeEventListener('keydown', cancelResume, true);
                }
            }, 1700);
        } else if (resumeRecord) {
            if (resumeRecord.label) setTimeout(() => setStatus('↩ Você parou em: ' + resumeRecord.label), 1800);
        }
        // novidades: na 1ª instalação só marca como vista; depois de atualizar, abre sozinho uma vez
        if (!cfg.seenVer) { cfg.seenVer = VERSION; saveCfg(); }
        else if (cfg.seenVer !== VERSION) setTimeout(() => { if (!$('ink-news')) openNews(); }, 2500);
        newsDot();
        setTimeout(() => checkUpdate(false), 4000);
        setInterval(() => checkUpdate(false), 6 * 3600 * 1000);
        // o site é SPA: reavalia a barra de capítulos, o filtro de olho, a obra atual e o "continuar" ao navegar
        setInterval(() => { try { workTick(); eyeAutoTick(); if (document.hidden) return; siteTick(); OrderBar.build(); applyEye(); contPaint(); } catch (e) { } }, 1500);
        // grava onde você está lendo (mais espaçado no modo leve)
        setInterval(() => { try { trackRead(); } catch (e) { } }, isPerf() ? 4000 : 2500);
        eyeAutoTick();
        PrepQueue.resumeOnOpen();
    }
    const safeInit = guard('init', init);
    const boot = async () => {
        // Aguarda a recuperação (limitada a 1,2 s na abertura do banco) antes
        // de montar a interface, evitando aplicar configurações restauradas tarde demais.
        try { await restoreCfgFromIndexedDB(); }
        catch (e) {
            if (!/IndexedDB indisponível/i.test(String(e && (e.message || e) || e))) logErr('config-restore', e);
        }
        safeInit();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();

    console.info(`[Ink] v${VERSION} carregado`);
})();
/*INK_EOF*/// ==UserScript==
// @name         Ink Leitor
// @namespace    ink-leitor
// @version      4.20.46
// @description  Ink Leitor: Painel 2.0 responsivo, leitura automática, OCR/TTS, preparo inteligente, histórico, metas e backup
// @match        https://www.ink.app.br/*
// @match        https://ink.app.br/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js
// @downloadURL  https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js
// ==/UserScript==

/* ====================================================================
 *  REGRAS OBRIGATÓRIAS PARA QUALQUER IA QUE EDITAR ESTE ARQUIVO
 *  1. O arquivo entregue deve SEMPRE se chamar exatamente: content.js
 *     (nunca content_v2.js, ink.js, novo.js etc.).
 *  2. Entregar o arquivo COMPLETO, nunca só trechos ou "diffs".
 *  3. Aumentar a versão em AMBOS os lugares: "@version" (cabeçalho)
 *     e "const VERSION = '…'" (logo abaixo). O atualizador lê a segunda.
 *  4. Manter o formato exato: const VERSION = 'X.Y.Z';
 *  5. NÃO apagar nem mover a ÚLTIMA linha do arquivo: o comentário de uma linha só com
 *     a palavra INK_EOF entre barra-asterisco e asterisco-barra, como já está no final.
 *     (o painel recusa atualizar se o arquivo do GitHub vier cortado, sem esse marcador).
 * ==================================================================== */
(() => {
    'use strict';
    if (window.__ink) return;
    window.__ink = true;
    const VERSION = '4.20.46';

    /* Atualização persistente para PC e APK Android.
       O botão Atualizar guarda o script novo no localStorage e recarrega a página;
       na abertura, esta rotina executa a cópia mais nova antes do script embutido.
       Quando o script embutido já estiver na mesma versão ou em versão mais nova, descarta a cópia guardada. */
    if ((window.__INK_PC__ || window.InkNative) && !window.__inkHot) {
        try {
            const j = JSON.parse(localStorage.getItem('ink_pc_hot') || 'null');
            if (j && typeof j.text === 'string' && j.ver) {
                const a = String(j.ver).split('.').map(Number), b = VERSION.split('.').map(Number);
                let newer = false;
                for (let i = 0; i < 4; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) { newer = d > 0; break; } }
                if (!newer) localStorage.removeItem('ink_pc_hot');
                else if (j.text.trimEnd().endsWith('/*' + 'INK_EOF' + '*/')) {
                    window.__inkHot = true;
                    window.__ink = false;
                    try { new Function(j.text)(); return; }
                    catch (e) { console.warn('[Ink] não consegui rodar a versão nova guardada', e); window.__ink = true; }
                }
            }
        } catch (e) { }
    }

    /* ---- 4.8.3: erro do script não pode chegar no tratador de erros do site ---- */
    const ERRS = [];
    const logErr = (onde, e) => {
        try {
            ERRS.push({ onde, msg: String((e && (e.stack || e.message)) || e).slice(0, 300), t: Date.now() });
            if (ERRS.length > 20) ERRS.shift();
            console.warn('[Ink] erro em ' + onde, e);
        } catch (x) { }
    };
    window.__inkErrs = ERRS;
    const guard = (onde, f) => function () {
        try {
            const r = f.apply(this, arguments);
            if (r && typeof r.catch === 'function') r.catch(e => logErr(onde, e));
            return r;
        } catch (e) { logErr(onde, e); }
    };
    const _st = window.setTimeout.bind(window), _si = window.setInterval.bind(window);
    const setTimeout = (f, ms, ...a) => typeof f === 'function' ? _st(guard('timeout', f), ms, ...a) : _st(f, ms);
    const setInterval = (f, ms, ...a) => typeof f === 'function' ? _si(guard('interval', f), ms, ...a) : _si(f, ms);
    const MutationObserver = class extends window.MutationObserver { constructor(cb) { super(guard('observer', cb)); } };

    /* modo seguro: dura 30 min e desliga o que mexe no DOM do site (PopupFix, Pular telas, Ordenar capítulos, Arrumar bolhas) */
    const SAFE = (() => { try { return Date.now() - (+sessionStorage.getItem('ink_safe') || 0) < 30 * 60000; } catch (e) { return false; } })();
    if (SAFE) console.info('[Ink] modo seguro ativo');

    /* se o SITE mostrar a tela de erro: 1ª vez recarrega; 2ª vez recarrega em modo seguro; depois desiste (sem loop) */
    (() => {
        const RX = /O Ink n[aã]o abriu neste aparelho/i;
        const t0 = Date.now();
        const tick = () => {
            if (!document.body) return;
            const t = document.body.textContent || '';
            const bad = t.length < 4000 && RX.test(t);
            if (!bad) {
                if (Date.now() - t0 > 20000) { try { sessionStorage.removeItem('ink_retry'); } catch (e) { } }
                if (Date.now() - t0 > 60000) clearInterval(iv);
                return;
            }
            let n = 0; try { n = +sessionStorage.getItem('ink_retry') || 0; } catch (e) { }
            if (n >= 2) { try { setStatus('⚠ O site não abriu (tentei 2x). Veja o console: [Ink]'); } catch (e) { } return; }
            try {
                sessionStorage.setItem('ink_retry', String(n + 1));
                if (n >= 1) sessionStorage.setItem('ink_safe', String(Date.now()));
            } catch (e) { }
            location.reload();
        };
        const iv = setInterval(tick, 1500);
    })();

    const IS_MOBILE = (() => {
        try { return matchMedia('(pointer:coarse)').matches || innerWidth < 700; }
        catch (e) { return innerWidth < 700; }
    })();

    /* ================================================================== *
     *  1. UTILS
     * ================================================================== */
    const $ = id => document.getElementById(id);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // 4.20.42: junta rajadas de mutações do DOM (o site é React e muda o tempo todo) numa execução só
    const coalesce = (fn, ms) => { let t = 0; return () => { if (t) return; t = setTimeout(() => { t = 0; try { fn(); } catch (e) { logErr('observer', e); } }, ms); }; };
    const rnd = (a, b) => a + Math.random() * (b - a);
    const txt = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
    // 4.13.3: só mexe no DOM quando o texto realmente mudou (evita redesenhar e o painel pular)
    const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
    // 4.20.32: elemento do SITE no ponto (ignora o painel e os demais elementos do próprio Ink).
    // Sem isso, com o painel por cima do centro da tela, a leitura automática achava o painel como
    // "página" e rolava o painel para baixo sozinho em vez de rolar o quadrinho.
    const INK_OWN = '#ink-panel,#ink-eye-el,#ink-news,#ink-order,#ink-dbg,.ink-prev';
    const siteAt = (x, y) => {
        let list = [];
        try { list = document.elementsFromPoint(x, y); } catch (e) { return document.elementFromPoint(x, y); }
        for (const e of list) { if (!e.closest || !e.closest(INK_OWN)) return e; }
        return null;
    };

    /* ================================================================== *
     *  2. CONFIG
     * ================================================================== */
    const CFG_KEY = 'ink_cfg_v4';
    const DEFAULTS = {
        speed: 1.5, auto: true, voice: false, vrate: 1, vname: '',
        dict: '', favs: [], prep: null, prepDone: {}, tintaStop: false,               // 4.10.0: pronúncia e favoritos
        manga: false, method: '', methodM: '',
        girl: false, skin: 'gato',
        eye: false, eyeLvl: 0.25,
        perf: null, anx: 0, metaGoal: 10,
        pos: null, min: false, tab: 'read',
        musicUrl: '', musicKey: '', musicVol: 0.6,
        ytUrl: '', ytShow: true, duck: true, updSkip: '',
        // novidades 4.5.0
        last: null,                       // onde parou: { path, label, t }
        perWork: true, works: {},         // velocidade/direção lembradas por obra
        sleepMin: 0, sleepCaps: 0,        // timer de sono (minutos / capítulos)
        eyeAuto: false, eyeFrom: 20, eyeTo: 7,
        media: true,                      // controles na tela de bloqueio
        skipJunk: true,                   // pular balões sem sentido no audiolivro
        ocrLang: 'por',
        stats: { days: {} },
        full: false,
        seenVer: '',                      // última versão cujas novidades você já viu
        skipIntro: true,                  // fecha sozinho avisos/novidades que o site abre ao entrar
        // 4.16.0: preparo avançado, histórico, marcadores, fila e metas
        prepSimMode: false, prepMetrics: {}, prepReports: {}, prepSimReports: {}, prepUndo: {}, prepQueue: [], prepQueueAuto: false, prepQueueSim: false,
        prepNotify: true, prepNotifications: false, prepAutoPace: true, prepScanAlt: false,
        readHistory: {}, bookmarks: [], readLater: [], dailyGoal: 10,
    };
    // A cópia profunda evita que alterações em cfg modifiquem os objetos de DEFAULTS.
    const cfg = JSON.parse(JSON.stringify(DEFAULTS));
    const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const toBool = (value, fallback = false) => {
        if (typeof value === 'boolean') return value;
        if (typeof value === 'number') return value !== 0;
        if (typeof value === 'string') return /^(?:true|1|yes|sim|on)$/i.test(value.trim());
        return fallback;
    };
    function normalizeConfig() {
        const boolKeys = [
            'auto','voice','tintaStop','manga','girl','eye','min','perWork','eyeAuto','media',
            'skipJunk','full','skipIntro','prepSimMode','prepQueueAuto','prepQueueSim',
            'prepNotify','prepNotifications','prepAutoPace','prepScanAlt','ytShow','duck'
        ];
        boolKeys.forEach(key => { cfg[key] = toBool(cfg[key], DEFAULTS[key]); });
        cfg.perf = cfg.perf == null ? null : toBool(cfg.perf, IS_MOBILE);

        const setNumber = (key, min, max, integer = false) => {
            const n = Number(cfg[key]);
            const fallback = Number(DEFAULTS[key]);
            const value = Number.isFinite(n) ? n : (Number.isFinite(fallback) ? fallback : min);
            const bounded = Math.max(min, Math.min(max, value));
            cfg[key] = integer ? Math.round(bounded) : bounded;
        };
        setNumber('speed', 0.5, 6);
        cfg.speed = 1; // 4.20.38: velocidade de leitura fixa, sem seletor manual
        setNumber('vrate', 0.7, 2);
        setNumber('musicVol', 0, 1);
        setNumber('eyeLvl', 0.05, 0.6);
        setNumber('eyeFrom', 0, 23, true);
        setNumber('eyeTo', 0, 23, true);
        setNumber('anx', 0, 2, true);
        setNumber('metaGoal', 1, 300, true);
        setNumber('dailyGoal', 1, 300, true);
        setNumber('sleepMin', 0, 1440, true);
        setNumber('sleepCaps', 0, 1000, true);

        const stringKeys = [
            'dict','vname','method','methodM','skin','tab','musicUrl','musicKey','ytUrl','seenVer','updSkip'
        ];
        stringKeys.forEach(key => {
            if (typeof cfg[key] !== 'string') cfg[key] = typeof DEFAULTS[key] === 'string' ? DEFAULTS[key] : '';
        });
        if (!['gato','lobo','neon','white','amoled','cyber','doomsday','sakura'].includes(cfg.skin)) cfg.skin = DEFAULTS.skin;
        if (!['por','por+eng','eng','jpn'].includes(cfg.ocrLang)) cfg.ocrLang = DEFAULTS.ocrLang;

        const objectKeys = [
            'works','prepDone','prepMetrics','prepReports','prepSimReports','prepUndo','readHistory'
        ];
        objectKeys.forEach(key => { if (!isRecord(cfg[key])) cfg[key] = {}; });
        if (!isRecord(cfg.stats) || !isRecord(cfg.stats.days)) cfg.stats = { days: {} };

        const arrayKeys = ['favs','prepQueue','bookmarks','readLater'];
        arrayKeys.forEach(key => { if (!Array.isArray(cfg[key])) cfg[key] = []; });
        const normalizeSavedItems = items => items
            .filter(item => isRecord(item) && typeof item.path === 'string' && item.path.startsWith('/') && !item.path.startsWith('//'))
            .map(item => ({
                ...item,
                label: typeof item.label === 'string' ? item.label.slice(0, 140) : item.path,
                note: typeof item.note === 'string' ? item.note.slice(0, 100) : ''
            }));
        cfg.favs = normalizeSavedItems(cfg.favs).slice(0, 50);
        cfg.bookmarks = normalizeSavedItems(cfg.bookmarks).slice(0, 200);
        cfg.readLater = normalizeSavedItems(cfg.readLater).slice(0, 200);
        cfg.prepQueue = cfg.prepQueue
            .filter(item => isRecord(item) && typeof item.path === 'string' && item.path.startsWith('/ler/'))
            .map(item => ({
                ...item,
                title: typeof item.title === 'string' ? item.title.slice(0, 100) : item.path,
                status: ['pending','review','ok'].includes(item.status) ? item.status : 'pending'
            }));
        for (const [key, items] of Object.entries(cfg.readHistory)) {
            if (!Array.isArray(items)) { delete cfg.readHistory[key]; continue; }
            cfg.readHistory[key] = normalizeSavedItems(items).slice(0, 40);
        }

        if (cfg.prep != null) {
            if (!isRecord(cfg.prep) || typeof cfg.prep.path !== 'string' || !cfg.prep.path.startsWith('/ler/')) {
                cfg.prep = null;
            } else {
                const total = Number(cfg.prep.total), next = Number(cfg.prep.next);
                if (!Number.isFinite(total) || total < 1 || !Number.isFinite(next)) cfg.prep = null;
                else {
                    cfg.prep.total = Math.max(1, Math.floor(total));
                    cfg.prep.next = Math.max(1, Math.min(cfg.prep.total + 1, Math.floor(next)));
                    cfg.prep.manga = toBool(cfg.prep.manga, false);
                    ['saved','empty','failed'].forEach(key => {
                        cfg.prep[key] = Array.isArray(cfg.prep[key])
                            ? cfg.prep[key].map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= cfg.prep.total)
                            : [];
                    });
                    ['undoPages','pageTimes','pageErrors'].forEach(key => {
                        if (!isRecord(cfg.prep[key])) cfg.prep[key] = {};
                    });
                }
            }
        }

        if (cfg.last != null && (!isRecord(cfg.last) || typeof cfg.last.path !== 'string' || !cfg.last.path.startsWith('/') || cfg.last.path.startsWith('//'))) cfg.last = null;
        if (cfg.pos != null) {
            const x = Number(cfg.pos.x), y = Number(cfg.pos.y);
            cfg.pos = isRecord(cfg.pos) && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
        }
    }
    function mergeConfig(source, reset = false) {
        if (reset) Object.assign(cfg, JSON.parse(JSON.stringify(DEFAULTS)));
        if (isRecord(source)) {
            // Só aceita propriedades conhecidas. Evita dados extras e a chave especial __proto__.
            for (const key of Object.keys(DEFAULTS)) {
                if (Object.prototype.hasOwnProperty.call(source, key)) cfg[key] = source[key];
            }
        }
        normalizeConfig();
    }
    const CFG_STAMP_KEY = CFG_KEY + '_saved_at';
    const CFG_DB_NAME = 'InkLeitorPersistencia';
    const CFG_DB_STORE = 'estado';
    let _cfgDbPromise = null;
    let _cfgLocalStamp = 0;
    let _cfgStorageMode = 'localStorage';
    let _cfgStorageError = '';
    let _saveT = 0;

    try {
        const raw = localStorage.getItem(CFG_KEY) || '{}';
        const stored = JSON.parse(raw);
        _cfgLocalStamp = Math.max(Number(stored && stored.__inkSavedAt) || 0, Number(localStorage.getItem(CFG_STAMP_KEY)) || 0);
        if (stored && stored.__inkCompact) {
            _cfgStorageMode = 'localStorage compacto';
            _cfgStorageError = 'dados históricos/snapshots antigos foram reduzidos para preservar checkpoints';
        }
        mergeConfig(stored);
    } catch (e) {
        _cfgStorageMode = 'armazenamento local indisponível';
        _cfgStorageError = String(e && (e.message || e) || e).slice(0, 180);
        normalizeConfig();
    }

    function openCfgDatabase() {
        if (!window.indexedDB) return Promise.reject(new Error('IndexedDB indisponível neste navegador'));
        if (_cfgDbPromise) return _cfgDbPromise;
        _cfgDbPromise = new Promise((resolve, reject) => {
            let settled = false;
            const finish = (fn, value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                fn(value);
            };
            const timer = setTimeout(() => finish(reject, new Error('tempo esgotado ao abrir o banco de segurança')), 1200);
            let request;
            try { request = window.indexedDB.open(CFG_DB_NAME, 1); }
            catch (e) { finish(reject, e); return; }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(CFG_DB_STORE)) db.createObjectStore(CFG_DB_STORE);
            };
            request.onsuccess = () => {
                const db = request.result;
                if (settled) { try { db.close(); } catch (e) { } return; }
                db.onversionchange = () => { try { db.close(); } catch (e) { } _cfgDbPromise = null; };
                finish(resolve, db);
            };
            request.onerror = () => finish(reject, request.error || new Error('falha ao abrir IndexedDB'));
            request.onblocked = () => finish(reject, new Error('abertura do banco bloqueada por outra aba'));
        }).catch(e => { _cfgDbPromise = null; throw e; });
        return _cfgDbPromise;
    }

    async function writeCfgToIndexedDB(raw, stamp) {
        const db = await openCfgDatabase();
        return new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(CFG_DB_STORE, 'readwrite');
                tx.objectStore(CFG_DB_STORE).put({ raw, stamp }, 'config');
            } catch (e) { reject(e); return; }
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error || new Error('falha ao gravar checkpoint no IndexedDB'));
            tx.onabort = () => reject(tx.error || new Error('gravação do IndexedDB cancelada'));
        });
    }

    async function readCfgFromIndexedDB() {
        const db = await openCfgDatabase();
        return new Promise((resolve, reject) => {
            let tx, request;
            try {
                tx = db.transaction(CFG_DB_STORE, 'readonly');
                request = tx.objectStore(CFG_DB_STORE).get('config');
            } catch (e) { reject(e); return; }
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error || new Error('falha ao ler a cópia de segurança'));
        });
    }

    function compactCfgSnapshot(stamp) {
        const compact = JSON.parse(JSON.stringify(cfg));
        const tailObject = (obj, max) => {
            const keys = Object.keys(obj || {});
            return Object.fromEntries(keys.slice(-max).map(k => [k, obj[k]]));
        };
        compact.prepReports = tailObject(compact.prepReports, 8);
        compact.prepSimReports = tailObject(compact.prepSimReports, 5);
        compact.prepMetrics = tailObject(compact.prepMetrics, 35);
        compact.prepUndo = tailObject(compact.prepUndo, 8);
        compact.readHistory = tailObject(compact.readHistory, 12);
        for (const key of Object.keys(compact.readHistory)) {
            compact.readHistory[key] = Array.isArray(compact.readHistory[key]) ? compact.readHistory[key].slice(-8) : [];
        }
        compact.works = tailObject(compact.works, 50);
        compact.stats = compact.stats && compact.stats.days
            ? { ...compact.stats, days: tailObject(compact.stats.days, 60) }
            : { days: {} };
        if (compact.prep && compact.prep.undoPages && typeof compact.prep.undoPages === 'object') {
            const pages = Object.entries(compact.prep.undoPages).sort((a, b) => Number(a[0]) - Number(b[0]));
            compact.prep.undoPages = Object.fromEntries(pages.slice(-12));
            compact.prep.undoTruncated = pages.length > 12;
        }
        return JSON.stringify({ ...compact, __inkSavedAt: stamp, __inkCompact: true });
    }

    async function restoreCfgFromIndexedDB() {
        let localStamp = _cfgLocalStamp;
        try { localStamp = Math.max(localStamp, Number(localStorage.getItem(CFG_STAMP_KEY)) || 0); } catch (e) { }
        const record = await readCfgFromIndexedDB();
        if (!record || typeof record.raw !== 'string' || !(Number(record.stamp) > localStamp)) return false;
        const recovered = JSON.parse(record.raw);
        if (!isRecord(recovered)) return false;
        mergeConfig(recovered);
        _cfgLocalStamp = Number(record.stamp) || Date.now();
        _cfgStorageMode = 'IndexedDB restaurado';
        _cfgStorageError = '';
        try {
            localStorage.setItem(CFG_KEY, record.raw);
            localStorage.setItem(CFG_STAMP_KEY, String(_cfgLocalStamp));
            _cfgStorageMode = 'localStorage restaurado';
        } catch (e) { /* a cópia do IndexedDB continua disponível */ }
        window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
        return true;
    }

    async function saveCfgDurable() {
        if (_saveT) { clearTimeout(_saveT); _saveT = 0; }
        const stamp = Date.now();
        let raw;
        try { raw = JSON.stringify({ ...cfg, __inkSavedAt: stamp }); }
        catch (e) {
            _cfgStorageError = 'não foi possível serializar as configurações: ' + String(e && e.message || e).slice(0, 140);
            logErr('config-serialize', e);
            window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
            return false;
        }
        try {
            localStorage.setItem(CFG_KEY, raw);
            _cfgLocalStamp = stamp;
            try { localStorage.setItem(CFG_STAMP_KEY, String(stamp)); } catch (stampError) { /* o horário também está dentro do JSON */ }
            _cfgStorageMode = 'localStorage';
            _cfgStorageError = '';
            window.__inkStorageStatus = { mode: _cfgStorageMode, error: '', savedAt: stamp };
            return true;
        } catch (localError) {
            _cfgStorageError = String(localError && (localError.message || localError) || localError).slice(0, 180);
            try {
                await writeCfgToIndexedDB(raw, stamp);
                _cfgStorageMode = 'IndexedDB (backup ativo)';
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: stamp };
                return true;
            } catch (dbError) {
                logErr('config-indexeddb', dbError);
            }
            try {
                const compactRaw = compactCfgSnapshot(stamp);
                localStorage.setItem(CFG_KEY, compactRaw);
                _cfgLocalStamp = stamp;
                try { localStorage.setItem(CFG_STAMP_KEY, String(stamp)); } catch (e) { }
                _cfgStorageMode = 'localStorage compacto';
                _cfgStorageError = 'espaço limitado; históricos e snapshots antigos foram reduzidos para preservar o progresso';
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: stamp };
                return true;
            } catch (compactError) {
                _cfgStorageError += ' | fallback: ' + String(compactError && (compactError.message || compactError) || compactError).slice(0, 120);
                _cfgStorageMode = 'falha ao salvar';
                logErr('config-save', new Error(_cfgStorageError));
                window.__inkStorageStatus = { mode: _cfgStorageMode, error: _cfgStorageError, savedAt: _cfgLocalStamp };
                const status = $('ink-status');
                if (status) setText(status, '⚠ Não consegui salvar o progresso. Libere espaço no armazenamento do navegador.');
                return false;
            }
        }
    }

    const saveCfg = () => {
        if (_saveT) clearTimeout(_saveT);
        _saveT = setTimeout(() => {
            _saveT = 0;
            saveCfgDurable().catch(e => logErr('config-save-async', e));
        }, 150);
    };
    const isPerf = () => cfg.perf == null ? IS_MOBILE : !!cfg.perf;

    const SKINS = [
        { id: 'gato', nome: 'Gatinha', emo: '🐱' },
        { id: 'lobo', nome: 'Lobo', emo: '🐺' },
        { id: 'neon', nome: 'Dark Neon', emo: '💜' },
        { id: 'white', nome: 'Clean White', emo: '☀️' },
        { id: 'amoled', nome: 'AMOLED', emo: '⚫' },
        { id: 'cyber', nome: 'Cyberpunk', emo: '🌃' },
        { id: 'doomsday', nome: 'Avengers: Doomsday', emo: '🛡️' },
        { id: 'sakura', nome: 'Sakura', emo: '🌸' },
    ];
    const curSkin = () => SKINS.find(s => s.id === cfg.skin) || SKINS[0];

    const OCR_LANGS = [
        { id: 'por', nome: 'Português', vl: 'pt' },
        { id: 'por+eng', nome: 'Português + Inglês', vl: 'pt' },
        { id: 'eng', nome: 'Inglês', vl: 'en' },
        { id: 'jpn', nome: 'Japonês', vl: 'ja' },
    ];
    const curLang = () => OCR_LANGS.find(l => l.id === cfg.ocrLang) || OCR_LANGS[0];

    // 4.13.3: a caixa de status tem altura fixa; só reescreve quando a mensagem muda e volta ao início do texto
    const setStatus = msg => { const el = $('ink-status'); if (el && el.textContent !== msg) { el.textContent = msg; el.scrollTop = 0; } };

    /* ---- Por obra: lembra velocidade e direção de cada obra ---- */
    const RX_OBRA = /(manga|manhwa|hq|comic|obra|capitulo|titulo|series)/i;
    function workKey() {
        try { const s = sessionStorage.getItem('ink_work'); if (s) return s; } catch (e) { }
        const seg = location.pathname.split('/').filter(Boolean);
        return seg.length >= 3 ? '/' + seg.slice(0, -1).join('/') : '';
    }
    function workSave() {
        if (!cfg.perWork) return;
        const k = workKey(); if (!k) return;
        cfg.works[k] = { speed: cfg.speed, manga: !!cfg.manga, t: Date.now() };
        const ks = Object.keys(cfg.works);
        if (ks.length > 200) ks.sort((a, b) => (cfg.works[a].t || 0) - (cfg.works[b].t || 0)).slice(0, ks.length - 200).forEach(x => delete cfg.works[x]);
        saveCfg();
    }

    /* ================================================================== *
     *  3. ANDROID POPUP FIX
     * ================================================================== */
    const PopupFix = (() => {
        const KEY = 'serei sempre legal';
        const LOCKS = new Set(['modal-open', 'no-scroll', 'locked', 'overflow-hidden', 'is-locked', 'scroll-lock', 'blur']);
        const MINE = '#ink-panel,#ink-news,#ink-eye-el,#ink-order,#ink-dbg,#ink-auto-row';
        let popupAt = 0, timer = 0, lastRun = 0;

        const isMine = el => !!(el && el.closest && el.closest(MINE));

        const findPopup = () => {
            try { if (!(document.body.textContent || '').toLowerCase().includes(KEY)) return null; } catch (e) { }
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
                acceptNode: n => {
                    const p = n.parentElement;
                    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                }
            });
            let n;
            while ((n = w.nextNode())) {
                if (n.nodeValue && n.nodeValue.toLowerCase().includes(KEY) && !isMine(n.parentElement) && !n.parentElement.closest('[data-ink-hid]')) return n.parentElement;
            }
            return null;
        };

        const containerOf = hit => {
            const ui = $('ink-panel');
            let best = null, el = hit;
            for (let i = 0; el && el !== document.body && i < 12; i++, el = el.parentElement) {
                if (ui && el.contains(ui)) break;
                if (el.querySelector && el.querySelector('canvas,video,.comic-page,.bz-order')) break;
                if (el.querySelectorAll && el.querySelectorAll('img').length > 3) break;
                let pos = '';
                try { pos = getComputedStyle(el).position; } catch (e) { }
                if (el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true' || pos === 'fixed') best = el;
            }
            if (best) return best;
            for (el = hit; el && el !== document.body; el = el.parentElement) {
                if (el.tagName === 'DIV' || el.tagName === 'SECTION') return el;
            }
            return null;
        };

        const isDark = c => {
            const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(c || '');
            if (!m) return false;
            const a = m[4] == null ? 1 : parseFloat(m[4]);
            return a >= 0.3 && (+m[1] + +m[2] + +m[3]) < 120;
        };

        const killBackdrops = () => {
            $$('body > *, body > * > *').forEach(el => {
                if (isMine(el) || el.childElementCount > 0 || (el.textContent || '').trim()) return;
                let cs; try { cs = getComputedStyle(el); } catch (e) { return; }
                if (cs.position !== 'fixed' || !isDark(cs.backgroundColor)) return;
                const r = el.getBoundingClientRect();
                if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) el.style.setProperty('display', 'none', 'important');
            });
        };

        const unlock = () => {
            [document.documentElement, document.body].forEach(el => {
                const s = el.style;
                if (/hidden|clip/.test(s.overflow + ' ' + s.overflowY)) { s.removeProperty('overflow'); s.removeProperty('overflow-y'); }
                if (s.pointerEvents === 'none') s.removeProperty('pointer-events');
                if (s.touchAction === 'none') s.removeProperty('touch-action');
                if (s.filter && /blur/.test(s.filter)) s.removeProperty('filter');
                if (typeof el.className === 'string' && el.className) {
                    const keep = el.className.split(/\s+/).filter(t => t && !LOCKS.has(t.toLowerCase()));
                    const nc = keep.join(' ');
                    if (nc !== el.className.trim()) el.className = nc;
                }
            });
            if (document.body.style.position === 'fixed') {
                const top = parseInt(document.body.style.top || '0', 10) || 0;
                ['position', 'top', 'width', 'left', 'right'].forEach(p => document.body.style.removeProperty(p));
                try { scrollTo(0, -top); } catch (e) { }
            }
        };

        const tick = () => {
            const hit = findPopup();
            if (hit) {
                const box = containerOf(hit);
                if (box && !box.dataset.inkHid) { box.dataset.inkHid = '1'; box.style.setProperty('display', 'none', 'important'); popupAt = Date.now(); }
            }
            if (Date.now() - popupAt < 6000) { killBackdrops(); unlock(); }
        };

        const schedule = () => {
            if (timer) return;
            timer = setTimeout(() => { timer = 0; lastRun = Date.now(); try { tick(); } catch (e) { } },
                Math.max(50, 600 - (Date.now() - lastRun)));
        };

        const hasKey = n => {
            try {
                const t = n.nodeType === 1 ? n.textContent : (n.nodeType === 3 ? n.nodeValue : '');
                return !!t && t.length < 5000 && t.toLowerCase().includes(KEY);
            } catch (e) { return false; }
        };

        const start = () => {
            try { tick(); } catch (e) { logErr('popup', e); }
            new MutationObserver(muts => {
                if (Date.now() - popupAt < 6000) { schedule(); return; }
                for (const m of muts) for (const n of m.addedNodes) if (hasKey(n)) { schedule(); return; }
            }).observe(document.documentElement, { childList: true, subtree: true });
            setInterval(() => { if (!document.hidden) schedule(); }, 3000);
        };
        if (SAFE) { /* modo seguro: não mexe no site */ }
        else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
        else start();
        // usado pelo "Pular telas iniciais": destrava a rolagem e tira cortinas que sobraram
        return { boost: () => { popupAt = Date.now(); try { killBackdrops(); unlock(); } catch (e) { } } };
    })();

    /* ================================================================== *
     *  3b. PULAR TELAS INICIAIS
     *  Fecha os avisos / novidades / boas-vindas que o site abre sozinho
     *  (ex.: "NOVIDADE — As Tirinhas chegaram na comunidade!").
     *  - Botão ⏭ do painel: pula agora, mesmo que venha mais de uma tela seguida.
     *  - Automático (cfg.skipIntro): só nos primeiros 25 s depois de abrir ou trocar
     *    de página, e só em telas que apareceram SOZINHAS (nunca logo após um toque seu).
     *  Só clica em botões de fechar / pular / "agora não"; nunca em "Ver agora",
     *  "Aceitar" e afins. O leitor (imagens, canvas, ordenador de balões) é ignorado.
     * ================================================================== */
    const SkipIntro = (() => {
        const MINE = '#ink-panel,#ink-news,#ink-eye-el,#ink-order,#ink-dbg,#ink-auto-row';
        const RX_TXT = /^(fechar|close|dismiss|pular|skip|pular\s+tudo|pular\s+tutorial|agora\s+n[aã]o|n[aã]o\s+agora|depois|mais\s+tarde|talvez\s+depois|n[aã]o,?\s+obrigad[oa]|cancelar|entendi|x|×|✕|✖|╳)$/i;
        const RX_ATTR = /(fechar|close|dismiss|pular|skip)/i;
        const RX_NOT = /(compartilh|share|curti|like|play|voltar|back|menu|search|busca)/i;
        const WINDOW_MS = 25000;
        let tapAt = 0, bornAt = Date.now(), path = location.pathname, busy = false;
        const tries = new WeakMap();

        const mine = el => !!(el && el.closest && el.closest(MINE));
        const vis = el => {
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return false;
            let cs; try { cs = getComputedStyle(el); } catch (e) { return false; }
            return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
        };
        // conteúdo do app (leitor, lista grande, ordenador) não é "tela inicial"
        const isApp = el => !!el.querySelector('canvas,video,.comic-page,.bz-order') || el.querySelectorAll('img').length > 3 || el.querySelectorAll('button,a').length > 12;

        function overlays() {
            const out = [], seen = new Set();
            const add = el => { if (!seen.has(el)) { seen.add(el); out.push(el); } };
            $$('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]').forEach(add);
            $$('body > *, body > * > *, body > * > * > *').forEach(el => {
                if (seen.has(el)) return;
                let cs; try { cs = getComputedStyle(el); } catch (e) { return; }
                if (cs.position !== 'fixed') return;
                const r = el.getBoundingClientRect();
                if (r.width >= innerWidth * 0.5 && r.height >= innerHeight * 0.2) add(el);
            });
            const panel = $('ink-panel');
            return out.filter(el => !mine(el) && !(panel && el.contains(panel)) && vis(el) && !isApp(el));
        }

        function findClose(box) {
            const cands = $$('button,[role="button"],a,[tabindex]', box).filter(b => !mine(b) && vis(b));
            // 1) botão com texto/rótulo de fechar ou pular
            for (const b of cands) {
                const t = txt(b), at = ((b.getAttribute('aria-label') || '') + ' ' + (b.title || '')).trim();
                if (t && RX_TXT.test(t)) return b;
                if (at && RX_ATTR.test(at) && t.length < 25) return b;
            }
            // 2) só um ícone pequeno (o "X" redondo do canto) — escolhe o mais alto e mais à direita
            if (cands.length > 4) return null;
            const icons = cands.filter(b => {
                if (txt(b).length > 1 || !b.querySelector('svg,img,i')) return false;
                const r = b.getBoundingClientRect();
                if (r.width > 64 || r.height > 64) return false;
                return !RX_NOT.test((b.getAttribute('aria-label') || '') + ' ' + (b.title || ''));
            });
            icons.sort((a, b) => {
                const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
                return (ra.top - rb.top) || (rb.right - ra.right);
            });
            return icons[0] || null;
        }

        // última opção do botão manual: esconde (sem apagar do DOM, p/ não quebrar o site)
        function canHide(box) {
            if (location.pathname.startsWith('/ler/')) return false;   // no leitor nunca esconde nada
            const dlg = box.matches('dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
            if (dlg) return true;
            return (box.textContent || '').trim().length >= 20 && box.querySelectorAll('button,a').length <= 4 && box.querySelectorAll('img').length <= 1;
        }

        async function dismiss(box, manual) {
            const n = (tries.get(box) || 0) + 1; tries.set(box, n);
            if (!manual && n > 3) return false;
            const b = findClose(box);
            if (b) {
                try { b.click(); } catch (e) { }
                for (let i = 0; i < 6; i++) { await sleep(120); if (!box.isConnected || !vis(box)) return true; }
            }
            if (manual && canHide(box)) { box.style.setProperty('display', 'none', 'important'); return true; }
            return false;
        }

        async function run(manual) {
            if (busy) return 0;
            busy = true;
            let n = 0;
            try {
                for (let pass = 0; pass < 5; pass++) {
                    let did = false;
                    for (const box of overlays()) { if (await dismiss(box, manual)) { n++; did = true; break; } }
                    if (!did) break;
                    await sleep(350);   // dá tempo da próxima tela (se houver) aparecer
                }
                if (n) PopupFix.boost();
            } finally { busy = false; }
            return n;
        }

        const msg = n => n === 1 ? '⏭ 1 tela pulada' : `⏭ ${n} telas puladas`;

        function auto() {
            if (!cfg.skipIntro || busy || document.hidden) return;
            if (location.pathname !== path) { path = location.pathname; bornAt = Date.now(); }   // site é SPA
            if (Date.now() - bornAt > WINDOW_MS) return;
            if (Date.now() - tapAt < 1500) return;                                              // acabou de tocar: não mexe
            run(false).then(n => { if (n) setStatus(msg(n)); }).catch(() => { });
        }

        async function now() {
            setStatus('⏭ Procurando telas…');
            const n = await run(true);
            setStatus(n ? msg(n) : 'Nenhuma tela para pular');
            return n;
        }

        function start() {
            if (SAFE) return;
            const tap = () => { tapAt = Date.now(); };
            document.addEventListener('pointerdown', tap, true);
            document.addEventListener('keydown', tap, true);
            setTimeout(auto, 400);
            setInterval(auto, 900);
        }
        return { now, start };
    })();

    /* ================================================================== *
     *  4. DETECÇÃO DE ESTADO (balão/página)
     * ================================================================== */
    const RX_CTR = /^\s*(\d+)\s*\/\s*(\d+)\s*[·•|-]\s*(\d+)\s*\/\s*(\d+)\s*$/;
    const RX_PG = /^\s*(\d+)\s*\/\s*(\d+)\s*$/;
    const RX_PCT = /^\s*(\d{1,3})\s*%\s*$/;
    const _cache = { ctr: null, pg: null, pct: null, t: 0 };
    const _bad = new WeakSet();
    let _frozen = 0;

    const visible = n => {
        if (!n || !n.isConnected || n.hidden) return false;
        const r = n.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0 && r.height < 120 && r.width < 320)) return false;
        for (let p = n; p && p.nodeType === 1; p = p.parentElement) {
            let cs; try { cs = getComputedStyle(p); } catch (e) { return false; }
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
        }
        return true;
    };
    const sane = {
        ctr: m => +m[1] >= 1 && +m[1] <= +m[2] && +m[3] >= 1 && +m[3] <= +m[4],
        pg: m => +m[2] > 1 && +m[1] >= 1 && +m[1] <= +m[2],
        pct: m => +m[1] >= 0 && +m[1] <= 100
    };

    const scanState = () => {
        const mine = $('ink-panel');
        let c = null, g = null, p = null;
        for (const n of $$('div,span,p,button')) {
            if (n.childElementCount > 3 || _bad.has(n)) continue;
            const t = n.textContent;
            if (!t || t.length > 30) continue;
            if (!(RX_CTR.test(t) || RX_PG.test(t) || RX_PCT.test(t))) continue;
            if ((mine && mine.contains(n)) || n.closest('#ink-news,#ink-auto-row,#ink-order,[data-ink-freeze],.bz-order') || !visible(n)) continue;
            let m;
            if ((m = RX_CTR.exec(t)) && sane.ctr(m)) { if (!c || c.contains(n)) c = n; }
            else if ((m = RX_PG.exec(t)) && sane.pg(m)) { if (!g || g.contains(n)) g = n; }
            else if ((m = RX_PCT.exec(t)) && sane.pct(m)) { if (!p || p.contains(n)) p = n; }
        }
        if (c && g && c.contains(g)) g = null;
        _cache.ctr = c; _cache.pg = g; _cache.pct = p;
    };

    const stale = (el, rx) => !el || !el.isConnected || !rx.test(el.textContent || '') || !visible(el);

    const camSig = () => {
        let list;
        try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { return ''; }
        const out = [];
        const maxN = isPerf() ? 2 : 5;
        for (const e of list) {
            if (e === document.documentElement || e === document.body || e.closest('#ink-panel,#ink-eye-el')) continue;
            const r = e.getBoundingClientRect();
            if (isPerf()) out.push(`${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0}`);
            else {
                const cs = getComputedStyle(e);
                out.push(`${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0},${cs.transform},${cs.backgroundPosition},${cs.objectPosition}`);
            }
            if (out.length >= maxN) break;
        }
        return out.join(';') + `|${scrollX | 0},${scrollY | 0}`;
    };

    const _camCache = { value: '', at: 0 };
    const readCamSig = () => {
        const now = performance.now();
        if (now - _camCache.at >= 90) {
            _camCache.value = camSig();
            _camCache.at = now;
        }
        return _camCache.value;
    };

    const readState = () => {
        const now = performance.now();
        const reScanMs = isPerf() ? 2800 : 1500;
        const bad = (_cache.ctr && stale(_cache.ctr, RX_CTR)) || (_cache.pg && stale(_cache.pg, RX_PG)) || (_cache.pct && stale(_cache.pct, RX_PCT));
        const none = !_cache.ctr && !_cache.pg && !_cache.pct;
        if ((bad && now - _cache.t > reScanMs) || (none && now - _cache.t > reScanMs * 3) || now - _cache.t > 8000) {
            scanState(); _cache.t = now;
        }
        const o = {};
        let m;
        if (_cache.ctr && (m = RX_CTR.exec(_cache.ctr.textContent)) && sane.ctr(m)) { o.b = +m[1]; o.bt = +m[2]; o.p = +m[3]; o.pt = +m[4]; }
        if (_cache.pg && (m = RX_PG.exec(_cache.pg.textContent)) && sane.pg(m)) { o.pg = +m[1]; o.pgt = +m[2]; }
        if (_cache.pct && (m = RX_PCT.exec(_cache.pct.textContent)) && sane.pct(m)) { o.pct = +m[1]; }
        o.cam = readCamSig();
        o.sig = [o.b, o.bt, o.p, o.pt, o.pg, o.pgt, o.pct, o.cam].join('|');
        return o;
    };
    const atEnd = st => st.p != null && st.p === st.pt && st.b === st.bt;
    const nearEnd = st => atEnd(st) || (st.pg != null && st.pg === st.pgt) || (st.pct != null && st.pct >= 98);
    const stateLabel = st => st.b != null ? `balão ${st.b}/${st.bt} · pág ${st.p}/${st.pt}` : (st.pg != null ? `pág ${st.pg}/${st.pgt}` : (st.pct != null ? `${st.pct}%` : 'lendo'));

    /* ================================================================== *
     *  5. NAVEGAÇÃO
     * ================================================================== */
    const sendKey = (k, code, kc) => {
        const t = document.activeElement || document.body;
        const o = { key: k, code, keyCode: kc, which: kc, bubbles: true, cancelable: true };
        t.dispatchEvent(new KeyboardEvent('keydown', o));
        t.dispatchEvent(new KeyboardEvent('keyup', o));
        return true;
    };

    const stageRect = () => {
        let e = siteAt(innerWidth / 2, innerHeight * 0.45);
        while (e && e !== document.body) {
            const r = e.getBoundingClientRect();
            if (r.width > 300 && r.width < innerWidth * 0.9 && r.height > 300) return r;
            e = e.parentElement;
        }
        return { left: innerWidth * .05, width: innerWidth * .9, top: innerHeight * .2, height: innerHeight * .5 };
    };

    const clickAt = (x, y) => {
        const t = siteAt(x, y) || document.body;
        const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(tp => {
            t.dispatchEvent(tp.startsWith('pointer') ? new PointerEvent(tp, { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(tp, o));
        });
        return true;
    };

    const swipe = dir => {
        const r = stageRect(), y = r.top + r.height * 0.5;
        const x0 = r.left + r.width * (dir < 0 ? 0.75 : 0.25);
        const t = siteAt(x0, y) || document.body;
        const send = (type, x) => {
            try {
                const tc = new Touch({ identifier: 9, target: t, clientX: x, clientY: y, screenX: x, screenY: y, pageX: x, pageY: y });
                const end = type === 'touchend';
                t.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, touches: end ? [] : [tc], targetTouches: end ? [] : [tc], changedTouches: [tc] }));
                return true;
            } catch (e) { return false; }
        };
        if (!send('touchstart', x0)) return false;
        const W = r.width * 0.5;
        for (let i = 1; i <= 5; i++) send('touchmove', x0 + dir * W * i / 5);
        send('touchend', x0 + dir * W);
        return true;
    };

    const METHODS = {
        ArrowRight: () => sendKey('ArrowRight', 'ArrowRight', 39),
        clickDir: () => { const r = stageRect(); return clickAt(r.left + r.width * 0.82, r.top + r.height * 0.5); },
        swipeL: () => swipe(-1),
        ArrowLeft: () => sendKey('ArrowLeft', 'ArrowLeft', 37),
        clickEsq: () => { const r = stageRect(); return clickAt(r.left + r.width * 0.18, r.top + r.height * 0.5); },
        swipeR: () => swipe(1),
        Space: () => sendKey(' ', 'Space', 32),
        Enter: () => sendKey('Enter', 'Enter', 13),
        ArrowDown: () => sendKey('ArrowDown', 'ArrowDown', 40),
        PageDown: () => sendKey('PageDown', 'PageDown', 34),
        wheel: () => {
            const r = stageRect(); const t = siteAt(r.left + r.width / 2, r.top + r.height / 2) || document.body;
            t.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
            return true;
        },
        botao: () => {
            const b = $$('button,[role=button]').find(x =>
                /pr[oó]xim|avan[cç]|next|seguinte/i.test((x.getAttribute('aria-label') || '') + ' ' + (x.title || '')) && !x.closest('#ink-panel'));
            if (b) { b.click(); return true; }
            return false;
        }
    };
    const WEST = ['ArrowRight', 'clickDir', 'swipeL'];
    const MANGA = ['ArrowLeft', 'clickEsq', 'swipeR'];

    /* ================================================================== *
     *  6. BUBBLE SORTER (Auto-Arrumar Mangá/HQ)
     *   - cada bolha é um <div class="bz-order__tile"> dentro de .bz-order__track
     *   - o arraste usa EVENTOS DE PONTEIRO (não o drag-and-drop nativo)
     *   - plano A: a miniatura (.bz-order__thumb) é um recorte da página via
     *     background-image/-size/-position → dá pra calcular onde a bolha está
     *   - plano B (4.9.1): quando a miniatura NÃO é um recorte (size="auto"),
     *     lê a posição pelas caixas numeradas desenhadas sobre a página
     *   - 4.13.2: arraste rápido (poucos passos, sem esperas fixas, tenta mover
     *     direto para o lugar certo); se falhar, volta sozinho ao modo lento
     *   - 4.13.4: esperas do arraste ainda menores (menos passos, sem pausas longas)
     * ================================================================== */
    /* ================================================================== *
     *  6.0. SMART ORGANIZER — coordenador único das operações de ordenação
     *  Mantém exclusão mútua entre Auto Mangá/HQ e Preparar capítulo.
     *  As etapas continuam modulares; o coordenador administra o ciclo de vida.
     * ================================================================== */
    const SmartOrganizer = (() => {
        let owner = '', depth = 0, startedAt = 0;
        async function run(kind, task) {
            if (typeof task !== 'function') return false;
            // Reentrada do mesmo fluxo é permitida (ex.: segundo toque para parar preparo).
            if (owner && owner !== kind) {
                try { setStatus(`⚠ ${owner === 'chapter' ? 'Preparar capítulo' : 'Auto Mangá/HQ'} já está em execução`); } catch (e) { }
                return false;
            }
            if (!owner) { owner = kind; depth = 0; startedAt = Date.now(); }
            depth++;
            try { return await task(); }
            finally {
                depth = Math.max(0, depth - 1);
                if (!depth) { owner = ''; startedAt = 0; }
            }
        }
        return {
            run,
            get busy() { return !!owner; },
            get owner() { return owner; },
            get elapsed() { return owner ? Date.now() - startedAt : 0; }
        };
    })();

    const BubbleSorter = (() => {
        let isOpen = false;
        const TILE = '.bz-order__tile';

        let fallbackScanAt = 0;
        function findModal() {
            const m = document.querySelector('.bz-order');
            if (m) return m;
            // A busca alternativa percorre os botões do site; limita a frequência sem atrasar
            // a detecção normal do modal .bz-order.
            const now = performance.now();
            if (now - fallbackScanAt < 350) return null;
            fallbackScanAt = now;
            for (const b of $$('button')) {
                if (!/^reescanear$/i.test(txt(b)) || b.closest('#ink-panel')) continue;
                let el = b.parentElement;
                for (let i = 0; i < 8 && el && el !== document.body; i++, el = el.parentElement) {
                    if (/arrumar as bolhas/i.test(el.textContent || '') && $$('button', el).some(x => /^salvar$/i.test(txt(x)))) return el;
                }
            }
            return null;
        }

        function getTiles() {
            const modal = findModal();
            let t = $$(TILE, modal || document);
            if (!t.length) {
                const tr = (modal || document).querySelector('.bz-order__track');
                if (tr) t = [...tr.children];
            }
            // o quadrado "+" (adicionar) não tem miniatura e não pode contar como bolha
            const comThumb = t.filter(k => k.querySelector('.bz-order__thumb'));
            if (comThumb.length) return comThumb;
            return t.filter(k => /bolha/i.test(k.getAttribute('aria-label') || ''));
        }

        // plano A: posição da bolha na página (frações 0..1), lida do recorte da miniatura
        let lastWhy = '';
        function boxOf(tile) {
            const th = tile.querySelector('.bz-order__thumb') || tile.firstElementChild;
            if (!th) { lastWhy = 'sem .bz-order__thumb'; return null; }
            let cs; try { cs = getComputedStyle(th); } catch (e) { lastWhy = 'sem estilo'; return null; }
            const bsRaw = th.style.backgroundSize || cs.backgroundSize || '';
            const bpRaw = th.style.backgroundPosition || cs.backgroundPosition || '';
            const w = parseFloat(th.style.width) || parseFloat(cs.width);
            const h = parseFloat(th.style.height) || parseFloat(cs.height);
            const bs = bsRaw.match(/-?[\d.]+(?:px|%)?/g), bp = bpRaw.match(/-?[\d.]+(?:px|%)?/g);
            lastWhy = `size="${bsRaw}" pos="${bpRaw}" w=${w} h=${h}`;
            if (!bs || bs.length < 2 || !bp || bp.length < 2 || !(w > 0 && h > 0)) return null;
            const bw = /%$/.test(bs[0]) ? w * parseFloat(bs[0]) / 100 : parseFloat(bs[0]);
            const bh = /%$/.test(bs[1]) ? h * parseFloat(bs[1]) / 100 : parseFloat(bs[1]);
            if (!(bw > 0 && bh > 0)) return null;
            const px = /%$/.test(bp[0]) ? (w - bw) * parseFloat(bp[0]) / 100 : parseFloat(bp[0]);
            const py = /%$/.test(bp[1]) ? (h - bh) * parseFloat(bp[1]) / 100 : parseFloat(bp[1]);
            if (!isFinite(px) || !isFinite(py)) return null;
            return { l: -px / bw, t: -py / bh, r: (-px + w) / bw, b: (-py + h) / bh };
        }

        // plano B: as caixas numeradas (1, 2, 3…) desenhadas sobre a página, acima da fileira de bolhas.
        // Devolve { numero: {l,t,r,b} } em pixels da tela, ou null se não achar todas.
        function overlayBoxes(count) {
            const modal = findModal();
            const track = (modal || document).querySelector('.bz-order__track') || (getTiles()[0] || {}).parentElement || null;
            const limit = track ? track.getBoundingClientRect().top : innerHeight;
            const badges = new Map();
            for (const el of $$('*', document.body)) {
                if (el.childElementCount !== 0) continue;
                const t = (el.textContent || '').trim();
                if (!/^\d{1,2}$/.test(t)) continue;
                const n = +t;
                if (n < 1 || n > count || badges.has(n)) continue;
                if (el.closest('#ink-panel,#ink-auto-row,#ink-news')) continue;
                if (el.closest(TILE) || (track && track.contains(el))) continue;
                let r; try { r = el.getBoundingClientRect(); } catch (e) { continue; }
                if (r.width < 4 || r.height < 4 || r.width > 80 || r.height > 80) continue;
                if (r.top < 0 || r.bottom > limit + 4) continue;
                badges.set(n, { el, r });
            }
            if (badges.size < count) { lastWhy = `achei ${badges.size} de ${count} números sobre a página`; return null; }
            const out = {};
            badges.forEach(({ el, r }, n) => {
                let best = r, p = el.parentElement;
                for (let i = 0; i < 3 && p && p !== document.body; i++, p = p.parentElement) {
                    let pr; try { pr = p.getBoundingClientRect(); } catch (e) { break; }
                    if (pr.width > innerWidth * 0.6 || pr.height > innerHeight * 0.35) break;
                    if (pr.width < r.width * 0.9 || pr.height < r.height * 0.9) break;
                    let outro = false;
                    badges.forEach(o => { if (o.el !== el && p.contains(o.el)) outro = true; });
                    if (outro) break;
                    best = pr;
                }
                out[n] = { l: best.left, t: best.top, r: best.right, b: best.bottom };
            });
            return out;
        }

        // 4.13.17: no mangá, forma faixas pela posição SUPERIOR dos balões.
        // Isso evita que um balão/quadro alto expanda a faixa e misture linhas
        // diferentes. Dentro de cada faixa, a leitura segue da direita para a esquerda.
        // A lógica antiga do modo HQ é mantida para não alterar seu comportamento.
        function orderBoxes(pts, mode) {
            if (mode === 'manga') {
                const left = Math.min(...pts.map(p => p.bx.l));
                const right = Math.max(...pts.map(p => p.bx.r));
                const top = Math.min(...pts.map(p => p.bx.t));
                const bottom = Math.max(...pts.map(p => p.bx.b));
                const pageW = Math.max(right - left, 0.0001);
                const pageH = Math.max(bottom - top, 0.0001);
                const median = values => {
                    const a = values.slice().sort((x, y) => x - y);
                    return a[Math.floor(a.length / 2)] || 0;
                };
                const byTop = pts.slice().sort((a, b) =>
                    (a.bx.t - b.bx.t) || (b.bx.r - a.bx.r)
                );
                const rows = [];

                for (const item of byTop) {
                    const h = Math.max(item.bx.b - item.bx.t, pageH * 0.01);
                    let chosen = null;
                    let bestScore = Infinity;

                    for (const row of rows) {
                        const rowTop = median(row.items.map(p => p.bx.t));
                        const rowH = median(row.items.map(p => Math.max(p.bx.b - p.bx.t, pageH * 0.01)));
                        const tolerance = Math.max(pageH * 0.025, Math.min(h, rowH) * 0.42);
                        const delta = Math.abs(item.bx.t - rowTop);
                        if (delta <= tolerance) {
                            const score = delta / tolerance;
                            if (score < bestScore) {
                                bestScore = score;
                                chosen = row;
                            }
                        }
                    }

                    if (chosen) chosen.items.push(item);
                    else rows.push({ items: [item] });
                }

                rows.sort((a, b) =>
                    median(a.items.map(p => p.bx.t)) - median(b.items.map(p => p.bx.t))
                );

                const ordered = [];
                for (const row of rows) {
                    row.items.sort((a, b) => {
                        const ax = (a.bx.l + a.bx.r) / 2;
                        const bx = (b.bx.l + b.bx.r) / 2;
                        const dx = ax - bx;
                        // Balões praticamente na mesma coluna: mantém o de cima primeiro.
                        if (Math.abs(dx) <= pageW * 0.025) {
                            return (a.bx.t - b.bx.t) || (b.bx.r - a.bx.r);
                        }
                        return -dx; // mangá: direita → esquerda
                    });
                    ordered.push(...row.items.map(p => p.el));
                }
                return ordered;
            }

            // Modo HQ: comportamento original (esquerda → direita por faixa).
            const byTop = pts.slice().sort((a, b) => a.bx.t - b.bx.t);
            const rows = [];
            for (const it of byTop) {
                const row = rows[rows.length - 1];
                if (row) {
                    const ov = Math.min(row.b, it.bx.b) - Math.max(row.t, it.bx.t);
                    const minH = Math.min(row.b - row.t, it.bx.b - it.bx.t);
                    if (ov > minH * 0.4) {
                        row.items.push(it);
                        row.t = Math.min(row.t, it.bx.t); row.b = Math.max(row.b, it.bx.b);
                        continue;
                    }
                }
                rows.push({ t: it.bx.t, b: it.bx.b, items: [it] });
            }
            const cx = p => (p.bx.l + p.bx.r) / 2;
            const dir = (a, b) => cx(a) - cx(b);
            const empilhadas = (a, b) => Math.min(a.bx.r, b.bx.r) - Math.max(a.bx.l, b.bx.l) > Math.min(a.bx.r - a.bx.l, b.bx.r - b.bx.l) * 0.5;
            return rows.flatMap(r => {
                const cols = [];
                for (const it of r.items.sort(dir)) {
                    const col = cols.find(c => c.some(o => empilhadas(o, it)));
                    if (col) col.push(it); else cols.push([it]);
                }
                return cols.flatMap(c => c.sort((a, b) => a.bx.t - b.bx.t));
            }).map(p => p.el);
        }

        const curOrder = () => getTiles().slice().sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

        const pev = (type, x, y) => new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, view: window,
            clientX: x, clientY: y, screenX: x, screenY: y,
            pointerId: 1, pointerType: 'mouse', isPrimary: true,
            button: type === 'pointermove' ? -1 : 0,
            buttons: type === 'pointerup' ? 0 : 1
        });

        /* Três ritmos de arraste calibrados para equilibrar velocidade e confirmação do Ink.
           hold = pausa após pressionar; steps/gap = percurso gradual do ponteiro;
           pre = tempo para reconhecer a soltura; wait/settle = confirmação da nova posição.
           O modo adaptativo começa em Lento, sobe de nível quando um gesto falha e
           retorna gradualmente a um nível mais rápido após uma sequência de acertos. */
        const PACE = [
            // Moderado: páginas responsivas, com gesto curto e confirmação suficiente.
            { name: 'moderado', hold: 280, steps: 12, gap: 32, pre: 300, wait: 3500, settle: 450 },
            // Lento: equilíbrio padrão para a maioria das páginas.
            { name: 'lento', hold: 380, steps: 16, gap: 40, pre: 400, wait: 4500, settle: 650 },
            // Extra lento: recuperação para páginas em que o Ink demora a registrar o arraste.
            { name: 'extra lento', hold: 500, steps: 20, gap: 50, pre: 520, wait: 5500, settle: 850 }
        ];
        // Começa no ritmo lento; os mesmos ajustes valem para Auto Mangá/HQ, preparo e desfazer.
        let paceLevel = 1, paceSuccesses = 0;

        async function dragBy(el, dx, P) {
            const r = el.getBoundingClientRect();
            const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
            if (!(r.width > 0 && r.height > 0)) throw new Error('a miniatura saiu da tela antes do arraste');
            const targetAt = (x, y, fallback) => {
                // Em um gesto real o alvo do ponteiro muda conforme ele cruza as miniaturas.
                // Reproduz essa mudança; enviar todos os pointermove à miniatura inicial
                // deixa alguns ordenadores sem reconhecer a área de soltura.
                const hit = document.elementFromPoint(x, y);
                return hit && hit !== document.documentElement && hit !== document.body ? hit : fallback;
            };
            const startTarget = targetAt(x0, y0, el);
            startTarget.dispatchEvent(pev('pointerdown', x0, y0));
            await sleep(P.hold);
            for (let i = 1; i <= P.steps; i++) {
                const progress = i / P.steps;
                const x = x0 + dx * progress;
                targetAt(x, y0, el).dispatchEvent(pev('pointermove', x, y0));
                await sleep(P.gap);
            }
            const endX = x0 + dx;
            await sleep(P.pre);
            targetAt(endX, y0, el).dispatchEvent(pev('pointerup', endX, y0));
        }

        // Espera uma posição nova permanecer estável; não inicia outro arraste durante a animação anterior.
        async function waitMoved(el, from, P) {
            const t0 = performance.now();
            let candidate = from, candidateAt = 0;
            while (performance.now() - t0 < P.wait) {
                await sleep(24);
                const current = curOrder().indexOf(el);
                if (current < 0) return -1;
                if (current === from) {
                    candidate = from;
                    candidateAt = 0;
                    continue;
                }
                if (current !== candidate) {
                    candidate = current;
                    candidateAt = performance.now();
                    continue;
                }
                if (candidateAt && performance.now() - candidateAt >= P.settle) return current;
            }
            // Última leitura só é aceita se repetir a mesma posição após pequena pausa.
            const first = curOrder().indexOf(el);
            await sleep(Math.min(180, P.settle));
            const second = curOrder().indexOf(el);
            return first >= 0 && first === second ? second : from;
        }

        // O sorter só move uma posição por gesto. Saltos longos podem ser ignorados pelo drag do site.
        async function moveTo(el, target) {
            const initialFrom = curOrder().indexOf(el);
            if (initialFrom < 0) return -1;
            if (initialFrom === target) return initialFrom;
            for (let tryN = 0; tryN < 3; tryN++) {
                const ord = curOrder();
                const from = ord.indexOf(el);
                if (from < 0) return -1;
                if (from === target) return from;
                const lvl = Math.min(2, tryN + paceLevel), P = PACE[lvl];

                el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
                // Pausa antes do gesto para o layout/miniatura assentarem.
                await sleep(180 + tryN * 160);
                const refreshed = curOrder();
                const actualFrom = refreshed.indexOf(el);
                if (actualFrom < 0) return -1;
                if (actualFrom === target) return actualFrom;
                const actualDir = target < actualFrom ? -1 : 1;
                const to = actualFrom + actualDir;
                if (!refreshed[to]) return -1;
                const me = el.getBoundingClientRect();
                const tg = refreshed[to].getBoundingClientRect();
                const dx = (tg.left + tg.width / 2) - (me.left + me.width / 2) + actualDir * 8;
                const gestureStarted = performance.now();
                await dragBy(el, dx, P);
                const now = await waitMoved(el, actualFrom, P);
                const responseMs = performance.now() - gestureStarted;
                if (now === to) {
                    // Se o Ink confirma, mas demora perto do limite, mantém um ritmo
                    // mais cauteloso; a aceleração só ocorre com respostas consistentemente rápidas.
                    if (responseMs > P.wait * 0.65 && paceLevel < 2) {
                        paceLevel = Math.min(2, Math.max(paceLevel, lvl) + 1);
                        paceSuccesses = 0;
                        console.info(`[Ink] resposta lenta (${Math.round(responseMs)} ms); ritmo: ${PACE[paceLevel].name}`);
                    } else if (lvl > paceLevel) {
                        // A tentativa precisou de um ritmo mais lento: mantém esse nível por ora.
                        paceLevel = lvl;
                        paceSuccesses = 0;
                    } else {
                        paceSuccesses++;
                        // Depois de 12 gestos confirmados, testa um nível mais rápido.
                        // Se o Ink não acompanhar, a próxima tentativa volta a desacelerar.
                        if (paceSuccesses >= 12 && paceLevel > 0) {
                            paceLevel--;
                            paceSuccesses = 0;
                            console.info(`[Ink] ritmo adaptativo: ${PACE[paceLevel].name}`);
                        }
                    }
                    return now;
                }
                if (now >= 0 && now !== actualFrom) {
                    // Houve movimento, mas não caiu na casa esperada: recalcula a posição no próximo ciclo.
                    await sleep(700 + tryN * 500);
                    return now;
                }
                // O gesto não foi confirmado: zera a sequência e tenta no próximo nível mais lento.
                paceSuccesses = 0;
                await sleep(700 + tryN * 500);
            }
            const finalIndex = curOrder().indexOf(el);
            console.warn('[Ink] arraste não confirmado; alvo', target + 1, 'posição atual', finalIndex + 1);
            if (finalIndex === target) return finalIndex;
            return finalIndex >= 0 && finalIndex !== initialFrom ? finalIndex : -1;
        }

        let stopAsked = false, working = false, undoOrder = null;
        const clearPreview = () => $$('.ink-prev').forEach(e => e.remove());

        // põe a bolha na posição i (pode precisar de mais de um arraste)
        async function place(el, i) {
            const maxMoves = Math.max(60, getTiles().length * 2);
            for (let guard = 0; guard < maxMoves; guard++) {
                if (stopAsked) return false;
                if (curOrder().indexOf(el) === i) return true;
                if (await moveTo(el, i) < 0) return false;
            }
            return curOrder().indexOf(el) === i;
        }

        async function reorder(sorted, onStep) {
            // pointer capture com ponteiro sintético dá erro; engole só durante o arraste
            const oSet = Element.prototype.setPointerCapture, oRel = Element.prototype.releasePointerCapture;
            Element.prototype.setPointerCapture = function (id) { try { return oSet.call(this, id); } catch (e) { } };
            Element.prototype.releasePointerCapture = function (id) { try { return oRel.call(this, id); } catch (e) { } };
            try {
                // 4.13.9: menos arrastes. Deixa parada a maior sequência que já está na ordem certa
                // e só move as outras (antes: até 1 arraste por posição, mesmo sem precisar)
                const seq = curOrder().map(e => sorted.indexOf(e)), n = seq.length;
                const len = new Array(n).fill(1), prev = new Array(n).fill(-1);
                for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) if (seq[b] < seq[a] && len[b] + 1 > len[a]) { len[a] = len[b] + 1; prev[a] = b; }
                let end = 0; for (let a = 1; a < n; a++) if (len[a] > len[end]) end = a;
                const stay = new Set();
                for (let a = end; a >= 0; a = prev[a]) stay.add(seq[a]);
                const todo = sorted.map((_, k) => k).filter(k => !stay.has(k));
                for (let c = 0; c < todo.length; c++) {
                    const k = todo[c], el = sorted[k];
                    if (stopAsked) return false;
                    const ord = curOrder(), from = ord.indexOf(el);
                    let want = 0;
                    if (k > 0) { const pi = ord.indexOf(sorted[k - 1]); want = from < pi ? pi : pi + 1; }
                    if (onStep) onStep(c + 1, todo.length);
                    if (!await place(el, want)) break;
                }
                if (curOrder().every((e, i) => e === sorted[i])) return true;
                // garantia: se algo saiu diferente, arruma posição por posição como antes
                for (let i = 0; i < sorted.length; i++) {
                    const el = sorted[i];
                    if (stopAsked) return false;
                    if (!await place(el, i)) return false;
                }
                return curOrder().every((e, i) => e === sorted[i]);
            } finally {
                Element.prototype.setPointerCapture = oSet;
                Element.prototype.releasePointerCapture = oRel;
            }
        }

        // Snapshot estável das miniaturas para permitir voltar ao arranjo anterior da página.
        function tileKey(tile) {
            const th = tile.querySelector('.bz-order__thumb') || tile.firstElementChild;
            if (!th) return '';
            let cs = {}; try { cs = getComputedStyle(th); } catch (e) { }
            const img = th.style.backgroundImage || cs.backgroundImage || '';
            const pos = th.style.backgroundPosition || cs.backgroundPosition || '';
            const size = th.style.backgroundSize || cs.backgroundSize || '';
            const src = th.querySelector('img')?.getAttribute('src') || '';
            if ((img && img !== 'none') || src) return [img, pos, size, src].join('|');
            return [tile.getAttribute('aria-label') || '', txt(tile).slice(0, 80)].join('|');
        }
        function snapshot() { return curOrder().map(tileKey); }
        function inspect(mode) {
            const tiles = getTiles();
            if (tiles.length < 2) return { total: tiles.length, moves: 0, order: curOrder(), current: curOrder() };
            let pts = [], fail = false;
            for (const el of tiles) { const bx = boxOf(el); if (!bx) { fail = true; break; } pts.push({ el, bx }); }
            if (fail) {
                const cur = curOrder(), ov = overlayBoxes(cur.length);
                if (!ov) return null;
                pts = cur.map((el, i) => ({ el, bx: ov[i + 1] }));
            }
            const current = curOrder(), order = orderBoxes(pts, mode);
            const seq = current.map(el => order.indexOf(el));
            const dp = new Array(seq.length).fill(1);
            let lis = 0;
            for (let i = 0; i < seq.length; i++) {
                for (let j = 0; j < i; j++) if (seq[j] < seq[i]) dp[i] = Math.max(dp[i], dp[j] + 1);
                lis = Math.max(lis, dp[i]);
            }
            return { total: tiles.length, moves: Math.max(0, tiles.length - lis), order, current };
        }
        function verifyOrder(mode) {
            const result = inspect(mode);
            if (!result || !Array.isArray(result.order) || !Array.isArray(result.current)) return false;
            return result.current.length === result.order.length && result.current.every((el, i) => el === result.order[i]);
        }
        async function restoreSnapshot(keys, say) {
            const tiles = getTiles();
            if (!Array.isArray(keys) || keys.length !== tiles.length) return false;
            const buckets = new Map();
            for (const tile of tiles) { const k = tileKey(tile); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(tile); }
            const desired = [];
            for (const k of keys) {
                const a = buckets.get(k);
                if (!a || !a.length) return false;
                desired.push(a.shift());
            }
            if (working) return false;
            working = true; stopAsked = false; clearPreview();
            try { return await reorder(desired, (n, t) => say && say(`↶ Restaurando ${n}/${t}`)); }
            finally { working = false; }
        }

        async function run(mode, say, preview) {
            const tiles = getTiles();
            if (tiles.length < 2) { say(tiles.length ? '⚠ Só 1 balão, nada pra ordenar' : '⚠ Não achei os balões nesta tela'); return tiles.length === 1; }

            // plano A: recorte da miniatura
            let pts = [], failA = '';
            for (let i = 0; i < tiles.length; i++) {
                const bx = boxOf(tiles[i]);
                if (!bx) { failA = `bolha ${i + 1}: ${lastWhy}`; console.warn('[Ink] bolha', i + 1, lastWhy, tiles[i].outerHTML.slice(0, 400)); pts = null; break; }
                pts.push({ el: tiles[i], bx });
            }

            // plano B: caixas numeradas sobre a página (número = posição atual da bolha na fileira)
            if (!pts) {
                const cur = curOrder();
                const ov = overlayBoxes(cur.length);
                if (!ov) { say(`⚠ Não li a posição das bolhas (${failA}; ${lastWhy})`); return; }
                pts = cur.map((el, i) => ({ el, bx: ov[i + 1] }));
                console.info('[Ink] usei as caixas numeradas da página (plano B)');
            }

            const sorted = orderBoxes(pts, mode);
            if (preview) { showPreview(sorted, say); return; }
            const lbl = e => (e.getAttribute('aria-label') || '?').replace(/\D+/g, '');
            console.info('[Ink] ordem atual:', curOrder().map(lbl).join(','), '→ alvo:', sorted.map(lbl).join(','));
            if (curOrder().every((e, i) => e === sorted[i])) { say(`✓ Já estava na ordem certa (${mode === 'manga' ? 'mangá' : 'HQ'})`); return true; }
            say('⏳ Arrumando…');
            undoOrder = curOrder();
            const ok = await reorder(sorted, (n, t) => say(`⏳ Movendo ${n} de ${t} · as outras ${tiles.length - t} já estão no lugar`));
            if (stopAsked) say('⏹ Parado. Toque em Desfazer para voltar à ordem anterior.');
            else if (ok) say(`✓ ${tiles.length} balões arrumados (${mode === 'manga' ? 'mangá' : 'HQ'}). Confira e toque em Salvar.`);
            else say('⚠ Não consegui arrastar tudo. Confira os números antes de Salvar.');
            return ok && !stopAsked;
        }

        // mostra, ao lado de cada número atual, o número que a bolha vai receber (não move nada)
        function showPreview(sorted, say) {
            const cur = curOrder(), ov = overlayBoxes(cur.length);
            if (!ov) { say('⚠ Não achei os números na página para mostrar a prévia'); return; }
            cur.forEach((el, i) => {
                const b = ov[i + 1], d = document.createElement('div');
                d.className = 'ink-prev';
                d.textContent = '→' + (sorted.indexOf(el) + 1);
                d.style.cssText = `position:fixed;left:${(b.l + b.r) / 2}px;top:${b.t}px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#1565c0;color:#fff;border-radius:8px;padding:1px 5px;font:700 12px sans-serif;`;
                document.body.appendChild(d);
            });
            say('👁 Prévia em azul (nada foi movido). Toque em Prévia de novo para esconder.');
        }

        async function undo(say) {
            const back = undoOrder;
            if (!back) { say('Nada para desfazer'); return; }
            const now = curOrder();
            if (back.length !== now.length || !back.every(e => now.includes(e))) { undoOrder = null; say('⚠ As bolhas mudaram, não dá para desfazer. Use Cancelar.'); return; }
            say('⏳ Desfazendo…');
            const ok = await reorder(back, (n, t) => say(`⏳ Desfazendo: posição ${n} de ${t}…`));
            if (ok) { undoOrder = null; say('↶ Ordem anterior de volta'); }
            else say('⚠ Não terminei de desfazer. Toque de novo ou use Cancelar.');
        }

        function modalVisible(modal = findModal()) {
            if (!modal || !modal.isConnected || modal.hidden || modal.getAttribute('aria-hidden') === 'true') return false;
            const r = modal.getBoundingClientRect();
            if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
            for (let p = modal; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (e) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        }

        function injectUI() {
            const modal = findModal();
            if (!modal || !modalVisible(modal) || modal.querySelector('#ink-auto-row')) return;
            const row = document.createElement('div');
            row.id = 'ink-auto-row';
            row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;align-items:center;';
            const css = 'color:#fff;border:none;border-radius:10px;padding:9px 14px;font-weight:700;cursor:pointer;font-size:13px;font-family:inherit;';
            const btn = document.createElement('button');
            const tog = document.createElement('button');
            const msg = document.createElement('div');
            btn.type = tog.type = 'button';
            btn.style.cssText = css + 'flex:1;';
            tog.style.cssText = css + 'background:rgba(255,255,255,.14);';
            msg.style.cssText = 'flex:1 1 100%;font-size:12.5px;line-height:1.35;color:#a9d2ff;min-height:0;';
            tog.textContent = '⇄';
            tog.title = 'Trocar entre HQ (← →) e Mangá (→ ←)';
            const say = t => { msg.textContent = t; setStatus(t); };
            const paint = () => { btn.textContent = cfg.manga ? '↔ Auto Mangá (→ ←)' : '↔ Auto HQ (← →)'; btn.style.background = cfg.manga ? '#e8573f' : '#ff69b4'; };
            paint();
            tog.onclick = e => { e.preventDefault(); cfg.manga = !cfg.manga; saveCfg(); workSave(); paint(); refreshPanel(); };
            const mk = (label, title) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.style.cssText = css + 'flex:1;background:rgba(255,255,255,.14);'; return b; };
            const prev = mk('👁 Prévia', 'Mostra a nova ordem sem mover nada');
            const und = mk('↶ Desfazer', 'Volta à ordem de antes do último Auto');
            const halt = mk('⏹ Parar', 'Interrompe o arraste');
            halt.hidden = true;
            // só uma operação por vez
            const job = async fn => {
                if (working) return;
                await SmartOrganizer.run('sorter', async () => {
                    if (working) return;
                    working = true; stopAsked = false; clearPreview();
                    [btn, tog, prev, und].forEach(b => b.disabled = true);
                    halt.hidden = false;
                    try { await fn(); } catch (err) { say('⚠ ' + (err.message || err)); }
                    finally {
                        working = false; stopAsked = false;
                        [btn, tog, prev, und].forEach(b => b.disabled = false);
                        halt.hidden = true;
                        paint();
                    }
                });
            };
            const mode = () => cfg.manga ? 'manga' : 'hq';
            btn.onclick = e => { e.preventDefault(); job(() => { btn.textContent = '⏳ Arrumando…'; return run(mode(), say); }); };
            prev.onclick = e => { e.preventDefault(); if ($$('.ink-prev').length) { clearPreview(); say(''); } else job(() => run(mode(), say, true)); };
            und.onclick = e => { e.preventDefault(); job(() => undo(say)); };
            halt.onclick = e => { e.preventDefault(); stopAsked = true; say('⏹ Parando…'); };
            tog.addEventListener('click', clearPreview);
            const extra = document.createElement('div');
            extra.style.cssText = 'display:flex;gap:8px;flex:1 1 100%;';
            extra.append(prev, und, halt);
            row.append(btn, tog, extra, msg);
            const hint = $$('p,div,span', modal).find(e => e.childElementCount === 0 && /arraste pra mudar/i.test(e.textContent || ''));
            const re = $$('button', modal).find(b => /^reescanear$/i.test(txt(b)));
            if (hint) hint.insertAdjacentElement('afterend', row);
            else if (re && re.parentElement) re.parentElement.insertAdjacentElement('afterend', row);
            else modal.prepend(row);
        }

        function start() {
            if (SAFE) return;
            setInterval(() => {
                const modal = findModal();
                isOpen = modalVisible(modal);
                if (isOpen) injectUI();
                else { clearPreview(); undoOrder = null; }
            }, isPerf() ? 1200 : 700);
        }

        // usado pelo modo "Preparar capítulo"
        async function arrange(mode, say) {
            if (working) return false;
            working = true; stopAsked = false; clearPreview();
            try { return await run(mode, say) === true; }
            finally { working = false; }
        }
        const halt = () => { if (working) stopAsked = true; };

        return { start, findModal, getTiles, arrange, inspect, verifyOrder, snapshot, restoreSnapshot, halt, get isOpen() { return isOpen; } };
    })();

    /* ================================================================== *
     *  6b. PREPARAR CAPÍTULO: arruma e salva as bolhas página por página
     *  4.13.2: esperas fixas menores (o que ainda espera, espera só até o site responder)
     *  4.13.3: o painel não pula durante o preparo (caixas de texto com altura fixa,
     *          a linha "Continuar" guarda o lugar e o detalhe de cada posição vai só no status do topo)
     *  4.13.4: ainda mais rápido: consulta o site com mais frequência, esperas menores
     *          ao trocar de página, ao carregar as bolhas e ao fechar a tela de arrumar
     *  4.16.1: espera a linha vermelha de varredura do site terminar antes de continuar a página
     * ================================================================== */
    const Prep = (() => {
        let on = false, resumingRead = false, stText = '', progressTimer = 0, runStarted = 0, activePage = 0, lastSummary = null;
        let runtime = { total: 0, done: 0, times: [], simulated: false };
        // O contador pode aparecer como "1/6 · 7/38", "7/38", "Página 7 de 38"
        // ou dentro do texto/aria-label de um controle composto do leitor.
        const RX = /^(?:(\d+)\s*\/\s*(\d+)\s*[·•|–—-]\s*)?(?:(?:p(?:á|a)g(?:ina)?|page)\.?\s*:?\s*)?(\d+)\s*(?:\/|de)\s*(\d+)(?:\s*(?:p(?:á|a)g(?:ina)?s?|pages?))?$/i;
        const STOP = new Error('parado'), TINTA = new Error('tintas');
        const check = () => { if (!on && !resumingRead) throw STOP; };
        const visible = e => {
            if (!e || !e.isConnected || e.hidden) return false;
            const r = e.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth)) return false;
            for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (x) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        };
        const mine = e => !!(e && e.closest && e.closest('#ink-panel,#ink-news,#ink-auto-row,[data-ink-freeze]'));

        // Estado do congelamento da barra. O contador precisa ser localizado ANTES
        // de congelarmos os controles; a barra pode estar recolhida (opacity: 0), mas
        // continuar presente no DOM e ter texto/aria-label acessível.
        let ghost = null, frozenBar = null, freezeTimer = 0, snap = null;
        const frozenStyles = new Map();

        let ctrEl = null, lastCounterSearch = 0, counterSearchCache = null;
        let lastCounterDiagnostic = 'busca ainda não executada';
        const parseCounter = raw => {
            const value = String(raw || '').replace(/\s+/g, ' ').trim();
            if (!value || value.length > 180) return null;
            let m = RX.exec(value);
            if (m) {
                const p = Number(m[3]), pt = Number(m[4]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: m[1] ? Number(m[1]) : null, bt: m[2] ? Number(m[2]) : null, p, pt };
            }
            // Quando há contador de balões e contador de páginas, o último par é o das páginas.
            const pairs = [...value.matchAll(/(\d+)\s*\/\s*(\d+)/g)];
            if (pairs.length) {
                const q = pairs[pairs.length - 1];
                const p = Number(q[1]), pt = Number(q[2]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: pairs.length > 1 ? Number(pairs[0][1]) : null, bt: pairs.length > 1 ? Number(pairs[0][2]) : null, p, pt };
            }
            m = /(?:p(?:á|a)g(?:ina)?\.?\s*)?(\d+)\s+de\s+(\d+)(?:\s*p(?:á|a)g(?:ina)?s?)?/i.exec(value);
            if (m) {
                const p = Number(m[1]), pt = Number(m[2]);
                if (Number.isInteger(p) && Number.isInteger(pt) && p >= 1 && pt >= p && pt <= 100000)
                    return { b: null, bt: null, p, pt };
            }
            return null;
        };
        const hasLayout = e => {
            if (!e || !e.isConnected || e.hidden) return false;
            const r = e.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)) return false;
            for (let p = e; p && p.nodeType === 1; p = p.parentElement) {
                let cs; try { cs = getComputedStyle(p); } catch (x) { return false; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
            }
            return true;
        };
        const readCounterElement = e => {
            if (!e || !e.isConnected) return null;
            const attrs = ['aria-label', 'title', 'data-page', 'data-current-page', 'data-page-number', 'data-total-pages'];
            const texts = [txt(e)];
            for (const name of attrs) { const v = e.getAttribute && e.getAttribute(name); if (v) texts.push(v); }
            if ('value' in e && e.value != null && String(e.value).trim()) texts.push(String(e.value));

            const now = e.getAttribute && (e.getAttribute('aria-valuenow') || e.getAttribute('data-current-page'));
            const max = e.getAttribute && (e.getAttribute('aria-valuemax') || e.getAttribute('data-total-pages'));
            const minRaw = e.getAttribute && (e.getAttribute('aria-valuemin') || e.getAttribute('min'));
            const tag = `${e.id || ''} ${typeof e.className === 'string' ? e.className : ''} ${e.getAttribute('aria-label') || ''} ${e.title || ''}`;
            const pageSignal = /(page|p[aá]g|pagination|contador|counter|leitor|reader)/i.test(tag);
            if (now != null && max != null && (pageSignal || e.hasAttribute('data-page') || e.hasAttribute('data-page-number') || e.hasAttribute('data-total-pages'))) {
                let current = Number(now), total = Number(max);
                const min = minRaw == null ? 1 : Number(minRaw);
                if (Number.isFinite(current) && Number.isFinite(total) && Number.isFinite(min) && total >= current && total > 1) {
                    if (min === 0) { current += 1; total += 1; }
                    if (Number.isInteger(current) && Number.isInteger(total) && current >= 1 && total >= current && total <= 100000)
                        return { b: null, bt: null, p: current, pt: total };
                }
            }
            // Slider nativo só é convertido quando o próprio controle identifica páginas.
            if (String(e.type || '').toLowerCase() === 'range' && pageSignal) {
                const value = Number(e.value), min = Number(e.min || 0), maxValue = Number(e.max);
                if (Number.isFinite(value) && Number.isFinite(min) && Number.isFinite(maxValue) && maxValue > min) {
                    const p = Math.round(value - min + 1), pt = Math.round(maxValue - min + 1);
                    if (p >= 1 && pt >= p && pt <= 100000) return { b: null, bt: null, p, pt };
                }
            }
            for (const t of texts) { const c = parseCounter(t); if (c) return c; }
            return null;
        };
        const readerContext = e => {
            for (let p = e, depth = 0; p && p !== document.body && depth < 8; p = p.parentElement, depth++) {
                const cls = typeof p.className === 'string' ? p.className : '';
                const sig = `${p.id || ''} ${cls} ${p.getAttribute('role') || ''} ${p.getAttribute('aria-label') || ''} ${p.title || ''}`;
                if (/(reader|leitor|control|toolbar|page|pagination|counter|progress|navigation|navega|barra)/i.test(sig)) return true;
                if (p.querySelector && p.querySelector('input[type="range"],[role="slider"]')) return true;
                const buttons = p.querySelectorAll ? p.querySelectorAll('button,[role="button"]') : [];
                if (buttons.length >= 1 && buttons.length <= 10) return true;
            }
            return false;
        };
        function findCounterElement() {
            const candidates = new Map();
            const add = (e, source = '') => {
                if (!e || mine(e) || candidates.has(e)) return;
                const value = readCounterElement(e);
                if (!value) return;
                const layout = hasLayout(e), visibleNow = visible(e), context = readerContext(e);
                const r = e.getBoundingClientRect ? e.getBoundingClientRect() : null;
                const slider = e.matches && e.matches('input[type="range"],[role="slider"]');
                const tag = `${e.id || ''} ${typeof e.className === 'string' ? e.className : ''} ${e.getAttribute('aria-label') || ''} ${e.title || ''}`;
                const explicit = /(page|p[aá]g|pagination|counter|contador)/i.test(tag) || e.hasAttribute('data-current-page') || e.hasAttribute('data-page-number');
                // Texto de capítulo só entra se for pequeno/visível ou pertencer ao leitor.
                if (!context && !explicit && !slider && !(visibleNow && r && r.width <= 260 && r.height <= 72)) return;
                let score = (visibleNow ? 35 : 0) + (layout ? 15 : 0) + (context ? 50 : 0) + (explicit ? 65 : 0) + (slider ? 25 : 0);
                if (e.childElementCount === 0) score += 10;
                if (r && r.width <= 220 && r.height <= 70) score += 8;
                if (txt(e).length > 90) score -= 25;
                if (value.b != null) score += 5;
                candidates.set(e, { value, score, source });
            };

            // Seletores explícitos: prioriza sliders e atributos acessíveis do controlador.
            for (const e of $$('input[type="range"],[role="slider"],[data-current-page],[data-page-number],[aria-valuenow],[aria-label*="página" i],[aria-label*="page" i],[title*="página" i],[title*="page" i]')) {
                add(e, 'atributo/slider');
                if (e.parentElement) add(e.parentElement, 'pai do controle');
            }
            // Nós pequenos podem conter o contador combinado, inclusive com vários botões no pai.
            for (const e of $$('body *')) {
                if (e.childElementCount <= 4 || e.hasAttribute('aria-label') || e.hasAttribute('title') ||
                    e.hasAttribute('data-current-page') || e.hasAttribute('data-page-number')) add(e, 'texto');
            }
            try {
                const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                let node;
                while ((node = walker.nextNode())) {
                    if (!parseCounter(node.nodeValue)) continue;
                    add(node.parentElement, 'texto direto');
                }
            } catch (e) { }

            let best = null, bestItem = null;
            for (const [el, item] of candidates) {
                if (!bestItem || item.score > bestItem.score) { best = el; bestItem = item; }
            }
            if (bestItem) {
                const c = bestItem.value;
                const tag = best.id || (typeof best.className === 'string' ? best.className.split(/\s+/).slice(0, 2).join('.') : best.tagName);
                lastCounterDiagnostic = `encontrado ${tag || best.tagName}: ${c.p}/${c.pt} (fonte: ${bestItem.source}, pontuação ${bestItem.score})`;
            }
            return best;
        }
        function counterDiagnostics() {
            const bits = [];
            try {
                const selectors = ['input[type="range"]', '[role="slider"]', '[data-current-page]', '[data-page-number]', '[aria-valuenow]', '[aria-label*="page" i]', '[aria-label*="página" i]'];
                const seen = new Set();
                for (const sel of selectors) for (const e of $$(sel).slice(0, 8)) {
                    if (seen.has(e) || mine(e)) continue;
                    seen.add(e);
                    const r = e.getBoundingClientRect();
                    const label = `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${typeof e.className === 'string' && e.className ? '.' + e.className.toString().trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
                    const meta = [e.getAttribute('aria-label'), e.title, e.value, e.getAttribute('aria-valuenow'), e.getAttribute('aria-valuemax')].filter(Boolean).join('/').slice(0, 70);
                    bits.push(`${label} [${Math.round(r.width)}x${Math.round(r.height)}, ${visible(e) ? 'visível' : hasLayout(e) ? 'recolhido' : 'oculto'}] ${meta}`);
                    if (bits.length >= 10) break;
                }
            } catch (e) { }
            return bits.length ? bits.join(' | ') : 'nenhum slider/atributo de página exposto no DOM';
        }
        function counter() {
            const now = Date.now();
            const cached = readCounterElement(ctrEl);
            if (cached && ctrEl && ctrEl.isConnected && now - lastCounterSearch < 1400) {
                counterSearchCache = cached;
                return cached;
            }
            // Revalida periodicamente para acompanhar barras recriadas sem varrer o DOM
            // em cada iteração do waitFor. Mesmo sem candidato, busca no máximo a cada 450 ms.
            if (now - lastCounterSearch < 800) return cached || null;
            lastCounterSearch = now;
            const found = findCounterElement();
            const value = readCounterElement(found);
            if (found && value) {
                ctrEl = found;
                counterSearchCache = value;
                return value;
            }
            if (cached && ctrEl && ctrEl.isConnected) {
                counterSearchCache = cached;
                return cached;
            }
            ctrEl = null;
            counterSearchCache = null;
            lastCounterDiagnostic = `não encontrado; elementos de controle: ${counterDiagnostics()}`;
            return null;
        }
        function wakeReaderControls() {
            // Percorre pontos seguros do leitor para revelar barras por hover sem clicar/avançar.
            const points = [[0.5, 0.5], [0.5, 0.82], [0.92, 0.5], [0.08, 0.5]];
            for (const [fx, fy] of points) {
                try {
                    const x = Math.max(1, Math.min(innerWidth - 2, innerWidth * fx));
                    const y = Math.max(1, Math.min(innerHeight - 2, innerHeight * fy));
                    const target = document.elementFromPoint(x, y) || document.body;
                    const common = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window };
                    if (window.PointerEvent) target.dispatchEvent(new PointerEvent('pointermove', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }));
                    target.dispatchEvent(new MouseEvent('mousemove', common));
                } catch (e) { }
            }
        }
        // 4.13.8: a barra de páginas do site (ex.: 109/178) fica parada enquanto o preparo roda.
        // Põe uma cópia parada por cima e esconde a original (que continua no lugar e continua sendo lida pelo script).
        // 4.13.15: avisa quando o site mostra "as Tintas de hoje já caíram" (só olha o que aparece DEPOIS de começar)
        const RX_TINTA = /tintas?\s+de\s+hoje\s+j[aá]\s+ca[ií]ram/i;
        let tintaOut = false, tintaObs = null;
        function watchTinta() {
            stopTinta(); tintaOut = false;
            try {
                tintaObs = new MutationObserver(ms => {
                    for (const m of ms) {
                        const nodes = m.type === 'characterData' ? [m.target] : m.addedNodes;
                        for (const n of nodes) {
                            const t = n.nodeType === 1 ? n.textContent : n.nodeType === 3 ? n.nodeValue : '';
                            if (!t || t.length > 600 || !RX_TINTA.test(t)) continue;
                            const el = n.nodeType === 1 ? n : n.parentElement;
                            if (el && mine(el)) continue;
                            tintaOut = true;
                        }
                    }
                });
                tintaObs.observe(document.body, { childList: true, subtree: true, characterData: true });
            } catch (e) { }
        }
        function stopTinta() { if (tintaObs) { try { tintaObs.disconnect(); } catch (e) { } tintaObs = null; } }

        let warned = false;
        function findBar() {
            if (!ctrEl || !ctrEl.isConnected) counter();
            const c = ctrEl;
            if (!c || !c.isConnected) return null;
            const cw = c.getBoundingClientRect().width || 1;
            // 4.13.14: sobe pelos pais e fica com o MAIOR que ainda é só a faixa da barra
            // (baixa, mais larga que o contador, com poucos botões); o contador sozinho é o plano B
            let e = c, best = null;
            for (let i = 0; i < 8 && e.parentElement && e.parentElement !== document.body; i++) {
                e = e.parentElement;
                if (mine(e)) break;
                const r = e.getBoundingClientRect();
                if (r.height > 90) break;
                if ($$('button,[role=button]', e).filter(visible).length > 2) break;
                if (r.width >= cw * 4 || e.querySelector('input[type=range],[role=slider]')) best = e;
            }
            if (!best) {
                best = c.parentElement && c.parentElement !== document.body ? c.parentElement : c;
                if (!warned) { warned = true; console.warn('[Ink] não achei a faixa da barra de páginas; congelando só o contador', c.outerHTML.slice(0, 200)); }
            }
            return best;
        }
        function placeGhost(bar) {
            // 4.13.13: a posição é gravada UMA vez (só refaz se a janela mudar de tamanho);
            // antes a cópia seguia a barra original e subia junto com ela
            if (snap && (snap.w !== innerWidth || snap.h !== innerHeight)) snap = null;
            if (!snap) { const b = bar.getBoundingClientRect(); snap = { left: b.left, top: b.top, width: b.width, height: b.height, w: innerWidth, h: innerHeight }; }
            const r = snap;
            const st = ghost.style;
            st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
            const g = ghost.getBoundingClientRect();     // se algum pai tiver transform, corrige o desvio
            if (Math.abs(g.left - r.left) > 0.5) st.left = (r.left - (g.left - r.left)) + 'px';
            if (Math.abs(g.top - r.top) > 0.5) st.top = (r.top - (g.top - r.top)) + 'px';
            if (!frozenStyles.has(bar)) {
                frozenStyles.set(bar, {
                    opacity: [bar.style.getPropertyValue('opacity'), bar.style.getPropertyPriority('opacity')],
                    pointerEvents: [bar.style.getPropertyValue('pointer-events'), bar.style.getPropertyPriority('pointer-events')]
                });
            }
            if (bar.style.opacity !== '0') bar.style.setProperty('opacity', '0');
            if (bar.style.pointerEvents !== 'none') bar.style.setProperty('pointer-events', 'none');
        }
        function createGhost(bar) {
            if (ghost) ghost.remove();
            snap = null; // nova instância da barra pode ocupar outra posição/tamanho
            ghost = bar.cloneNode(true);
            // cloneNode não copia o valor atual de campos (barra deslizante): copia na mão.
            const oi = bar.querySelectorAll('input'), ci = ghost.querySelectorAll('input');
            oi.forEach((n, k) => { try { if (ci[k]) ci[k].value = n.value; } catch (x) { } });
            if (bar.matches('input')) { try { ghost.value = bar.value; } catch (x) { } }
            ghost.setAttribute('data-ink-freeze', '1');
            ghost.setAttribute('aria-hidden', 'true');
            ghost.removeAttribute('id');
            ghost.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
            ghost.querySelectorAll('input,button,a,[tabindex]').forEach(n => n.setAttribute('tabindex', '-1'));
            Object.assign(ghost.style, { position: 'fixed', margin: '0', pointerEvents: 'none', zIndex: '2147481000', transform: 'none', transition: 'none', animation: 'none', opacity: '1', visibility: 'visible', right: 'auto', bottom: 'auto' });
            if (bar.parentElement) bar.parentElement.insertBefore(ghost, bar.nextSibling);
            frozenBar = { el: bar };
        }
        function freezeTick() {
            if (!on) { unfreezeBar(); return; }
            const bar = findBar();
            if (!bar || !bar.parentElement) return;
            // Se o framework recriar a barra, registra a nova instância e mantém todas as
            // anteriores no mapa para restaurar seus estilos caso sejam reinseridas no DOM.
            if (!ghost || !ghost.isConnected || !frozenBar || frozenBar.el !== bar) createGhost(bar);
            else if (ghost.parentElement !== bar.parentElement) bar.parentElement.insertBefore(ghost, bar.nextSibling);
            placeGhost(bar);
        }
        function freezeBar() { unfreezeBar(); freezeTimer = setInterval(freezeTick, 180); freezeTick(); }
        function unfreezeBar() {
            if (freezeTimer) { clearInterval(freezeTimer); freezeTimer = 0; }
            for (const [el, saved] of frozenStyles) {
                try {
                    if (saved.opacity[0]) el.style.setProperty('opacity', saved.opacity[0], saved.opacity[1]);
                    else el.style.removeProperty('opacity');
                    if (saved.pointerEvents[0]) el.style.setProperty('pointer-events', saved.pointerEvents[0], saved.pointerEvents[1]);
                    else el.style.removeProperty('pointer-events');
                } catch (e) { }
            }
            frozenStyles.clear();
            if (ghost) ghost.remove();
            ghost = frozenBar = snap = null;
        }

        async function waitFor(fn, ms) {
            const t0 = Date.now();
            for (;;) {
                check();
                while (document.hidden) { await sleep(500); check(); }
                const v = fn();
                if (v) return v;
                if (Date.now() - t0 >= ms) return null;
                await sleep(16);
            }
        }

        /* 4.16.1: linha vermelha de varredura que o site passa sobre a página quando o Bubble Zoom liga.
           Enquanto ela anda, os balões ainda não estão prontos. Reconhece a linha pelo formato (fina, larga,
           avermelhada) e só conta se ela se MOVEU (assim uma barra vermelha parada do site não trava a espera). */
        const scanTops = new WeakMap();
        let scanCandidates = [], scanCandidatesAt = 0;
        function scanLine() {
            let found = false;
            const now = Date.now();
            // A lista de possíveis linhas é reconstruída a cada 1,2 s, não a cada consulta.
            // Linhas animadas continuam sendo verificadas nos elementos em cache.
            if (!scanCandidates.length || now - scanCandidatesAt >= 1200 || !scanCandidates.some(e => e.isConnected)) {
                const targeted = $$('[style*="background"],[class*="scan"],[class*="progress"],[class*="line"],[class*="zoom"]', document.body);
                const common = $$('div,span,i', document.body);
                scanCandidates = [...new Set([...targeted, ...common])];
                scanCandidatesAt = now;
            }
            for (const e of scanCandidates) {
                if (!e.isConnected || e.childElementCount > 2 || mine(e)) continue;
                const r = e.getBoundingClientRect();
                if (r.height < 1 || r.height > 8 || r.width < innerWidth * 0.15 || r.bottom < 0 || r.top > innerHeight) continue;
                let cs; try { cs = getComputedStyle(e); } catch (x) { continue; }
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.1) continue;
                const col = (cs.backgroundColor || '') + ' ' + (cs.backgroundImage || '');
                let red = false;
                for (const m of col.matchAll(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/g)) {
                    const a = m[4] == null ? 1 : parseFloat(m[4]);
                    if (a >= 0.3 && +m[1] >= 170 && +m[2] <= 140 && +m[3] <= 130) { red = true; break; }
                }
                if (!red) continue;
                const prev = scanTops.get(e);
                scanTops.set(e, r.top);
                if (prev == null || Math.abs(prev - r.top) > 0.5) found = true;
            }
            return found;
        }
        // Espera a página estabilizar. A engrenagem é verificada separadamente depois;
        // não encontrar o botão de organizar nunca é interpretado como página vazia.
        async function waitScan(page) {
            const t0 = Date.now();
            let seenScan = false, lastScanAt = 0, nextScanCheck = 0;
            let lastSig = '', stableAt = 0, lastValue = null;
            for (;;) {
                check();
                while (document.hidden) { await sleep(400); check(); }

                const now = Date.now(), elapsed = now - t0;
                const x = counter();
                const ok = !!x && x.p === page;
                const sig = ok ? `${x.p}|${x.pt}|${x.b == null ? '-' : x.b}|${x.bt == null ? '-' : x.bt}` : '';
                if (sig && sig === lastSig) {
                    if (!stableAt) stableAt = now;
                } else {
                    lastSig = sig;
                    stableAt = 0;
                }
                if (ok) lastValue = x;

                // Varredura no DOM é limitada a duas consultas por segundo, sem varrer em cada ciclo.
                if (now >= nextScanCheck) {
                    nextScanCheck = now + 500;
                    if (scanLine()) { seenScan = true; lastScanAt = now; }
                }

                const counterStable = ok && stableAt && now - stableAt >= 750;
                const scanQuiet = !seenScan || now - lastScanAt >= 550;
                if (counterStable) {
                    if (cfg.prepScanAlt) return x;
                    if (seenScan && scanQuiet) return x;
                    if (!seenScan && elapsed >= 4200) return x;
                }

                if (!ok && elapsed >= 12000) {
                    lastCounterDiagnostic = `esperava página ${page}; última leitura: ${x ? `${x.p}/${x.pt}` : 'nenhum contador válido'}; controles: ${counterDiagnostics()}`;
                    throw new Error(`não confirmei o contador da página ${page}. ${lastCounterDiagnostic}`);
                }
                if (elapsed >= 24000) {
                    if (counterStable && (!seenScan || scanQuiet)) return lastValue || x;
                    lastCounterDiagnostic = `página ${page} não estabilizou/varredura não terminou; última leitura: ${x ? `${x.p}/${x.pt}` : 'nenhum contador válido'}; controles: ${counterDiagnostics()}`;
                    throw new Error(`a página ${page} não terminou de carregar. ${lastCounterDiagnostic}`);
                }
                await sleep(130);
            }
        }

        const zoomBtn = () => $$('button,[role=button]').find(b => !mine(b) && /bubble\s*zoom/i.test(`${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)}`));
        const zoomIsOn = () => { const b = zoomBtn(); return !!b && /desligar|desativar|off/i.test(`${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)}`); };
        async function setZoom(want) {
            if (zoomIsOn() === want) return;
            let b = zoomBtn();
            if (!b) {
                wakeReaderControls();
                b = await waitFor(zoomBtn, 2200);
            }
            if (!b) throw new Error('não achei o botão do Bubble Zoom. Mostre os controles da leitura e tente novamente.');
            b.click();
            if (!await waitFor(() => zoomIsOn() === want, 3500)) throw new Error('o Bubble Zoom não respondeu; confirme se os controles da leitura estão visíveis');
        }

        // Busca a engrenagem por rótulo acessível, ícone e posição relativa ao controle de zoom.
        let gearCache = null, gearSearchAt = 0;
        function gearBtn() {
            const now = performance.now();
            if (gearCache && hasLayout(gearCache) && now - gearSearchAt < 1100) return gearCache;
            if (now - gearSearchAt < 650) return null;
            gearSearchAt = now;
            gearCache = null;
            const buttons = $$('button,[role="button"]').filter(b => !mine(b) && hasLayout(b));
            const named = buttons.find(b => {
                const icon = b.querySelector('svg,[data-lucide],i');
                const signature = `${b.getAttribute('aria-label') || ''} ${b.title || ''} ${txt(b)} ${icon ? (icon.getAttribute('class') || '') + ' ' + (icon.getAttribute('data-lucide') || '') : ''}`;
                return /arrumar.*bolha|ajustar.*bolha|editar.*bolha|organizar.*bolha|bolha.*(arrum|edit|organ)|bubble.*(edit|order)|gear|settings|cog|wrench/i.test(signature);
            });
            if (named) return (gearCache = named);

            for (const z of $$('body *')) {
                if (z.childElementCount || mine(z) || !/^\d+(?:[.,]\d+)?\s*[×x]$/.test(txt(z)) || !hasLayout(z)) continue;
                let box = z.parentElement;
                for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
                    if (mine(box)) break;
                    const bs = $$('button,[role="button"]', box).filter(b => !mine(b) && hasLayout(b));
                    if (bs.length >= 3 && bs.length <= 7) {
                        const usable = bs.filter(b => !/^(?:\+|−|-|mais|menos)$/i.test(txt(b)) && !/zoom/i.test(`${b.title || ''} ${b.getAttribute('aria-label') || ''}`));
                        if (usable.length) return (gearCache = usable[usable.length - 1]);
                    }
                }
            }
            return null;
        }

        // anda UMA página (dir = 1 próxima, -1 anterior), com o zoom desligado
        // 4.13.7: tenta trocar de página com o zoom ligado (sem ligar/desligar a cada página).
        // Se o site não trocar assim, aprende (zoomBad) e volta a desligar o zoom antes de trocar.
        let learned = {}, zoomBad = false;
        async function step(dir) {
            if (zoomBad || !zoomIsOn()) {
                await setZoom(false);
                return stepRun(dir, 1200);
            }
            try { return await stepRun(dir, 500); }
            catch (e) {
                if (e === STOP) throw e;
                zoomBad = true;
                await setZoom(false);
                return stepRun(dir, 1200);
            }
        }
        async function stepRun(dir, ms) {
            const from = await waitFor(counter, 4000);
            if (!from) throw new Error('não li o número da página');
            const fwd = cfg.manga ? MANGA : WEST, bwd = cfg.manga ? WEST : MANGA;
            const list = [...(dir > 0 ? fwd : bwd), 'PageDown', 'botao'].filter(n => dir > 0 || (n !== 'PageDown' && n !== 'botao'));
            if (learned[dir]) list.unshift(learned[dir]);
            for (const name of list) {
                check();
                try { if (!METHODS[name]()) continue; } catch (e) { continue; }
                const now = await waitFor(() => { const c = counter(); return c && c.p !== from.p ? c : null; }, ms);
                if (!now) continue;
                if (now.p === from.p + dir) { learned[dir] = name; return; }
                throw new Error(`a página pulou de ${from.p} para ${now.p}`);
            }
            throw new Error(`não consegui sair da página ${from.p}`);
        }
        async function goTo(target, say) {
            for (let n = 0; n < 600; n++) {
                const c = await waitFor(counter, 4000);
                if (!c) throw new Error('não li o número da página');
                if (c.p === target) return;
                say(`↩ Voltando: página ${c.p} → ${target}`);
                await step(c.p < target ? 1 : -1);
            }
            throw new Error('não cheguei na página ' + target);
        }

        const modalBtn = (m, rx) => $$('button', m).find(b => rx.test(txt(b)));
        async function closeModal(rx) {
            const m = BubbleSorter.findModal();
            if (!m) return;
            const b = modalBtn(m, rx);
            if (!b) throw new Error('não achei o botão para fechar as bolhas');
            b.click();
            if (!await waitFor(() => !BubbleSorter.findModal(), 8000)) throw new Error('a tela das bolhas não fechou');
        }

        function sorterConfirmsEmpty(modal) {
            if (!modal) return false;
            const text = txt(modal);
            if (/(nenhum|nenhuma|sem)\s+(bal[aã]o|quadro|bolha)|no\s+(bubbles|speech bubbles)/i.test(text)) return true;
            const hasTrack = !!modal.querySelector('.bz-order__track');
            const buttons = $$('button,[role="button"]', modal).map(b => txt(b).toLowerCase());
            const hasRescan = buttons.some(t => /reescanear|re-escanear|rescan/.test(t));
            const hasSave = buttons.some(t => /^salvar$/.test(t));
            return hasTrack && hasRescan && hasSave && BubbleSorter.getTiles().length === 0;
        }

        // Ritmo próprio do Preparar capítulo. A etapa de arraste já usa o PACE extra lento;
        // estas pausas adicionais dão tempo para o leitor redesenhar, salvar e avançar a página.
        const PREP_TIMING = Object.freeze({
            beforeOrganizer: 900,
            afterModal: 1100,
            tilesStable: 850,
            beforeSave: 1200,
            afterSave: 1100,
            betweenPages: 2600,
            afterPageTurn: 1400,
            afterSkippedPage: 1000,
            afterFailure: 1800,
            startup: 900
        });

        // Devolve 'ok', 'vazia' apenas quando o próprio organizador confirma a página vazia.
        // Falhas de contador/varredura/tiles são erros, nunca são tratadas como página sem balões.
        async function doPage(page, say, options = {}) {
            await setZoom(true);
            say(`Pág ${page}: esperando a varredura do site…`);
            const c = await waitScan(page);
            if (!c) throw new Error(`não confirmei a página ${page}; preparo interrompido para não pular conteúdo`);
            await sleep(PREP_TIMING.beforeOrganizer);
            let gear = await waitFor(gearBtn, 1800);
            if (!gear) {
                wakeReaderControls();
                gear = await waitFor(gearBtn, 3500);
            }
            if (!gear) throw new Error(`não achei a engrenagem das bolhas na página ${page}; mostre os controles da leitura. ${lastCounterDiagnostic}`);
            gear.click();
            if (!await waitFor(() => BubbleSorter.findModal(), 6000)) throw new Error(`a engrenagem não abriu Arrumar as bolhas na página ${page}`);
            // Não começa a mexer assim que o modal aparece: aguarda animação e miniaturas.
            await sleep(PREP_TIMING.afterModal);
            let last = -1, since = 0;
            const tilesReady = await waitFor(() => {
                const n = BubbleSorter.getTiles().length;
                if (n !== last) { last = n; since = Date.now(); }
                return n > 0 && Date.now() - since >= PREP_TIMING.tilesStable ? n : null;
            }, 14000);
            if (!tilesReady) {
                const modal = BubbleSorter.findModal();
                if (sorterConfirmsEmpty(modal)) {
                    await closeModal(/^cancelar$/i);
                    say(`Pág ${page}: organizador confirmou que não há balões`);
                    return 'vazia';
                }
                throw new Error(`o organizador abriu, mas não confirmou os balões da página ${page}; não vou marcá-la como vazia`);
            }
            const before = BubbleSorter.snapshot();
            if (options.simulate) {
                const info = BubbleSorter.inspect(cfg.manga ? 'manga' : 'hq');
                await closeModal(/^cancelar$/i);
                await sleep(650);
                if (!info) throw new Error('não consegui calcular a ordem para simular esta página');
                return { result: 'simulado', moves: info.moves, total: info.total, before };
            }
            const mode = cfg.manga ? 'manga' : 'hq';
            const ok = await BubbleSorter.arrange(mode, m => say(`Pág ${page}: ${m}`));
            check();
            if (!ok) { await closeModal(/^cancelar$/i); await sleep(700); return { result: 'falhou', before }; }
            // Não basta a função de arraste terminar: confere a ordem real das miniaturas.
            await sleep(500);
            if (!BubbleSorter.verifyOrder(mode)) {
                throw new Error(`ordem final não foi confirmada na página ${page}`);
            }
            say(`Pág ${page}: ordem conferida (${tilesReady} balões); salvando…`);
            // A ordem já foi validada; dá tempo para a interface estabilizar antes do Salvar.
            await sleep(PREP_TIMING.beforeSave);
            await closeModal(/^salvar$/i);
            await sleep(PREP_TIMING.afterSave);
            return { result: 'ok', before };
        }

        function retryablePageError(error) {
            const message = String(error && (error.message || error) || error);
            return /bubble\s*zoom.*n[aã]o respondeu|n[aã]o achei o bot[aã]o do bubble\s*zoom|n[aã]o achei a engrenagem|engrenagem n[aã]o abriu|organizador abriu.*n[aã]o confirmou|ordem final n[aã]o foi confirmada|p[aá]gina\s+\d+ n[aã]o terminou de carregar/i.test(message);
        }
        async function recoverPageAttempt(page, attempt) {
            check();
            const modal = BubbleSorter.findModal();
            if (modal) {
                const cancel = modalBtn(modal, /^cancelar$/i);
                if (cancel) { try { cancel.click(); } catch (e) { } }
                await waitFor(() => !BubbleSorter.findModal(), 2500);
            }
            try { await setZoom(false); } catch (e) { logErr('prep-retry-zoom-off', e); }
            await sleep(250 * attempt);
            wakeReaderControls();
            ctrEl = null; counterSearchCache = null; lastCounterSearch = 0;
            const current = await waitFor(counter, 3000);
            if (!current || current.p !== page) throw new Error(`recuperação não confirmou a página ${page}; controlador: ${lastCounterDiagnostic}`);
            await setZoom(true);
        }
        async function doPageWithRetry(page, say, options = {}) {
            let attempts = 0;
            for (;;) {
                check();
                try { return await doPage(page, say, options); }
                catch (error) {
                    if (error === STOP || error === TINTA || attempts >= 2 || !retryablePageError(error)) throw error;
                    attempts++;
                    runtime.retries = (runtime.retries || 0) + 1;
                    say(`⚠ Falha temporária na página ${page}; recuperação automática ${attempts}/2…`);
                    try { await recoverPageAttempt(page, attempts); }
                    catch (recoveryError) {
                        throw new Error(`${error.message || error}; a recuperação também falhou: ${recoveryError.message || recoveryError}`);
                    }
                }
            }
        }

        async function restorePage(page, keys, say) {
            await setZoom(true);
            await waitScan(page);
            let gear = await waitFor(gearBtn, 1800);
            if (!gear) { wakeReaderControls(); gear = await waitFor(gearBtn, 3500); }
            if (!gear) throw new Error('não achei a engrenagem para voltar a página ' + page);
            gear.click();
            if (!await waitFor(() => BubbleSorter.findModal(), 6000)) throw new Error('não abriu o ordenador na página ' + page);
            let last = -1, since = 0;
            const ready = await waitFor(() => { const n = BubbleSorter.getTiles().length; if (n !== last) { last = n; since = Date.now(); } return n > 0 && Date.now() - since > 100 ? n : null; }, 10000);
            if (!ready) throw new Error(`não encontrei balões para restaurar a página ${page}`);
            const ok = await BubbleSorter.restoreSnapshot(keys, m => say(`Página ${page}: ${m}`));
            check();
            await closeModal(ok ? /^salvar$/i : /^cancelar$/i);
            return ok;
        }

        // progresso salvo deste capítulo (continua valendo mesmo recarregando a página)
        const pending = () => cfg.prep && cfg.prep.path === location.pathname ? cfg.prep : null;
        let confirmUntil = 0;
        function paint() {
            const b = $('ink-prep'), r = $('ink-prep-go'), st = $('ink-prep-st');
            const s = on ? null : pending();
            const label = on ? '⏹ Parar preparo' : (s ? (Date.now() < confirmUntil ? '⚠ Toque de novo pra recomeçar' : '↺ Recomeçar do zero') : '🧰 Preparar capítulo');
            setText(b, label);
            // a caixa de progresso tem altura fixa; só aparece durante o preparo ou com o resumo do último
            if (st) { const show = on || !!stText; if (st.hidden !== !show) st.hidden = !show; }
            const pw = $('ink-prep-progress-wrap'); if (pw) pw.hidden = !on && !stText;
            if (!r) return;
            const row = r.parentElement;
            if (on) {
                // preparo rodando: a linha "Continuar" não some (senão o painel dá um pulo), só fica invisível
                if (!row.hidden && row.style.visibility !== 'hidden') row.style.visibility = 'hidden';
                return;
            }
            if (row.style.visibility) row.style.visibility = '';
            if (row.hidden !== !s) row.hidden = !s;
            if (!s) return;
            const go = s.next > s.total ? '▶ Terminar: voltar à página 1' : `▶ Continuar da página ${s.next} de ${s.total}`;
            setText(r, go);
        }
        function progressPaint() {
            const pct = runtime.total ? Math.min(100, Math.round(runtime.done / runtime.total * 100)) : 0;
            const bar = $('ink-prep-progress'), label = $('ink-prep-progress-label'), eta = $('ink-prep-eta');
            // Mantém a altura do painel estável, mas atualiza a largura real do progresso.
            if (bar) { bar.style.width = `${pct}%`; bar.style.transition = 'width 160ms linear'; }
            if (label) setText(label, `${runtime.done}/${runtime.total || '—'} páginas · ${pct}%${runtime.simulated ? ' · simulação' : ''}`);
            if (eta) {
                if (!on) { setText(eta, ''); return; }
                const avg = runtime.times.length ? runtime.times.reduce((a,b)=>a+b,0) / runtime.times.length : 0;
                const left = Math.max(0, runtime.total - runtime.done);
                const stored = cfg.prepMetrics && cfg.prepMetrics[location.pathname];
                const base = avg || (stored && stored.avgMs) || 0;
                const remain = base ? fmtT(Math.round(base * left / 1000)) : 'calculando…';
                setText(eta, on ? `Restante estimado: ${remain} · média ${base ? fmtT(Math.round(base/1000)) + '/pág.' : '—'}` : '');
            }
        }
        function reportText() {
            const local = lastSummary && lastSummary.path === location.pathname ? lastSummary : null;
            const persisted = [cfg.prepReports && cfg.prepReports[location.pathname], cfg.prepSimReports && cfg.prepSimReports[location.pathname]].filter(Boolean).sort((a,b)=>(b.endedAt||0)-(a.endedAt||0))[0];
            const r = local || persisted;
            const recentErrors = ERRS.slice(-12).map(e => `${new Date(e.t || Date.now()).toLocaleString()} [${e.onde || 'script'}] ${e.msg || ''}`).join('\n') || 'nenhum';
            if (!r) return [`Ink Leitor ${VERSION} — sem relatório de preparo nesta obra.`, `Erros recentes do script (até 12):\n${recentErrors}`].join('\n\n');
            return [
                `Ink Leitor ${VERSION} — relatório de preparo`,
                `Obra: ${r.title || document.title || location.pathname}`,
                `Caminho: ${r.path || location.pathname}`,
                `Resultado: ${r.status || 'desconhecido'}`,
                `Páginas: ${r.total || 0} · salvas: ${(r.saved || []).length} · vazias: ${(r.empty || []).length} · falhas: ${(r.failed || []).length}`,
                `Simulação: ${r.simulated ? 'sim' : 'não'} · bolhas que mudariam: ${r.moves || 0}`,
                `Tentativas de recuperação: ${r.retries || 0}`,
                `Armazenamento: ${_cfgStorageMode}${_cfgStorageError ? ' · ' + _cfgStorageError : ''}`,
                `Duração: ${r.durationMs ? fmtT(Math.round(r.durationMs/1000)) : '—'}`,
                `Páginas que falharam: ${(r.failed || []).join(', ') || 'nenhuma'}`,
                `Detalhes das falhas: ${Object.entries(r.pageErrors || {}).map(([k,v])=>`${k}: ${v}`).join(' | ') || '—'}`,
                `Diagnóstico do controlador: ${(r.controllerDiagnostic || lastCounterDiagnostic) || 'sem dados'}`,
                `Páginas sem bolhas: ${(r.empty || []).join(', ') || 'nenhuma'}`,
                `Tempo por página (ms): ${Object.entries(r.pageTimes || {}).map(([k,v])=>`${k}=${Math.round(v)}`).join(', ') || '—'}`,
                `Erros recentes do script (até 12):\n${recentErrors}`,
                `Gerado: ${new Date(r.endedAt || Date.now()).toLocaleString()}`
            ].join('\n');
        }
        async function copyReport() {
            const t = reportText();
            const ok = await copyText(t);
            setStatus(ok ? '📋 Relatório copiado. Pode mandar aqui.' : '⚠ Não consegui copiar o relatório');
        }
        function notifyDone(message, failed) {
            if (cfg.prepNotify !== false) {
                try {
                    const AC = window.AudioContext || window.webkitAudioContext;
                    if (AC) {
                        const ctx = new AC(), osc = ctx.createOscillator(), gain = ctx.createGain();
                        osc.type = 'sine'; osc.frequency.value = failed ? 420 : 760; gain.gain.value = 0.07;
                        osc.connect(gain); gain.connect(ctx.destination); osc.start();
                        gain.gain.setTargetAtTime(0, ctx.currentTime + 0.12, 0.08);
                        osc.stop(ctx.currentTime + 0.45); osc.onended = () => ctx.close();
                    }
                } catch (e) { }
            }
            if (cfg.prepNotifications && 'Notification' in window && Notification.permission === 'granted') {
                try { new Notification('Ink Leitor — preparo', { body: message }); } catch (e) { }
            }
        }
        // página a página: vai no status do topo e na caixa de progresso
        function report(t) {
            setStatus(t);
            stText = t;
            const e = $('ink-prep-st');
            if (e) { setText(e, t); if (e.hidden) e.hidden = false; }
        }
        // detalhe de cada posição das bolhas: só no status do topo (a caixa de progresso fica parada)
        const detail = t => setStatus(t);
        async function start(resume, options = {}) {
            if (on) { on = false; BubbleSorter.halt(); report('⏹ Parando…'); return; }
            if (!location.pathname.startsWith('/ler/')) { report('⚠ Abra um capítulo primeiro'); return; }
            if (BubbleSorter.findModal()) { report('⚠ Feche Arrumar as bolhas antes de começar'); return; }
            const from = resume ? pending() : null;
            const simulation = !!options.simulate;
            if (resume && !from) { paint(); return; }
            // recomeçar com progresso salvo pede um segundo toque
            if (!resume && !simulation && pending()) {
                const wait = confirmUntil - Date.now();
                if (wait <= 0) { confirmUntil = Date.now() + 4000; paint(); setTimeout(paint, 4100); return; }
                if (wait > 3400) return;      // toque duplo sem querer não conta
            }
            confirmUntil = 0;
            // "Recomeçar do zero" (havia progresso salvo e o toque foi confirmado) refaz tudo: esquece as páginas já salvas
            const restartZero = !resume && !simulation && !!pending();
            if (restartZero && cfg.prepDone && cfg.prepDone[location.pathname]) { const d = { ...cfg.prepDone }; delete d[location.pathname]; cfg.prepDone = d; saveCfg(); }
            if (!from && !simulation) cfg.prep = null;
            if (running) stop('Leitura parada para preparar o capítulo');
            on = true; learned = {}; zoomBad = false; ctrEl = null; counterSearchCache = null; lastCounterSearch = 0; gearCache = null; gearSearchAt = 0;
            lastCounterDiagnostic = 'busca iniciada';
            runStarted = Date.now(); activePage = 0;
            runtime = { total: 0, done: 0, times: [], simulated: simulation, retries: 0 };
            stText = ''; setText($('ink-prep-st'), '');
            try {
                paint();
                // A barra só é congelada depois que o contador real foi encontrado.
                // Antes, o clone podia ocultar/remover o único sinal usado para localizar a página.
                watchTinta();
                startProgress();
            } catch (setupError) {
                logErr('prep-setup', setupError);
                on = false;
                try { if (progressTimer) clearInterval(progressTimer); } catch (e) { }
                progressTimer = 0;
                try { unfreezeBar(); } catch (e) { }
                try { stopTinta(); } catch (e) { }
                report('⚠ Não consegui iniciar o preparo: ' + (setupError.message || setupError));
                paint();
                return;
            }
            const path = location.pathname;
            const saved = from ? [...(from.saved || [])] : [], empty = from ? [...(from.empty || [])] : [], failed = from ? [...(from.failed || [])] : [];
            const undoPages = from && from.undoPages ? { ...from.undoPages } : {};
            const pageTimes = from && from.pageTimes ? { ...from.pageTimes } : {};
            const pageErrors = from && from.pageErrors ? { ...from.pageErrors } : {};
            let simulatedMoves = 0;
            let manga = from ? from.manga : !!cfg.manga;
            let total = 0, page = 0, end = '', skip = new Set(), skipped = 0;
            const keep = async next => {
                if (simulation) return true;
                cfg.prep = { path, next, total, manga, saved: [...saved], empty: [...empty], failed: [...failed], undoPages: { ...undoPages }, pageTimes: { ...pageTimes }, pageErrors: { ...pageErrors }, checkpointAt: Date.now() };
                // Os snapshots já ficam em cfg.prep durante a execução. Não duplicamos
                // a mesma estrutura em prepUndo até o capítulo terminar.
                const mk = Object.keys(cfg.prepMetrics); while (mk.length > 100) delete cfg.prepMetrics[mk.shift()];
                const uk = Object.keys(cfg.prepUndo).filter(k => k !== path); while (uk.length > 40) delete cfg.prepUndo[uk.shift()];
                const durable = await saveCfgDurable();
                if (!durable) throw new Error(`não consegui gravar o checkpoint da página ${Math.max(1, next - 1)}; ${_cfgStorageError || 'armazenamento indisponível'}`);
                return true;
            };
            try {
                let wakeAt = Date.now() + 500, wakeCount = 0;
                const initialCounter = await waitFor(() => {
                    const c = counter();
                    if (c) return c;
                    if (Date.now() >= wakeAt && wakeCount < 5) {
                        wakeCount++;
                        wakeReaderControls();
                        wakeAt = Date.now() + 1400;
                    }
                    return null;
                }, 12000);
                if (!initialCounter) {
                    lastCounterDiagnostic = `não encontrado após ${wakeCount} tentativas de revelar os controles; ${counterDiagnostics()}`;
                    throw new Error(`não encontrei o contador de páginas. Mostre os controles da leitura com um toque na página (fora do painel Ink) e tente novamente. Diagnóstico: ${lastCounterDiagnostic}`);
                }
                freezeBar();
                await setZoom(false);
                // com o zoom desligado o botão MANGÁ do site aparece: usa ele
                const found = await waitFor(siteMode, 2000);
                if (from && found && (found === 'manga') !== from.manga) throw new Error(`o site está em ${found === 'manga' ? 'mangá' : 'HQ'}, mas o preparo salvo usou ${from.manga ? 'mangá' : 'HQ'}; use Recomeçar do zero`);
                if (!from && found) manga = found === 'manga';
                setMode(manga ? 'manga' : 'hq');
                const first = from ? from.next : 1;
                total = counter().pt; runtime.total = total; runtime.done = from ? Math.max(0, first - 1) : 0; progressPaint();
                if (from && from.total !== total) { cfg.prep = null; throw new Error('o total de páginas mudou; comece de novo'); }
                // 4.13.15: páginas que já ficaram salvas num preparo anterior (ex.: só sobraram as que falharam) são puladas
                const rec = cfg.prepDone && cfg.prepDone[path];
                if (!simulation && rec && rec.total === total && Array.isArray(rec.pages) && rec.pages.length < total) skip = new Set(rec.pages);
                if (skip.size && !simulation) report(`↷ ${skip.size} páginas já salvas serão puladas`);
                // 4.18.4: prepara cada página em uma única passagem.
                // A própria doPage liga o Bubble Zoom, aguarda o fim da varredura,
                // abre o ordenador e salva antes de avançar. A pré-varredura do capítulo
                // inteiro fazia o mesmo percurso duas vezes e podia aparentar travamento.
                page = first;
                if (first <= total) await goTo(first, report);
                await sleep(PREP_TIMING.startup);
                await keep(first);
                for (page = first; page <= total; page++) {
                    if (location.pathname !== path) throw new Error('o capítulo mudou');
                    activePage = page;
                    if (skip.has(page)) {
                        skipped++; runtime.done++; progressPaint();
                        report(`↷ Página ${page} de ${total} já salva · pulando`);
                        await keep(page + 1);
                        if (page < total) {
                            await sleep(PREP_TIMING.afterSkippedPage);
                            await step(1);
                            await sleep(PREP_TIMING.afterPageTurn);
                        }
                        continue;
                    }
                    report(`${simulation ? '🧪 Simulando' : '🧰 Preparando'} página ${page} de ${total} (${Math.round((page - 1) / total * 100)}%) · ${manga ? 'mangá' : 'HQ'}`);
                    const pageT0 = performance.now();
                    let r = null, pageFailure = null;
                    try {
                        r = await doPageWithRetry(page, detail, { simulate: simulation });
                    } catch (e) {
                        if (e === STOP || e === TINTA || location.pathname !== path) throw e;
                        pageFailure = String(e && (e.message || e) || 'falha desconhecida').slice(0, 220);
                        pageErrors[page] = pageFailure;
                        if (!failed.includes(page)) failed.push(page);
                        console.warn('[Ink] falha isolada na página', page, e);
                        const modal = BubbleSorter.findModal();
                        if (modal) {
                            const cancel = modalBtn(modal, /^cancelar$/i);
                            if (cancel) { try { cancel.click(); } catch (x) { } }
                            await waitFor(() => !BubbleSorter.findModal(), 2200);
                        }
                    }
                    const elapsed = performance.now() - pageT0; pageTimes[page] = elapsed; runtime.times.push(elapsed);
                    runtime.done++; progressPaint();
                    if (pageFailure) {
                        if (!simulation) {
                            const pm = cfg.prepMetrics[path] || { samples: [], avgMs: 0 };
                            pm.samples = [...(pm.samples || []), elapsed].slice(-60);
                            pm.avgMs = pm.samples.reduce((a,b)=>a+b,0) / Math.max(1, pm.samples.length);
                            pm.lastAt = Date.now(); cfg.prepMetrics[path] = pm;
                            await keep(page + 1);
                        }
                        report(`⚠ Página ${page} falhou (${pageFailure}). Vou tentar a próxima.`);
                        if (page < total) {
                            await sleep(PREP_TIMING.afterFailure);
                            await step(1);
                            await sleep(PREP_TIMING.afterPageTurn);
                        }
                        continue;
                    }
                    const result = typeof r === 'string' ? r : r.result;
                    if (simulation) {
                        if (result === 'simulado') simulatedMoves += r.moves || 0;
                        else if (result === 'vazia') empty.push(page);
                        else if (result === 'falhou') failed.push(page);
                    } else {
                        [saved, empty, failed].forEach(a => { const i = a.indexOf(page); if (i >= 0) a.splice(i, 1); });
                        if (result === 'ok') { saved.push(page); delete pageErrors[page]; if (r.before && r.before.length) undoPages[page] = r.before; }
                        else if (result === 'vazia') { empty.push(page); delete pageErrors[page]; }
                        else failed.push(page);
                        const pm = cfg.prepMetrics[path] || { samples: [], avgMs: 0 };
                        pm.samples = [...(pm.samples || []), elapsed].slice(-60);
                        pm.avgMs = pm.samples.reduce((a,b)=>a+b,0) / Math.max(1, pm.samples.length);
                        pm.lastAt = Date.now(); cfg.prepMetrics[path] = pm;
                        await keep(page + 1);
                    }
                    if (!simulation && cfg.tintaStop && tintaOut) throw TINTA;
                    if (page < total) {
                        // A pausa anterior era de no máximo 180 ms; isso fazia o capítulo avançar
                        // antes de o Ink terminar animações e atualizar os controles.
                        await sleep(cfg.prepAutoPace !== false ? PREP_TIMING.betweenPages : 900);
                        await step(1);
                        await sleep(cfg.prepAutoPace !== false ? PREP_TIMING.afterPageTurn : 700);
                    }
                }
                // Auditoria final: nenhuma página pode desaparecer do resumo do capítulo.
                if (!simulation) {
                    const accounted = new Set([...skip, ...saved, ...empty]);
                    const missing = [];
                    for (let n = 1; n <= total; n++) {
                        if (!accounted.has(n) && !failed.includes(n)) {
                            missing.push(n);
                            failed.push(n);
                            pageErrors[n] = 'página sem confirmação no fechamento do preparo';
                        }
                    }
                    if (missing.length) {
                        report(`⚠ Verificação final encontrou páginas sem confirmação: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''}`);
                        await keep(total + 1);
                    } else if (failed.length) {
                        report(`⚠ Verificação final: ${failed.length} página(s) continuam pendentes de correção`);
                    } else {
                        report('✓ Verificação final: todas as páginas foram salvas, puladas com registro ou confirmadas como vazias');
                    }
                }
                await setZoom(false);
                await goTo(1, report);
                await setZoom(true);
                if (!simulation) {
                    cfg.prep = null;
                    const d = { ...cfg.prepDone };
                    if (failed.length) d[path] = { total, pages: [...new Set([...skip, ...saved, ...empty])] }; else delete d[path];
                    const ks = Object.keys(d); while (ks.length > 40) delete d[ks.shift()];
                    cfg.prepDone = d;
                    if (Object.keys(undoPages).length) cfg.prepUndo[path] = { total, manga, pages: undoPages, createdAt: Date.now() };
                    const finalSaved = await saveCfgDurable();
                    if (!finalSaved) throw new Error('não consegui salvar o fechamento do preparo; ' + (_cfgStorageError || 'armazenamento indisponível'));
                }
                end = simulation ? '🧪 Simulação concluída (nenhuma bolha foi salva)' : (failed.length ? '⚠ Preparo terminou com pendências' : '✓ Preparo terminou');
            } catch (e) {
                if (page > 0 && !simulation && e !== STOP && !saved.includes(page) && !empty.includes(page) && !failed.includes(page)) failed.push(page);
                if (page > 0 && simulation && e !== STOP && !failed.includes(page)) failed.push(page);
                end = e === TINTA ? `⏸ As Tintas de hoje acabaram; parei depois da página ${page}. Continue amanhã em ▶ Continuar`
                    : e === STOP ? `⏹ Parado na página ${page || '?'}` : `⚠ Parei${page ? ' na página ' + page : ''}: ${e.message || e}`;
                if (e !== STOP) console.warn('[Ink] preparo:', e);
            }
            // se parou com a tela das bolhas aberta, fecha sem salvar a página incompleta
            try {
                const m = cfg.prep && BubbleSorter.findModal();
                if (m) { const c = modalBtn(m, /^cancelar$/i); if (c) c.click(); }
            } catch (cleanupError) { logErr('prep-cleanup', cleanupError); }
            finally {
                on = false;
                if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
                try { unfreezeBar(); } catch (e) { logErr('prep-unfreeze', e); }
                try { stopTinta(); } catch (e) { logErr('prep-stop-tinta', e); }
                paint();
            }
            const durationMs = runStarted ? Date.now() - runStarted : 0;
            const summary = {
                path, title: (() => { try { return sessionStorage.getItem('ink_work_title') || document.title; } catch (e) { return document.title; } })(),
                total, saved: [...saved], empty: [...empty], failed: [...failed], simulated: simulation,
                moves: simulatedMoves, retries: runtime.retries || 0, durationMs, pageTimes: { ...pageTimes }, pageErrors: { ...pageErrors },
                controllerDiagnostic: lastCounterDiagnostic, startedAt: runStarted, endedAt: Date.now(), status: end, errorPage: failed.includes(page) ? page : null
            };
            lastSummary = summary;
            if (simulation) cfg.prepSimReports[path] = summary; else cfg.prepReports[path] = summary;
            const reportKeys = Object.keys(cfg.prepReports); while (reportKeys.length > 50) delete cfg.prepReports[reportKeys.shift()];
            const simKeys = Object.keys(cfg.prepSimReports); while (simKeys.length > 30) delete cfg.prepSimReports[simKeys.shift()];
            await saveCfgDurable();
            progressPaint();
            report(`${end}. ${simulation ? `Bolhas que mudariam: ${simulatedMoves}` : `Salvas: ${saved.length}`}${total ? ' de ' + total : ''}`
                + (skipped ? ` · já salvas (puladas): ${skipped}` : '')
                + (empty.length ? ` · sem balões detectados: ${empty.join(', ')}` : '')
                + (failed.length ? ` · revisar: ${failed.join(', ')}` : ''));
            notifyDone(end, failed.length > 0 || end.startsWith('⚠') || end.startsWith('⏹') || end.startsWith('⏸'));
            if (cfg.prepQueueAuto && (simulation ? end.startsWith('🧪 Simulação concluída') : (end === '✓ Preparo terminou' || end === '⚠ Preparo terminou com pendências'))) PrepQueue.complete(path, failed.length > 0, simulation, simulatedMoves);
        }

        async function retryFailed() {
            const path = location.pathname, r = cfg.prepReports && cfg.prepReports[path];
            if (!r || r.simulated || !r.failed || !r.failed.length) { setStatus('✓ Não há relatório real com páginas pendentes neste capítulo'); return; }
            const done = new Set([...(r.saved || []), ...(r.empty || [])]);
            cfg.prepDone[path] = { total: r.total, pages: [...done] };
            cfg.prep = { path, next: 1, total: r.total, manga: !!cfg.manga, saved: [...(r.saved || [])], empty: [...(r.empty || [])], failed: [...r.failed], undoPages: { ...((cfg.prepUndo[path] && cfg.prepUndo[path].pages) || {}) }, pageTimes: { ...(r.pageTimes || {}) }, pageErrors: { ...(r.pageErrors || {}) } };
            await saveCfgDurable(); paint();
            await start(true, { retry: true });
        }

        async function rollback() {
            const path = location.pathname;
            const partial = cfg.prep && cfg.prep.path === path && cfg.prep.undoPages && Object.keys(cfg.prep.undoPages).length
                ? { total: cfg.prep.total, manga: cfg.prep.manga, pages: cfg.prep.undoPages, partial: true }
                : null;
            const rec = partial || (cfg.prepUndo && cfg.prepUndo[path]);
            if (on) return;
            if (!location.pathname.startsWith('/ler/') || !rec || !rec.pages || !Object.keys(rec.pages).length) { setStatus('⚠ Não há preparo anterior salvo para esta obra'); return; }
            if (BubbleSorter.findModal()) { setStatus('⚠ Feche Arrumar as bolhas antes de voltar'); return; }
            if (running) stop('Leitura parada para restaurar o preparo anterior');
            on = true; runStarted = Date.now(); activePage = 0; runtime = { total: Object.keys(rec.pages).length, done: 0, times: [], simulated: false };
            paint(); freezeBar(); startProgress();
            let errors = [];
            try {
                if (!await waitFor(counter, 5000)) throw new Error('não achei o contador de páginas');
                await setZoom(false);
                setMode(rec.manga ? 'manga' : 'hq');
                const pages = Object.keys(rec.pages).map(Number).sort((a,b)=>a-b);
                for (const page of pages) {
                    check(); activePage = page;
                    await goTo(page, report);
                    const t0 = performance.now();
                    const ok = await restorePage(page, rec.pages[page], detail);
                    runtime.times.push(performance.now()-t0); runtime.done++; progressPaint();
                    if (!ok) errors.push(page);
                    if (page < pages[pages.length-1]) await step(1);
                }
                await setZoom(false); await goTo(1, report); await setZoom(true);
                if (!errors.length) { delete cfg.prepUndo[path]; saveCfg(); }
            } catch (e) { errors.push(activePage || '?'); console.warn('[Ink] voltar preparo:', e); }
            const stillOpen = BubbleSorter.findModal();
            if (stillOpen) { const cancel = modalBtn(stillOpen, /^cancelar$/i); if (cancel) { try { cancel.click(); } catch (e) { } } }
            on = false; if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
            unfreezeBar(); paint();
            const msg = errors.length ? `⚠ Não foi possível restaurar as páginas: ${errors.join(', ')}` : '↶ Preparação anterior restaurada';
            report(msg); notifyDone(msg, errors.length > 0);
        }

        async function resumeToPage(target) {
            if (on || running || !location.pathname.startsWith('/ler/')) return false;
            target = Math.max(1, Math.floor(Number(target) || 1));
            resumingRead = true;
            try {
                if (!await waitFor(counter, 7000)) return false;
                const total = counter().pt;
                target = Math.min(target, total);
                const current = counter().p;
                if (current === target) return true;
                setStatus(`↩ Retomando leitura: página ${current} → ${target}`);
                const restoreZoom = zoomIsOn();
                if (restoreZoom) await setZoom(false);
                await goTo(target, t => setStatus(t));
                if (restoreZoom) await setZoom(true);
                setStatus(`✓ Leitura retomada na página ${target} de ${total}`);
                return true;
            } catch (e) {
                if (e !== STOP) console.warn('[Ink] retomada de leitura:', e);
                setStatus(`⚠ Não consegui retomar automaticamente: ${e.message || e}`);
                return false;
            } finally { resumingRead = false; }
        }

        function stopPrep() { if (on) { on = false; BubbleSorter.halt(); report('⏹ Parando preparo…'); } }
        function startProgress() {
            if (progressTimer) clearInterval(progressTimer);
            progressTimer = setInterval(progressPaint, 500);
        }
        const startExclusive = (...args) => SmartOrganizer.run('chapter', () => start(...args));
        // Atalhos também funcionam durante o preparo; Escape mantém compatibilidade.
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && on) { stopPrep(); return; }
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
            if (e.code === 'KeyK' && on) { e.preventDefault(); stopPrep(); }
            else if (e.code === 'KeyI' && !on) { e.preventDefault(); startExclusive(!!pending() && !(cfg.prepQueueAuto && cfg.prepQueueSim), { simulate: cfg.prepQueueAuto ? !!cfg.prepQueueSim : !!cfg.prepSimMode }); }
            else if (e.code === 'KeyJ' && !on && pending()) { e.preventDefault(); startExclusive(true); }
        }, true);

        return { start: startExclusive, stop: stopPrep, retryFailed: () => SmartOrganizer.run('chapter', () => retryFailed()), rollback: () => SmartOrganizer.run('chapter', () => rollback()), resumeToPage, copyReport, reportText, paint, progressPaint, get on() { return on; } };
    })();

    /* ================================================================== *
     *  6c. FILA DE CAPÍTULOS — prepara capítulos listados em sequência
     * ================================================================== */
    const PrepQueue = (() => {
        let queueTimer = 0;
        const norm = href => { try { const u = new URL(href, location.href); return u.origin === location.origin ? u.pathname : ''; } catch(e) { return ''; } };
        function paint() {
            const box = $('ink-queue-list'), st = $('ink-queue-status');
            if (!box) return;
            box.textContent = '';
            const q = cfg.prepQueue || [];
            if (st) setText(st, `${q.filter(x=>x.status!=='ok').length} pendentes · ${q.length} na fila${cfg.prepQueueAuto ? ' · execução automática ligada' : ''}${cfg.prepQueueAuto && cfg.prepQueueSim ? ' · simulação' : ''}`);
            if (!q.length) { box.textContent = 'Fila vazia'; return; }
            q.slice(0,80).forEach((item, i) => {
                const row = document.createElement('div'); row.className='ia-row';
                const go=document.createElement('button'), del=document.createElement('button');
                go.className=del.className='ia-chip'; go.style.flex='4'; del.style.flex='0 0 42px';
                go.textContent=`${i+1}. ${item.title || item.path}${item.status==='ok'?' ✓':item.status==='review'?' ⚠':item.simulatedAt?' 🧪':''}`;
                go.onclick=()=>{ if (cfg.prep?.path===item.path && cfg.prep.next) { location.href=item.path; return; } location.href=item.path; };
                del.textContent='✕'; del.onclick=()=>{ cfg.prepQueue.splice(i,1); saveCfg(); paint(); };
                row.append(go,del); box.appendChild(row);
            });
        }
        function add(path,title) {
            const p=norm(path); if (!p || !p.startsWith('/ler/')) return false;
            if ((cfg.prepQueue||[]).some(x=>x.path===p)) return false;
            cfg.prepQueue.push({path:p,title:(title||p).trim().slice(0,100),status:'pending',addedAt:Date.now()});
            return true;
        }
        function addCurrent() {
            if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra um capítulo para adicionar à fila'); return; }
            add(location.pathname+location.search, document.title); saveCfg(); paint(); setStatus('＋ Capítulo adicionado à fila');
        }
        function addListed() {
            const links = $$('a[href*="/ler/"],a[href*="/capitulo/"],a[href*="/cap/"],a[href*="/chapter/"]');
            let n=0;
            for (const a of links) { const p=norm(a.href); if (p.startsWith('/ler/') && add(p,txt(a)||a.title||p)) n++; }
            saveCfg(); paint(); setStatus(n ? `＋ ${n} capítulo(s) adicionado(s) à fila` : '⚠ Não achei capítulos listados nesta página');
        }
        function clear() { if (Prep.on) { setStatus('⚠ Pare o preparo antes de limpar a fila'); return; } if (queueTimer) { clearTimeout(queueTimer); queueTimer=0; } cfg.prepQueue=[]; cfg.prepQueueAuto=false; cfg.prepQueueSim=false; saveCfg(); paint(); }
        function pause() { cfg.prepQueueAuto=false; if (queueTimer) { clearTimeout(queueTimer); queueTimer=0; } saveCfg(); paint(); setStatus('⏸ Fila pausada. Os capítulos e o progresso foram mantidos.'); }
        function nextPending() { return (cfg.prepQueue||[]).find(x=>x.status==='pending' || x.status==='review'); }
        function start() {
            if (!cfg.prepQueue || !cfg.prepQueue.length) { setStatus('⚠ A fila está vazia'); return; }
            const current=norm(location.pathname+location.search);
            if (!cfg.prepQueue.some(x=>x.path===current)) addCurrent();
            cfg.prepQueueAuto=true;
            cfg.prepQueueSim=!!cfg.prepSimMode;
            cfg.prepQueue.forEach(x=>{ if(x.status==='review') x.status='pending'; });
            saveCfg(); paint();
            const first=nextPending();
            if (!first) { cfg.prepQueueAuto=false; saveCfg(); paint(); setStatus('✓ Todos os capítulos da fila já foram preparados'); return; }
            if (norm(first.path)!==current) location.href=first.path;
            else if (location.pathname.startsWith('/ler/')) Prep.start(!cfg.prepQueueSim && !!(cfg.prep && cfg.prep.path===location.pathname), { simulate: !!cfg.prepQueueSim });
        }
        function complete(path, hasFailed, simulated = false, moves = 0) {
            const p=norm(path);
            const item=(cfg.prepQueue||[]).find(x=>x.path===p);
            if (item) {
                if (simulated) { item.simulatedAt=Date.now(); item.simulatedMoves=moves|0; }
                else { item.status=hasFailed?'review':'ok'; item.finishedAt=Date.now(); }
            }
            saveCfg(); paint();
            if (!cfg.prepQueueAuto) return;
            // Em simulação a fila avança, mas mantém cada capítulo como pendente para o preparo real.
            const next=(cfg.prepQueue||[]).find(x=>x.status==='pending' && x.path!==p);
            if (next) {
                setStatus(`${simulated?'Simulação':'Fila'}: próximo capítulo — ${next.title}`);
                if (queueTimer) clearTimeout(queueTimer);
                queueTimer=setTimeout(()=>{ queueTimer=0; if(cfg.prepQueueAuto) location.href=next.path; }, 900);
            } else {
                cfg.prepQueueAuto=false; saveCfg(); paint();
                const reviews=(cfg.prepQueue||[]).filter(x=>x.status==='review').length;
                const msg=simulated ? '✓ Simulação da fila concluída. Nenhum capítulo foi salvo; a fila continua disponível para o preparo real.' : `✓ Fila concluída. ${reviews} capítulo(s) precisam de revisão.`;
                setStatus(msg);
            }
        }
        function resumeOnOpen() {
            if (!cfg.prepQueueAuto || !location.pathname.startsWith('/ler/')) return;
            const p=norm(location.pathname+location.search);
            const item=(cfg.prepQueue||[]).find(x=>x.path===p);
            if (!item || item.status==='ok') return;
            setTimeout(()=>{ if(cfg.prepQueueAuto && !Prep.on && location.pathname.startsWith('/ler/')) Prep.start(!cfg.prepQueueSim && !!(cfg.prep && cfg.prep.path===location.pathname), { simulate: !!cfg.prepQueueSim }); }, 2200);
        }
        return { paint, addCurrent, addListed, clear, pause, start, complete, resumeOnOpen };
    })();

    /* ================================================================== *
     *  7. ORDER BAR — Ordenar Capítulos (na página da obra)
     * ================================================================== */
    const OrderBar = (() => {
        const KEY = 'ink_ord_cfg';
        const CAP_LINK = 'a[href*="/ler/"],a[href*="/capitulo/"],a[href*="/cap/"],a[href*="/chapter/"]';
        const RX_NUM = /(?:capitulo|cap|ch|chapter|ler|ep)[\-\/]?(\d+(?:[.,]\d+)?)/i;
        const state = { mode: 'asc', dir: cfg.manga ? 'manga' : 'west', orig: new WeakMap() };
        try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); if (j.mode) state.mode = j.mode; } catch (e) { }

        const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ mode: state.mode })); } catch (e) { } };
        const status = t => { const el = $('ink-order-status'); if (el && el.textContent !== t) el.textContent = t; };

        function findContainer() {
            const links = $$(CAP_LINK);
            if (links.length < 2) return null;
            const counts = new Map();
            links.forEach(a => { if (a.parentElement) counts.set(a.parentElement, (counts.get(a.parentElement) || 0) + 1); });
            let best = null, max = 1;
            counts.forEach((n, p) => { if (n > max) { max = n; best = p; } });
            return best;
        }

        function chapterNum(href) {
            try {
                const u = new URL(href, location.href);
                const m = RX_NUM.exec(u.pathname + u.search);
                if (m) return parseFloat(m[1].replace(',', '.'));
                const nums = (u.pathname + u.search).match(/\d+(?:[.,]\d+)?/g);
                if (nums) return parseFloat(nums[nums.length - 1].replace(',', '.'));
            } catch (e) { }
            return 0;
        }

        function collectItems(box) {
            const links = $$(CAP_LINK, box);
            const out = [], seen = new Set();
            links.forEach(a => {
                let item = a;
                for (let i = 0; i < 5; i++) {
                    if (!item.parentElement || item.parentElement === box || item.parentElement === document.body) break;
                    item = item.parentElement;
                    if ($$(CAP_LINK, item).length > 1) { item = item.firstElementChild || a; break; }
                }
                if (seen.has(item)) return;
                seen.add(item);
                out.push({ el: item, num: chapterNum(a.getAttribute('href') || ''), href: (a.getAttribute('href') || '').split('?')[0] });
            });
            return out;
        }

        const modeLabel = () => ({ asc: 'Crescente', desc: 'Decrescente', orig: 'Original' }[state.mode] || 'Ordenar');
        const dirLabel = () => state.dir === 'manga' ? 'Mangá' : 'Ocidental';

        function apply() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const items = collectItems(box);
            if (!items.length) { status('⚠ Lista vazia'); return false; }
            if (!state.orig.has(box)) state.orig.set(box, items.map(x => x.el));

            const sorted = items.slice();
            if (state.mode === 'asc') sorted.sort((a, b) => a.num - b.num);
            else if (state.mode === 'desc') sorted.sort((a, b) => b.num - a.num);
            else { const o = state.orig.get(box); sorted.sort((a, b) => o.indexOf(a.el) - o.indexOf(b.el)); }

            const frag = document.createDocumentFragment();
            sorted.forEach(it => frag.appendChild(it.el));
            box.appendChild(frag);

            if (state.dir === 'manga') { box.style.direction = 'rtl'; box.style.flexDirection = 'row-reverse'; }
            else { box.style.direction = ''; box.style.flexDirection = ''; }

            status(`✓ ${modeLabel()} · ${dirLabel()}`);
            paint();
            return true;
        }

        function clean() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const items = collectItems(box);
            const seen = new Set();
            let removed = 0;
            for (const it of items) {
                const k = it.href.replace(/\/$/, '');
                if (seen.has(k)) { it.el.remove(); removed++; } else seen.add(k);
            }
            status(`✓ ${removed} duplicata(s) removida(s)`);
            return true;
        }

        function reset() {
            const box = findContainer();
            if (!box) { status('⚠ Lista não encontrada'); return false; }
            const o = state.orig.get(box);
            if (!o || !o.length) { status('⚠ Sem ordem salva'); return false; }
            for (const el of o) { try { el.isConnected && box.appendChild(el); } catch (e) { } }
            box.style.direction = ''; box.style.flexDirection = '';
            state.mode = 'orig';
            save();
            status('✓ Ordem original restaurada');
            paint();
            return true;
        }

        function cycleMode() {
            state.mode = state.mode === 'asc' ? 'desc' : state.mode === 'desc' ? 'orig' : 'asc';
            save(); apply();
        }

        function paint() {
            const bar = $('ink-order');
            if (!bar) return;
            const pb = bar.querySelector('[data-ord="sort"] span');
            if (pb) pb.textContent = modeLabel();
            bar.querySelectorAll('[data-dir]').forEach(b => b.classList.toggle('on', b.dataset.dir === state.dir));
        }

        // chamado pelo chip "Mangá" do painel
        function sync() {
            state.dir = cfg.manga ? 'manga' : 'west';
            if ($('ink-order')) apply();
        }

        let lastBuildPath = '', lastBuildAt = 0;
        function build() {
            if (SAFE || $('ink-order')) return;
            // A lista pode carregar depois da navegação, mas não precisa ser varrida a cada 1,5 s.
            const path = location.pathname, now = Date.now();
            if (path === lastBuildPath && now - lastBuildAt < 1800) return;
            lastBuildPath = path; lastBuildAt = now;
            // NÃO monta na tela de leitura: lá os links /ler/ são o carrossel "Próximas leituras"
            if (path.startsWith('/ler/')) return;
            if (!RX_OBRA.test(location.pathname)) return;
            const box = findContainer();
            if (!box || collectItems(box).length < 2) return;

            state.dir = cfg.manga ? 'manga' : 'west';
            const bar = document.createElement('div');
            bar.id = 'ink-order';
            bar.innerHTML = `
                <button class="io-pill" data-ord="sort" title="Alternar ordem">${ICO.sort}<span>Ordenar</span></button>
                <button class="io-pill" data-ord="clean" title="Remover duplicatas">${ICO.clean}<span>Limpar</span></button>
                <button class="io-pill" data-ord="reset" title="Ordem original">${ICO.reset}<span>Zerar</span></button>
                <div class="io-seg">
                    <button data-dir="west">Ocidental</button>
                    <button data-dir="manga">Mangá</button>
                </div>`;
            const st = document.createElement('div');
            st.id = 'ink-order-status';

            const parent = box.parentElement || document.body;
            parent.insertBefore(bar, box);
            parent.insertBefore(st, box);

            bar.querySelector('[data-ord="sort"]').onclick = cycleMode;
            bar.querySelector('[data-ord="clean"]').onclick = clean;
            bar.querySelector('[data-ord="reset"]').onclick = reset;
            bar.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => {
                state.dir = b.dataset.dir;
                cfg.manga = state.dir === 'manga'; saveCfg(); workSave(); refreshPanel();
                apply();
            });

            paint();
            if (state.mode !== 'orig' || state.dir !== 'west') apply();
        }

        return { build, apply, paint, sync };
    })();

    /* ================================================================== *
     *  8. READER LOOP (Motor)
     * ================================================================== */
    let running = false, runId = 0, lastUser = 0;
    const alive = id => running && id === runId;

    // Interagir com os controles do Ink não deve pausar o leitor.
    // Isso inclui toques, arrastes e rolagens dentro do painel (inclusive seus filhos).
    const INK_UI_ACTIVITY_IGNORE = '#ink-panel,#ink-news,#ink-eye-el,#ink-dbg,#ink-auto-row';
    function isInkUiActivity(e) {
        if (!e) return false;
        let path = [];
        try {
            if (typeof e.composedPath === 'function') path = e.composedPath();
        } catch (x) { }
        if (!path.length) {
            let node = e.target;
            while (node) {
                path.push(node);
                node = node.parentNode || node.host || null;
            }
        }
        for (const node of path) {
            if (!node || node.nodeType !== 1 || typeof node.matches !== 'function') continue;
            try { if (node.matches(INK_UI_ACTIVITY_IGNORE)) return true; } catch (x) { }
        }
        return false;
    }

    const noteUserActivity = e => {
        if (e && e.isTrusted === false) return; // ignora eventos sintéticos do próprio leitor
        if (isInkUiActivity(e)) return;         // painel e controles do Ink não contam como toque na página
        lastUser = Date.now();
    };
    document.addEventListener('pointerdown', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('pointermove', e => {
        if (e && e.isTrusted !== false && (e.buttons || e.pointerType === 'touch')) noteUserActivity(e);
    }, { capture: true, passive: true });
    document.addEventListener('touchstart', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('touchmove', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('wheel', noteUserActivity, { capture: true, passive: true });
    document.addEventListener('keydown', noteUserActivity, true);

    const prog = s => s.b != null ? s.p * 100000 + s.b : (s.pg != null ? s.pg : (s.pct != null ? s.pct : null));

    async function waitChange(before, id, maxMs) {
        const t0 = performance.now(), p0 = prog(before);
        while (performance.now() - t0 < maxMs) {
            await sleep(isPerf() ? 70 : 40);
            if (!alive(id)) return false;
            const s = readState(), pn = prog(s);
            if (p0 != null && pn != null) {
                if (pn > p0) { _frozen = 0; return true; }
                if (s.cam !== before.cam && performance.now() - t0 > 450) {
                    if (++_frozen >= 2) {
                        [_cache.ctr, _cache.pg, _cache.pct].forEach(e => { if (e) _bad.add(e); });
                        _cache.ctr = _cache.pg = _cache.pct = null; _cache.t = 0; _frozen = 0;
                    }
                    return true;
                }
            } else if (s.sig !== before.sig) return true;
        }
        return false;
    }

    async function advancePage(before, onlyLearned, id) {
        const names = Object.keys(METHODS).filter(n => cfg.manga ? !WEST.includes(n) : !MANGA.includes(n));
        const learned = cfg.manga ? cfg.methodM : cfg.method;
        const has = learned && names.includes(learned);
        const list = has ? (onlyLearned ? [learned] : [learned, ...names.filter(n => n !== learned)]) : names;
        for (const name of list) {
            if (!alive(id)) return false;
            try { if (!METHODS[name]()) continue; } catch (e) { continue; }
            const ok = await waitChange(before, id, has && name === learned ? 1100 : 650);
            if (ok) {
                const k = cfg.manga ? 'methodM' : 'method';
                if (cfg[k] !== name) { cfg[k] = name; saveCfg(); }
                return true;
            }
        }
        return false;
    }

    async function settle(id) {
        const maxIt = isPerf() ? 6 : 12;
        const step = isPerf() ? 70 : 50;
        let prev = camSig(), same = 0;
        for (let i = 0; i < maxIt && alive(id); i++) {
            await sleep(step);
            const c = camSig();
            if (c === prev) { if (++same >= 2) return; } else { same = 0; prev = c; }
        }
    }

    // 4.20.41: o leitor oficial usa 8 s como espera padrão no registro normal.
    // Mantemos 10 s por página para dar margem ao registro nativo do Ink.
    // O tempo vale tanto para o leitor por páginas quanto para a rolagem contínua.
    const SAFE_PAGE_DWELL_MS = 10000;
    const effSpeed = () => 1;
    function dwellFor(st) { return SAFE_PAGE_DWELL_MS; }
    const userIdle = () => Date.now() - lastUser > 1800;
    const paused = () => document.hidden || BubbleSorter.isOpen || !userIdle();

    async function humanWait(ms, st, id) {
        let left = ms, last = performance.now(), ui = 0;
        const uiEvery = isPerf() ? 600 : 250;
        while (alive(id) && left > 0) {
            await sleep(Math.min(isPerf() ? 160 : 120, Math.max(20, left)));
            const now = performance.now(), dt = now - last; last = now;
            if (paused()) { setStatus('⏸ Em pausa…'); continue; }
            left -= dt;
            if (now - ui > uiEvery) { ui = now; setStatus(`📖 ${stateLabel(st)} · próximo em ${Math.max(0, left / 1000).toFixed(1)}s`); }
        }
    }

    const visited = new Set();
    const pathOf = h => { try { return new URL(h, location.href).pathname; } catch (e) { return ''; } };
    const normNextText = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const RX_END_BTN = /^(?:proxima\s+em\s+\d+\s*(?:s|seg(?:undo)?s?)|proximo\s+capitulo|next\s+chapter|chapter\s+next)$/i;
    const RX_NEXT_LABEL = /(?:proximo\s+capitulo|proxima\s+leitura|ler\s+a\s+proxima(?:\s+leitura)?|next\s+chapter|chapter\s+next)/i;
    let endBtnCache = null, endBtnScanAt = 0, endBtnScanPath = '';

    function findEndBtn() {
        const path = location.pathname;
        if (path !== endBtnScanPath) {
            endBtnScanPath = path;
            endBtnScanAt = 0;
            endBtnCache = null;
        }
        const now = performance.now();
        if (now - endBtnScanAt < 180) return endBtnCache && endBtnCache.isConnected ? endBtnCache : null;
        endBtnScanAt = now;
        endBtnCache = null;
        const mine = $('ink-panel');
        const visible = el => {
            if (!el || (mine && mine.contains(el)) || el.disabled || el.hidden || el.getAttribute('aria-disabled') === 'true') return false;
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0)) return false;
            for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
                const cs = getComputedStyle(p);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false;
            }
            return true;
        };
        for (const el of $$('button,a,[role=button],input[type=button],input[type=submit]')) {
            const t = normNextText([el.textContent || '', el.getAttribute('aria-label') || '', el.title || '', el.getAttribute('data-testid') || ''].join(' '));
            if (t.length < 120 && (RX_END_BTN.test(t) || RX_NEXT_LABEL.test(t)) && visible(el)) { endBtnCache = el; break; }
        }
        // Alguns layouts do Ink usam um botão de ícone com rel/aria indicando o próximo.
        if (!endBtnCache) {
            const el = document.querySelector('a[rel="next"],button[rel="next"],[aria-label*="next" i],[title*="next" i],[aria-label*="próxim" i],[title*="próxim" i]');
            if (visible(el)) endBtnCache = el;
        }
        return endBtnCache;
    }

    // A tela "HQ FINALIZADA" é uma página de detalhes/review, não uma página do leitor.
    // O próprio título basta para encerrar a rolagem: comentários e recomendações nunca
    // devem ser tratados como páginas do quadrinho. O botão "Ler a próxima" é procurado
    // separadamente e só é usado quando Auto-próx está ligado.
    function isFinishedWorkLanding() {
        // 4.20.42: só olha elementos do SITE. Antes lia o texto da página inteira, e o próprio
        // painel do Ink escreve "✓ HQ finalizada…" no status, o que travava o início da leitura seguinte.
        try {
            for (const el of document.querySelectorAll('.pre-read__kicker,.reader-celebrate__label')) {
                if (el.closest && el.closest('#ink-panel,#ink-news,#ink-order,#ink-dbg')) continue;
                if (/^\s*(?:HQ\s+FINALIZADA|VOLUME\s+FINALIZADO)\s*$/i.test(el.textContent || '')) return true;
            }
        } catch (e) { }
        return false;
    }

    function findNextEl() {
        const eb = findEndBtn();
        if (eb) return eb;
        const mine = $('ink-panel');
        const ok = el => {
            if (!el || (mine && mine.contains(el)) || el.hidden || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
            const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return false;
            for (let p = el; p && p.nodeType === 1; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) <= 0.01) return false; }
            return true;
        };
        const usable = a => { const p = pathOf(a.getAttribute('href') || ''); return p && p !== location.pathname && !visited.has(p); };
        const selectors = 'a,button,[role=button],input[type=button],input[type=submit]';
        for (const el of $$(selectors)) {
            const t = normNextText((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.title || '') + ' ' + (el.getAttribute('data-testid') || ''));
            if (t.length < 120 && RX_NEXT_LABEL.test(t) && ok(el)) return el;
        }
        // Links de capítulo em sequência: rel=next ou URL de leitura diferente da atual.
        for (const el of $$('a[rel="next"],a[href*="/ler/"],a[href*="capitulo" i],a[href*="chapter" i]')) {
            const label = normNextText([el.textContent || '', el.title || '', el.getAttribute('aria-label') || ''].join(' '));
            if (ok(el) && usable(el) && (el.getAttribute('rel') === 'next' || RX_NEXT_LABEL.test(label))) return el;
        }
        let head = null;
        for (const n of $$('div,span,p,h1,h2,h3,h4,section')) {
            if (n.childElementCount > 2) continue;
            if (/^\s*proximas?\s+leituras?\s*$/i.test(normNextText(n.textContent || ''))) { head = n; break; }
        }
        if (!head) return null;
        let box = head.parentElement;
        for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
            const link = $$('a[href*="/ler/"]', box).find(a => ok(a) && usable(a));
            if (link) return link;
            const img = $$('img', box).find(ok);
            if (img) return img.closest('a,button,[role=button]') || img;
        }
        return null;
    }

    // Navegação de capítulo em uma única rotina: evita cliques duplicados e só
    // confirma a troca quando a rota realmente muda para outro capítulo de leitura.
    let chapterNavBusy = false;
    const routeKey = () => location.pathname + location.search;
    const isUsableNext = el => {
        if (!el || !el.isConnected || el.disabled || el.hidden || el.getAttribute('aria-disabled') === 'true') return false;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return false;
        for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) <= 0.01) return false;
        }
        return true;
    };
    async function waitForRouteChange(from, id, ms) {
        const t0 = performance.now();
        while (alive(id) && performance.now() - t0 < ms) {
            await sleep(160);
            const now = routeKey();
            if (now !== from && location.pathname.startsWith('/ler/')) return true;
        }
        return false;
    }
    async function nextChapter(id, pre) {
        if (chapterNavBusy || !alive(id)) return false;
        chapterNavBusy = true;
        const from = routeKey(), fromPath = location.pathname;
        visited.add(fromPath);
        try {
            await sleep(350);
            if (!alive(id) || routeKey() !== from) return false;
            let el = pre && isUsableNext(pre) ? pre : findNextEl();
            if (!isUsableNext(el)) { console.info('[Ink] próximo capítulo não encontrado/visível'); return false; }
            try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { }
            // Primeiro tenta o clique DOM normal; não dispara clique de coordenadas
            // se o site já iniciou a navegação ou removeu o botão.
            try { el.click(); } catch (e) { logErr('nextChapter.click', e); }
            if (await waitForRouteChange(from, id, 2800)) {
                if (visited.has(location.pathname)) return false;
                await waitForReaderReady(id, 8000);
                if (!alive(id)) return false;
                sleepChapter();
                return true;
            }
            if (!alive(id) || routeKey() !== from || !isUsableNext(el)) return false;
            const r = el.getBoundingClientRect();
            // Fallback de toque usado no Android; só após confirmar que o DOM
            // continua na mesma rota e que o alvo ainda está disponível.
            clickAt(r.left + r.width / 2, r.top + r.height / 2);
            if (!(await waitForRouteChange(from, id, 5000))) return false;
            if (visited.has(location.pathname)) return false;
            await waitForReaderReady(id, 8000);
            if (!alive(id)) return false;
            sleepChapter();
            return true;
        } finally {
            chapterNavBusy = false;
        }
    }
    async function waitForReaderReady(id, ms) {
        const t0 = performance.now();
        let seen = false;
        while (alive(id) && performance.now() - t0 < ms) {
            await sleep(180);
            const st = readState();
            if (st.b != null || st.pg != null || st.pct != null) { seen = true; break; }
        }
        if (seen) await sleep(450);
        return seen;
    }

    let smoothOff = false, smoothRetryAt = 0;
    function scrollerEl() {
        let e = siteAt(innerWidth / 2, innerHeight * 0.45);
        while (e && e !== document.body && e !== document.documentElement) {
            let oy = ''; try { oy = getComputedStyle(e).overflowY; } catch (x) { }
            if (/(auto|scroll)/.test(oy) && e.scrollHeight > e.clientHeight + 40) return e;
            e = e.parentElement;
        }
        const se = document.scrollingElement || document.documentElement;
        return se.scrollHeight > innerHeight + 40 ? se : null;
    }
    const isRoot = el => el === (document.scrollingElement || document.documentElement);
    const atBottom = el => el.scrollTop + (isRoot(el) ? innerHeight : el.clientHeight) >= el.scrollHeight - 4;

    function moveSig() {
        let list; try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { return ''; }
        const out = [];
        for (const e of list) {
            if (e === document.documentElement || e === document.body || e.closest('#ink-panel,#ink-eye-el')) continue;
            const r = e.getBoundingClientRect();
            let tf = ''; try { tf = getComputedStyle(e).transform; } catch (x) { }
            out.push(`${r.top | 0},${r.height | 0},${tf}`);
            if (out.length >= 4) break;
        }
        return out.join(';') + `|${scrollY | 0}`;
    }

    function wheelAt(dy) {
        const r = stageRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const t = siteAt(x, y) || document.body;
        t.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window }));
    }


    // Identifica a página realmente visível no modo de rolagem.
    // Primeiro usa o elemento/imagem sob o centro da leitura (o Ink usa
    // .reader-scroll__page[data-page]); só recorre ao contador textual quando
    // não existe uma imagem identificável. Assim, contador atrasado não faz
    // duas imagens diferentes compartilharem o mesmo período de espera.
    function scrollPageToken(st, el, mode) {
        let list = [];
        try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { }
        const own = '#ink-panel,#ink-eye-el,#ink-news,#ink-order,#ink-dbg,#ink-auto-row';
        for (const hit of list) {
            if (!hit || hit === document.body || hit === document.documentElement) continue;
            if (hit.closest && hit.closest(own)) continue;

            // O leitor contínuo oficial marca cada página como .reader-scroll__page
            // e mantém o índice em data-page. Use também a origem da imagem como
            // segunda chave para cobrir leitores/layouts sem índice no DOM.
            let page = null;
            try { page = hit.closest && hit.closest('.reader-scroll__page,.comic-page,[data-page-number],[data-current-page]'); } catch (e) { }
            if (page && !(page.closest && page.closest(own))) {
                const media = page.querySelector && page.querySelector('img,canvas');
                const tag = media ? String(media.tagName || '').toUpperCase() : '';
                const src = tag === 'IMG' ? (media.currentSrc || media.src || '') : '';
                const dataPage = page.getAttribute('data-page') || page.getAttribute('data-page-number') || page.getAttribute('data-current-page') || '';
                if (dataPage || src || media) return `pagina-visivel:${dataPage}:${src.slice(-220)}:${tag}`;
            }

            for (let n = hit; n && n !== document.body; n = n.parentElement) {
                const tag = String(n.tagName || '').toUpperCase();
                if (tag !== 'IMG' && tag !== 'CANVAS' && !n.matches('.comic-page,[data-page-number],[data-current-page]')) continue;
                const r = n.getBoundingClientRect();
                if (r.width < Math.max(180, innerWidth * 0.25) || r.height < Math.max(180, innerHeight * 0.20)) continue;
                const src = tag === 'IMG' ? (n.currentSrc || n.src || '') : '';
                const dataPage = n.getAttribute('data-page-number') || n.getAttribute('data-current-page') || '';
                return `midia:${tag}:${dataPage}:${src.slice(-220)}`;
            }
        }
        if (st && st.pg != null) return `pagina:${st.pg}/${st.pgt || ''}`;
        if (st && st.pct != null) return `progresso:${st.pct}`;
        const top = mode === 'scroll' && el
            ? (isRoot(el) ? (window.scrollY || el.scrollTop || 0) : el.scrollTop)
            : (window.scrollY || 0);
        const stride = Math.max(320, innerHeight * 0.85);
        return `trecho:${Math.floor(top / stride)}`;
    }

    async function smoothRun(id) {
        if (cfg.voice) return 'cont';
        if (readState().b != null) return 'none';
        let el = scrollerEl(), mode = el ? 'scroll' : 'wheel';
        let pos = el ? el.scrollTop : 0, last = performance.now(), ramp = 0, lastUi = 0, bottomSince = 0, lastH = el ? el.scrollHeight : 0;
        let wacc = 0, sig0 = moveSig(), lastMove = performance.now(), lastMoveCheck = lastMove, triedWheel = !el;
        let pageToken = scrollPageToken(readState(), el, mode);
        let pageDwellLeft = SAFE_PAGE_DWELL_MS;
        while (alive(id)) {
            await new Promise(r => requestAnimationFrame(r));
            if (!alive(id)) return 'cont';
            const now = performance.now(), dt = Math.min(100, now - last); last = now;
            if (cfg.voice) return 'cont';
            if (paused()) {
                ramp = 0;
                if (el && mode === 'scroll') pos = el.scrollTop;
                lastMove = now;
                if (now - lastMoveCheck >= 100) { sig0 = moveSig(); lastMoveCheck = now; }
                if (now - lastUi > 400) { lastUi = now; setStatus('⏸ Em pausa…'); }
                continue;
            }
            const currentState = readState();
            const currentPageToken = scrollPageToken(currentState, el, mode);
            if (currentPageToken !== pageToken) {
                pageToken = currentPageToken;
                pageDwellLeft = SAFE_PAGE_DWELL_MS;
                ramp = 0;
                if (el && mode === 'scroll') pos = el.scrollTop;
                wacc = 0;
                lastMove = now;
                if (now - lastUi > 200) { lastUi = now; setStatus(`📖 ${stateLabel(currentState)} · próximo em ${(SAFE_PAGE_DWELL_MS / 1000).toFixed(1)}s`); }
                continue;
            }
            if (pageDwellLeft > 0) {
                pageDwellLeft = Math.max(0, pageDwellLeft - dt);
                if (now - lastUi > 250) {
                    lastUi = now;
                    setStatus(`📖 ${stateLabel(currentState)} · próximo em ${(pageDwellLeft / 1000).toFixed(1)}s`);
                }
                continue;
            }
            if (cfg.auto && findEndBtn()) return 'cont';
            ramp = Math.min(1, ramp + dt / 700);
            const pxs = innerHeight * 0.15 * effSpeed() * (0.25 + 0.75 * ramp);
            const step = pxs * dt / 1000; // 1x fixo: sem aceleração/reversão aleatória do modo Ansiedade
            if (mode === 'scroll') {
                if (!el.isConnected) { el = scrollerEl(); if (!el) { mode = 'wheel'; continue; } pos = el.scrollTop; }
                if (Math.abs(el.scrollTop - pos) > 3) pos = el.scrollTop;
                pos = Math.max(0, pos + step); el.scrollTop = pos;
                if (el.scrollTop < pos - 2) pos = el.scrollTop;
            } else {
                wacc += step;
                if (Math.abs(wacc) >= 3) { wheelAt(wacc); wacc = 0; }
            }
            if (now - lastMoveCheck >= 100) {
                lastMoveCheck = now;
                const sg = moveSig();
                if (sg !== sig0) { sig0 = sg; lastMove = now; }
            }
            if (now - lastMove > 1600) {
                const s = readState();
                if (nearEnd(s) || (mode === 'scroll' && atBottom(el))) {
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                    continue;
                }
                if (mode === 'scroll' && !triedWheel) { triedWheel = true; mode = 'wheel'; lastMove = now; wacc = 0; continue; }
                smoothOff = true;
                smoothRetryAt = Date.now() + 12000; // tenta de novo: o leitor pode terminar de carregar depois
                return 'none';
            } else bottomSince = 0;
            if (mode === 'scroll') {
                if (atBottom(el)) {
                    if (el.scrollHeight !== lastH) { lastH = el.scrollHeight; bottomSince = 0; continue; }
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                } else bottomSince = 0;
                lastH = el.scrollHeight;
            }
            if (now - lastUi > 500) { lastUi = now; setStatus(`📖 ${stateLabel(readState())} · rolando em ritmo fixo (1×)`); }
        }
        return 'cont';
    }

    async function mainLoop() {
        const finishedLandingAtStart = isFinishedWorkLanding();
        const nextAtStart = finishedLandingAtStart && cfg.auto ? findEndBtn() : null;
        if (finishedLandingAtStart && !cfg.auto) {
            setStatus('✓ HQ finalizada. Ative Auto-próx para abrir a próxima leitura, ou entre manualmente em outro capítulo.');
            return;
        }
        if (!isInkReaderRoute() && !(finishedLandingAtStart && cfg.auto && nextAtStart)) {
            setStatus(finishedLandingAtStart
                ? '✓ HQ finalizada. Não encontrei o botão “Ler a próxima”.'
                : '⚠ Abra uma HQ e entre no leitor antes de iniciar a leitura automática.');
            return;
        }
        const id = ++runId;
        // Iniciar a leitura é uma ação explícita do usuário; não herda uma pausa
        // causada pelo evento de toque/atalho que acionou este próprio comando.
        lastUser = 0;
        running = true;
        smoothOff = false; // uma falha anterior não pode desativar a rolagem nas próximas leituras
        smoothRetryAt = 0;
        let activePath = location.pathname + location.search;
        refreshPanel(); keepAwake(true); sleepArm(); kaStart();
        let stuck = 0, endFails = 0;
        visited.clear();
        try {
            while (alive(id)) {
                const currentPath = location.pathname + location.search;
                if (currentPath !== activePath) {
                    activePath = currentPath;
                    smoothOff = false; // tenta novamente no capítulo recém-aberto
                    smoothRetryAt = 0;
                    stuck = 0;
                    endFails = 0;
                }
                if (smoothOff && smoothRetryAt && Date.now() >= smoothRetryAt) smoothOff = false;
                // Quando o Ink substitui o leitor pela tela "HQ FINALIZADA",
                // encerra a leitura do capítulo ou usa o botão explícito "Ler a próxima".
                // Nunca continua rolando a caixa de comentário nem recomendações.
                if (isFinishedWorkLanding()) {
                    const next = cfg.auto ? findEndBtn() : null;
                    if (cfg.auto && next) {
                        setStatus('✓ HQ finalizada. Abrindo a próxima leitura…');
                        if (await nextChapter(id, next)) { stuck = 0; endFails = 0; continue; }
                        if (!alive(id)) break;
                        finish('✓ HQ finalizada. O botão “Ler a próxima” não respondeu.');
                        return;
                    }
                    finish(cfg.auto
                        ? '✓ HQ finalizada. Não encontrei o botão “Ler a próxima”.'
                        : '✓ HQ finalizada. Ative Auto-próx para abrir a próxima leitura.');
                    return;
                }
                if (cfg.auto) {
                    const eb = findEndBtn();
                    if (eb) {
                        setStatus('✓ Fim do capítulo. Próximo…');
                        if (await nextChapter(id, eb)) { stuck = 0; endFails = 0; continue; }
                        if (!alive(id)) break;
                        if (++endFails >= 3) { finish('✓ Fim, mas "Próxima" não respondeu.'); return; }
                        await sleep(1000); continue;
                    }
                }
                if (!cfg.voice && !smoothOff) {
                    const r = await smoothRun(id);
                    if (!alive(id)) break;
                    if (r === 'cont') continue;
                    if (r === 'end') {
                        for (let i = 0; i < 15 && alive(id) && !(cfg.auto && findEndBtn()); i++) await sleep(200);
                        if (!alive(id)) break;
                        if (cfg.auto && findEndBtn()) continue;
                        if (cfg.auto) {
                            setStatus('✓ Fim. Próximo…');
                            if (await nextChapter(id)) { stuck = 0; continue; }
                            if (!alive(id)) break;
                            finish('✓ Fim, mas próximo cap. não encontrado.'); return;
                        }
                        finish('✓ Chegou ao fim.'); return;
                    }
                }
                const st = readState();
                if (cfg.voice) await narrate(st, id);
                else await humanWait(dwellFor(st), st, id);
                if (!alive(id)) break;
                if (cfg.auto && findEndBtn()) continue;
                await settle(id);
                if (!alive(id)) break;
                await sleep(rnd(30, 140));
                const before = readState();
                const end = nearEnd(before);
                const ok = await advancePage(before, end, id);
                if (!alive(id)) break;
                if (ok) { stuck = 0; continue; }
                if (end) {
                    await sleep(900);
                    if (alive(id) && await advancePage(readState(), true, id)) { stuck = 0; continue; }
                    if (!alive(id)) break;
                    if (cfg.auto) {
                        setStatus('✓ Fim. Próximo…');
                        if (await nextChapter(id)) { stuck = 0; continue; }
                        if (!alive(id)) break;
                        finish('✓ Fim, mas próximo cap. não encontrado.'); return;
                    }
                    finish('✓ Chegou ao fim.'); return;
                }
                // Evita encerrar a leitura por 3 falhas seguidas de detecção/avanço
                // (contadores do Ink podem sumir ou atualizar com atraso no Android).
                // A cada 3 falhas, invalida os caches e tenta novamente; só encerra
                // após uma sequência longa sem qualquer sinal de progresso.
                if (++stuck === 3) {
                    _cache.ctr = _cache.pg = _cache.pct = null;
                    _cache.t = 0;
                    setStatus('↻ Avanço não confirmado. Rechecando o leitor e tentando novamente…');
                }
                if (stuck >= 10) { finish('Não consegui avançar após várias tentativas.'); return; }
            }
        } catch (e) {
            logErr('mainLoop', e);
            finish('⚠ Erro interno na leitura (veja o console: [Ink])');
        } finally {
            if (id === runId) { running = false; refreshPanel(); keepAwake(false); kaStop(); }
        }
    }

    const finish = msg => { running = false; runId++; cancelSpeech(); musDuck(false); setStatus(msg); refreshPanel(); keepAwake(false); kaStop(); };
    const stop = msg => { if (!running) return; running = false; runId++; cancelSpeech(); musDuck(false); setStatus(msg || 'Parado.'); refreshPanel(); keepAwake(false); kaStop(); };

    let wakeLock = null, wakeLockPromise = null, wakeLockWanted = false;
    async function keepAwake(on) {
        wakeLockWanted = !!on;
        if (!on) {
            const current = wakeLock; wakeLock = null;
            if (current) { try { await current.release(); } catch (e) { } }
            return;
        }
        if (!navigator.wakeLock || document.hidden || wakeLock || wakeLockPromise) return;
        const request = navigator.wakeLock.request('screen');
        wakeLockPromise = request;
        try {
            const lock = await request;
            if (wakeLockPromise === request) wakeLockPromise = null;
            // Uma solicitação pendente pode terminar depois de parar; só conserva o bloqueio
            // se a leitura ainda estiver ativa (inclusive se uma nova leitura já tiver começado).
            if (!wakeLockWanted || !running || document.hidden) {
                try { await lock.release(); } catch (e) { }
                return;
            }
            wakeLock = lock;
            lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
        } catch (e) {
            if (wakeLockPromise === request) wakeLockPromise = null;
        }
    }
    document.addEventListener('visibilitychange', () => { if (running && !document.hidden) keepAwake(true); });

    /* ================================================================== *
     *  9. VOZ / TTS
     * ================================================================== */
    const TTS = window.speechSynthesis || null;
    let voices = [];
    const loadVoices = () => { try { voices = TTS ? TTS.getVoices() : []; } catch (e) { voices = []; } };
    if (TTS) { loadVoices(); try { TTS.addEventListener('voiceschanged', () => { loadVoices(); fillVoices(); }); } catch (e) { } }

    const VRATES = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.7, 2];
    const isNatural = v => /natural|neural|online/i.test(v.name);
    // vozes do idioma escolhido no OCR (pt / en / ja)
    function ptVoices() {
        const vl = curLang().vl;
        const all = voices.filter(v => new RegExp('^' + vl + '([-_]|$)', 'i').test(v.lang));
        const pref = vl === 'pt' ? all.filter(v => /^pt[-_]BR$/i.test(v.lang)) : (vl === 'en' ? all.filter(v => /^en[-_]US$/i.test(v.lang)) : []);
        return (pref.length ? pref : all).slice().sort((a, b) => isNatural(b) - isNatural(a));
    }
    const currentVoice = () => { const l = ptVoices(); return l.find(v => v.name === cfg.vname) || l[0] || null; };
    const ttsLang = () => ({ pt: 'pt-BR', en: 'en-US', ja: 'ja-JP' }[curLang().vl] || 'pt-BR');

    function mkUtt(text) {
        const u = new SpeechSynthesisUtterance(text);
        const v = currentVoice();
        if (v) { u.voice = v; u.lang = v.lang; } else u.lang = ttsLang();
        u.rate = cfg.vrate || 1; u.pitch = 1;
        return u;
    }
    function chunk(t) {
        const out = []; let cur = '';
        for (const x of t.split(/(?<=[.!?…。！？])\s*/)) {
            if (!x) continue;
            if (cur && (cur + ' ' + x).length > 200) { out.push(cur); cur = x; }
            else cur = cur ? cur + ' ' + x : x;
        }
        if (cur) out.push(cur);
        return out;
    }
    // dicionário de pronúncia: uma regra por linha, no formato palavra=como falar
    function applyDict(text) {
        const map = new Map();
        for (const line of String(cfg.dict || '').split('\n')) {
            const i = line.indexOf('=');
            const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
            if (i > 0 && k && v) map.set(k.toLowerCase(), v);
        }
        if (!map.size) return text;
        const alt = [...map.keys()].sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu'), m => map.get(m.toLowerCase()) || m);
    }
    let lastSpoken = '';
    function repeatLine() {
        if (!TTS || !lastSpoken) { setStatus('Ainda não há fala para repetir'); return; }
        if (running) stop('🔁 Leitura pausada para repetir a fala');
        cancelSpeech();
        for (const p of chunk(applyDict(lastSpoken))) { try { TTS.speak(mkUtt(p)); } catch (e) { } }
    }
    async function speak(text, id) {
        if (!TTS) return;
        try { if (TTS.paused) TTS.resume(); } catch (e) { }
        lastSpoken = text;
        for (const p of chunk(applyDict(text))) {
            if (!alive(id)) break;
            await new Promise(res => {
                let done = false, wd = 0;
                const fin = () => { if (done) return; done = true; clearTimeout(wd); res(); };
                const u = mkUtt(p);
                u.onend = fin; u.onerror = fin;
                wd = setTimeout(() => { try { if (TTS.speaking) TTS.cancel(); } catch (e) { } fin(); }, 5000 + p.length * 180 / (cfg.vrate || 1));
                try { TTS.speak(u); } catch (e) { fin(); }
            });
        }
    }
    const cancelSpeech = () => { try { if (TTS) TTS.cancel(); } catch (e) { } };

    /* ================================================================== *
     * 10. OCR  (a captura de tela depende da extensão/app: window.postMessage inkCap)
     * ================================================================== */
    const OCR = { worker: null, promise: null, lang: '', generation: 0 };
    const ocrBase = () => {
        let b = window.__inkOcrBase || (document.documentElement.dataset && document.documentElement.dataset.inkOcr) || '';
        if (!b) { try { if (chrome && chrome.runtime && chrome.runtime.getURL) b = chrome.runtime.getURL('ocr'); } catch (e) { } }
        return b.replace(/\/$/, '');
    };
    function ocrWorker() {
        const lang = cfg.ocrLang || 'por';
        if (OCR.lang !== lang) {
            const old = OCR.worker;
            OCR.worker = null;
            OCR.promise = null;
            OCR.lang = lang;
            OCR.generation++;
            if (old) { try { old.terminate(); } catch (e) { } }
        }
        if (OCR.worker) return Promise.resolve(OCR.worker);
        if (OCR.promise) return OCR.promise;

        const generation = OCR.generation;
        const requestedLang = lang;
        const promise = (async () => {
            if (typeof Tesseract === 'undefined') throw new Error('Tesseract não carregou (precisa da extensão).');
            setStatus('⏳ Carregando OCR…');
            const base = ocrBase();
            const opts = { logger: () => { }, errorHandler: e => console.warn('[Ink-OCR]', e) };
            if (base) { opts.workerPath = base + '/worker.min.js'; opts.corePath = base; opts.langPath = base; opts.gzip = true; }
            const worker = await Tesseract.createWorker(requestedLang, 1, opts);

            // Uma carga antiga pode terminar depois de o usuário trocar o idioma.
            if (generation !== OCR.generation || requestedLang !== (cfg.ocrLang || 'por')) {
                try { await worker.terminate(); } catch (e) { }
                return ocrWorker();
            }
            await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1', user_defined_dpi: '300' });
            if (generation !== OCR.generation || requestedLang !== (cfg.ocrLang || 'por')) {
                try { await worker.terminate(); } catch (e) { }
                return ocrWorker();
            }
            OCR.worker = worker;
            return worker;
        })();

        OCR.promise = promise;
        promise.catch(() => {
            if (OCR.generation === generation && OCR.promise === promise) {
                OCR.promise = null;
                OCR.lang = '';
            }
        });
        return promise;
    }

    let capSeq = 0;
    const capWait = new Map();
    window.addEventListener('message', e => {
        const d = e.data;
        if (e.source !== window || !d || !d.inkCapRes) return;
        const f = capWait.get(d.inkCapRes);
        if (f) { capWait.delete(d.inkCapRes); f(d); }
    });
    function capture() {
        return new Promise((res, rej) => {
            const id = ++capSeq;
            const t = setTimeout(() => { capWait.delete(id); rej(new Error('captura não respondeu (precisa da extensão)')); }, 5000);
            capWait.set(id, d => { clearTimeout(t); d.err ? rej(new Error(d.err)) : res(d.data); });
            window.postMessage({ inkCap: id }, '*');
        });
    }
    async function captureRetry() {
        try { return await capture(); }
        catch (e) {
            if (/MAX_CAPTURE|quota|per second|captura não respondeu/i.test(e.message || '')) { await sleep(700); return capture(); }
            throw e;
        }
    }

    const RX_UI = /leitura\s*autom[aá]tica|modo\s*meninas|audiolivro|pr[oó]ximo\s*cap|conforto|desempenho|mang[aá]\s*:|pausar|ler\s*sozinho|em\s*pausa\s*|aba\s*oculta|voc[eê]\s*mexendo/i;
    const isJpn = () => cfg.ocrLang === 'jpn';

    function cleanLine(l, relaxed) {
        if (!l || !l.bbox) return null;
        const t = (l.text || '').replace(/[^\p{L}\p{N}\s.,!?…:;'"’“”()–—%。、！？「」ー-]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (RX_UI.test(t)) return null;
        const letters = (t.match(/\p{L}/gu) || []).length;
        const conf = l.confidence != null ? l.confidence : 100;
        if (letters < 2 || letters < t.length * 0.45 || conf < (relaxed ? 28 : 35)) return null;
        const ws = t.split(' ').filter(w => /\p{L}/u.test(w));
        if (!isJpn() && !ws.some(w => w.length >= 2)) return null;
        return { bbox: l.bbox, text: t };
    }
    function joinLines(ls) {
        const lh = Math.max(10, ...ls.map(l => l.bbox.y1 - l.bbox.y0));
        ls = ls.slice().sort((a, b) => {
            const ay = (a.bbox.y0 + a.bbox.y1) / 2, by = (b.bbox.y0 + b.bbox.y1) / 2;
            if (Math.abs(ay - by) > lh * 0.6) return ay - by;
            return cfg.manga ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0;
        });
        let out = '';
        for (const l of ls) {
            if (!out) out = l.text;
            else if (/\p{L}-$/u.test(out)) out = out.slice(0, -1) + l.text;
            else out += (isJpn() ? '' : ' ') + l.text;
        }
        return out;
    }
    function toSpeech(t) {
        t = t.replace(/\s+/g, ' ').trim();
        if (RX_UI.test(t)) return '';
        if (isJpn()) t = t.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。！？])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、。！？])/gu, '');
        const up = (t.match(/\p{Lu}/gu) || []).length, lo = (t.match(/\p{Ll}/gu) || []).length;
        if (up >= 3 && up > 3 * lo) t = t.toLowerCase().replace(/(^|[.!?…]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
        return t.replace(/\.{3,}/g, '…').replace(/([!?])[!?]+/g, '$1');
    }

    // balão "sem sentido": só onomatopeia, letras soltas ou lixo do OCR
    const RX_ONO = /^(b+o+m+|k+r+a+|s+p+l+a+s+h+|t+h+u+d+|g+r+r+|h+m+p+h*|a+r+g+h+|z+z+z+|b+a+n+g+|c+r+a+s+h+|p+o+w+|s+m+a+c+k+|w+h+a+m+)$/i;
    function isJunk(t) {
        if (isJpn()) return (t.match(/\p{L}/gu) || []).length < 1;
        const toks = t.split(/\s+/).map(w => w.replace(/[^\p{L}]/gu, '')).filter(Boolean);
        if (!toks.length) return true;
        const letters = toks.join('').length;
        if (letters < 2) return true;
        const bad = w => w.length <= 1 || RX_ONO.test(w) || /^(\p{L})\1{2,}$/iu.test(w) || (w.length >= 3 && !/[aeiouyáéíóúâêôãõà]/i.test(w));
        return toks.filter(bad).length / toks.length >= 0.7;
    }

    async function ocrView() {
        for (let i = 0; i < 3; i++) {
            const t = await ocrOnce();
            if (t) return t;
            if (i < 2) { if (!running) break; await sleep(550); }
        }
        return '';
    }

    async function ocrOnce() {
        const w = await ocrWorker();
        const pe = (() => {
            let list = [];
            try { list = document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45); } catch (e) { }
            for (const e of list) {
                if (e === document.documentElement || e === document.body) break;
                if (e.closest && e.closest('#ink-panel,#ink-eye-el,#ink-dbg')) continue;
                if (e.tagName === 'IMG' || e.tagName === 'CANVAS') return e;
            }
            return null;
        })();
        const panel = $('ink-panel');
        const eye = $('ink-eye-el');
        const hidden = [];
        [panel, eye].forEach(el => { if (!el) return; hidden.push({ el, vis: el.style.visibility }); el.style.visibility = 'hidden'; });
        let shot;
        try {
            if (hidden.length) await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            shot = await captureRetry();
        } finally {
            hidden.forEach(({ el, vis }) => { el.style.visibility = vis; });
        }
        if (typeof shot !== 'string' || !shot) throw new Error('captura retornou uma imagem vazia');
        const img = new Image(); img.src = shot; await img.decode();
        if (!(img.naturalWidth > 0 && img.naturalHeight > 0 && innerWidth > 0 && innerHeight > 0)) {
            throw new Error('a imagem capturada tem dimensões inválidas');
        }
        const kx = img.naturalWidth / innerWidth, ky = img.naturalHeight / innerHeight;
        let x0 = 0, y0 = 0, x1 = innerWidth, y1 = innerHeight;
        if (pe) {
            const r = pe.getBoundingClientRect();
            x0 = Math.max(r.left, 0); y0 = Math.max(r.top, 0); x1 = Math.min(r.right, innerWidth); y1 = Math.min(r.bottom, innerHeight);
        }
        const sx = x0 * kx, sy = y0 * ky, sw = (x1 - x0) * kx, sh = (y1 - y0) * ky;
        if (!(sw > 0 && sh > 0 && Number.isFinite(sw) && Number.isFinite(sh))) return '';
        const sc = Math.min(4, Math.max(2, 2000 / sw));
        const pad = 16;
        const c = document.createElement('canvas');
        c.width = Math.round(sw * sc) + pad * 2; c.height = Math.round(sh * sc) + pad * 2;
        const g = c.getContext('2d');
        if (!g || !c.width || !c.height) throw new Error('não consegui preparar a imagem para o OCR');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, sx, sy, sw, sh, pad, pad, sw * sc, sh * sc);
        const rr = await w.recognize(c, {}, { blocks: true, text: true });
        const lines = (rr.data.lines || []).map(l => cleanLine(l, true)).filter(Boolean);
        if (!lines.length) return '';
        const cx = (innerWidth / 2 - x0) * kx * sc + pad, cy = (innerHeight * 0.45 - y0) * ky * sc + pad;
        const dist = l => { const b = l.bbox; return Math.hypot(Math.max(b.x0 - cx, 0, cx - b.x1), Math.max(b.y0 - cy, 0, cy - b.y1)); };
        const sorted = lines.slice().sort((a, b) => dist(a) - dist(b));
        const seed = sorted[0];
        const lh = seed.bbox.y1 - seed.bbox.y0;
        const sel = lines.filter(l => {
            const a = l.bbox, b = seed.bbox;
            return Math.abs(a.y0 - b.y0) < lh * 2 || Math.abs(a.y1 - b.y1) < lh * 2;
        });
        return toSpeech(joinLines(sel));
    }

    async function narrate(st, id) {
        try { await narrate0(st, id); }
        finally { musDuck(false); }
    }
    async function narrate0(st, id) {
        musDuck(true);
        while (alive(id) && paused()) { setStatus('⏸ Em pausa…'); await sleep(200); }
        if (!alive(id) || (cfg.auto && findEndBtn())) return;
        await settle(id);
        if (!alive(id)) return;
        setStatus(`🔎 ${stateLabel(st)} · lendo…`);
        let text = '';
        try { text = await ocrView(); }
        catch (e) { if (alive(id)) finish('🎧 Erro: ' + (e.message || e)); return; }
        if (!alive(id)) return;
        if (!text) { setStatus(`🎧 ${stateLabel(st)} · sem texto`); await humanWait(600, st, id); return; }
        if (cfg.skipJunk && isJunk(text)) { setStatus(`🧹 ${stateLabel(st)} · pulei (sem sentido)`); await humanWait(500, st, id); return; }
        setStatus(`🎧 ${text.length > 70 ? text.slice(0, 67) + '…' : text}`);
        await speak(text, id);
        if (alive(id)) await sleep(250);
    }

    /* ================================================================== *
     * 11. MÚSICA — YouTube (iframe embed) + Drive (Apps Script)
     * ================================================================== */
    const MUS = { list: [], cur: -1, audio: null, blob: null, shuffle: false };
    try { MUS.list = JSON.parse(localStorage.getItem('ink_music_list') || '[]'); } catch (e) { }
    const musVol = () => cfg.musicVol == null ? 0.6 : cfg.musicVol;
    const musStatus = t => { const el = $('ink-music-status'); if (el && el.textContent !== t) el.textContent = t; };
    const DUCK_PCT = 12;

    /* ---- YouTube: player oficial embutido, controlado por postMessage (sem baixar nada) ---- */
    const YT = { active: false, ready: false, playing: false, ducked: false, frame: null, timer: 0 };
    const ytPct = () => YT.ducked ? Math.min(DUCK_PCT, Math.round(musVol() * 100)) : Math.round(musVol() * 100);

    function ytCmd(func, args) {
        try {
            if (YT.frame && YT.frame.contentWindow)
                YT.frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
        } catch (e) { }
    }

    function ytParse(u) {
        u = (u || '').trim();
        if (!u) return null;
        if (/^[\w-]{11}$/.test(u)) return { id: u, list: '' };
        if (/^(PL|UU|OL|FL|RD)[\w-]{10,}$/.test(u)) return { id: '', list: u };
        try {
            const x = new URL(/^https?:/i.test(u) ? u : 'https://' + u);
            const list = x.searchParams.get('list') || '';
            let id = '';
            if (/(^|\.)youtu\.be$/.test(x.hostname)) id = x.pathname.slice(1).split('/')[0];
            else if (/(^|\.)youtube(-nocookie)?\.com$/.test(x.hostname)) {
                id = x.searchParams.get('v') || '';
                const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(x.pathname);
                if (!id && m) id = m[1];
            } else return null;
            if (id && !/^[\w-]{11}$/.test(id)) id = '';
            return (id || list) ? { id, list } : null;
        } catch (e) { return null; }
    }

    function ytStop() {
        clearTimeout(YT.timer);
        const box = $('ink-yt-box');
        if (box) box.textContent = '';
        YT.active = false; YT.ready = false; YT.playing = false; YT.ducked = false; YT.frame = null;
        musPaintBtn();
    }

    function ytLoad() {
        const inp = $('ink-yt-url');
        const p = ytParse(inp ? inp.value : cfg.ytUrl);
        if (!p) { musStatus('⚠ Link do YouTube inválido'); return; }
        cfg.ytUrl = inp ? inp.value.trim() : cfg.ytUrl; saveCfg();
        if (MUS.audio && !MUS.audio.paused) MUS.audio.pause();
        ytStop();
        const q = new URLSearchParams({ enablejsapi: '1', autoplay: '1', playsinline: '1', rel: '0', origin: location.origin });
        if (p.list) q.set('list', p.list);
        const f = document.createElement('iframe');
        f.src = `https://www.youtube.com/embed/${p.id || 'videoseries'}?${q}`;
        f.allow = 'autoplay; encrypted-media; picture-in-picture';
        f.referrerPolicy = 'strict-origin-when-cross-origin';
        f.title = 'YouTube';
        f.addEventListener('load', () => {
            try { f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'); } catch (e) { }
            setTimeout(() => ytCmd('setVolume', [ytPct()]), 900);
        });
        $('ink-yt-box').appendChild(f);
        YT.frame = f; YT.active = true; YT.playing = true;
        musStatus('⏳ Carregando YouTube…');
        musPaintBtn();
        YT.timer = setTimeout(() => { if (!YT.ready) musStatus('⚠ O player não respondeu. O site pode estar bloqueando o YouTube.'); }, 8000);
    }

    window.addEventListener('message', e => {
        if (!YT.frame || e.source !== YT.frame.contentWindow) return;
        let d = e.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
        if (!d || typeof d !== 'object') return;
        if (!YT.ready) { YT.ready = true; clearTimeout(YT.timer); ytCmd('setVolume', [ytPct()]); musStatus('🎵 YouTube'); }
        const s = d.event === 'onStateChange' ? d.info : (d.info && d.info.playerState);
        if (typeof s === 'number') { YT.playing = s === 1 || s === 3; musPaintBtn(); }
        const vd = d.info && d.info.videoData;
        if (vd && vd.title) musStatus('🎵 ' + vd.title);
    });

    // avisa se o CSP do site bloquear o iframe do YouTube
    document.addEventListener('securitypolicyviolation', e => {
        if (/youtube/i.test(e.blockedURI || '')) musStatus('⚠ O site bloqueou o player do YouTube (CSP).');
    });

    /* ---- Drive ---- */
    async function musApi(action, data) {
        if (!cfg.musicUrl) throw new Error('URL do app da web não configurada');
        const r = await fetch(cfg.musicUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action, key: cfg.musicKey || '', ...data })
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.err || 'erro no Drive');
        return j;
    }
    function musSetList(l) {
        MUS.list = l || [];
        try { localStorage.setItem('ink_music_list', JSON.stringify(MUS.list)); } catch (e) { }
        musPaintList();
    }
    async function musSync() {
        try { musStatus('☁ Sincronizando…'); const j = await musApi('sync'); musSetList(j.list); musStatus(`☁ ${j.list.length} faixa(s)`); }
        catch (e) { musStatus('⚠ ' + (e.message || e)); }
    }
    function musAudio() {
        if (!MUS.audio) {
            const a = new Audio();
            a.preload = 'auto'; a.volume = musVol();
            a.addEventListener('ended', () => musNext(1));
            a.addEventListener('play', musPaintBtn);
            a.addEventListener('pause', musPaintBtn);
            MUS.audio = a;
        }
        return MUS.audio;
    }
    // Baixa o volume da música (YouTube ou Drive) enquanto o audiolivro fala
    function musDuck(on) {
        if (on && cfg.duck === false) return;
        if (YT.active) {
            if (on && !YT.ducked) { YT.ducked = true; ytCmd('setVolume', [ytPct()]); }
            else if (!on && YT.ducked) { YT.ducked = false; ytCmd('setVolume', [ytPct()]); }
        }
        const a = MUS.audio;
        if (!a || !a.src || a.paused) return;
        if (on) { if (a._ducked) return; a._ducked = true; a._preVol = a.volume; a.volume = Math.min(a.volume, 0.12); }
        else if (a._ducked) { a._ducked = false; a.volume = a._preVol != null ? a._preVol : musVol(); a._preVol = null; }
    }
    // fade do timer de sono: f vai de 1 (volume normal) até 0
    function musFade(f) {
        f = Math.min(1, Math.max(0, f));
        if (YT.active) ytCmd('setVolume', [Math.round(ytPct() * f)]);
        const a = MUS.audio;
        if (a && a.src && !a._ducked) a.volume = Math.min(1, Math.max(0, musVol() * f));
    }
    function musPauseAll() {
        if (YT.active) { ytCmd('pauseVideo'); YT.playing = false; }
        if (MUS.audio && !MUS.audio.paused) MUS.audio.pause();
        musPaintBtn();
    }
    async function musPlay(i) {
        const t = MUS.list[i];
        if (!t) return;
        if (YT.active) ytStop();
        const a = musAudio();
        MUS.cur = i; musPaintList();
        try {
            let src = t.url;
            if (t.fid) {
                musStatus('⏳ Baixando…');
                const j = await musApi('file', { fid: t.fid });
                if (MUS.cur !== i) return;
                const bin = atob(j.b64), u8 = new Uint8Array(bin.length);
                for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
                if (MUS.blob) URL.revokeObjectURL(MUS.blob);
                MUS.blob = URL.createObjectURL(new Blob([u8], { type: j.mime || 'audio/mpeg' }));
                src = MUS.blob;
            }
            a.src = src;
            await a.play();
            musStatus('🎵 ' + t.title);
        } catch (e) {
            if (MUS.cur !== i) return;
            if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) { musStatus('⚠ Toque ▶ para tocar'); return; }
            musStatus('⚠ ' + (e.message || e));
        }
    }
    function musNext(d) {
        if (YT.active) { ytCmd(d > 0 ? 'nextVideo' : 'previousVideo'); return; }
        const n = MUS.list.length;
        if (!n) return;
        if (MUS.shuffle && n > 1) { let j; do { j = Math.floor(Math.random() * n); } while (j === MUS.cur); musPlay(j); return; }
        const base = MUS.cur < 0 ? (d > 0 ? -1 : 0) : MUS.cur;
        musPlay(((base + d) % n + n) % n);
    }
    function musToggle() {
        if (YT.active) {
            ytCmd(YT.playing ? 'pauseVideo' : 'playVideo');
            YT.playing = !YT.playing; musPaintBtn(); return;
        }
        const a = musAudio();
        if (!a.src) { if (MUS.list.length) musPlay(Math.max(0, MUS.cur)); else musStatus('Cole um link do YouTube ou sincronize o Drive'); return; }
        if (a.paused) a.play().catch(() => { }); else a.pause();
    }
    function musVolStep(d) {
        cfg.musicVol = Math.min(1, Math.max(0, Math.round((musVol() + d) * 10) / 10));
        saveCfg();
        if (YT.active) ytCmd('setVolume', [ytPct()]);
        if (MUS.audio) { if (MUS.audio._ducked) MUS.audio._preVol = cfg.musicVol; else MUS.audio.volume = cfg.musicVol; }
        musPaintBtn();
    }
    function musPaintBtn() {
        const playing = YT.active ? YT.playing : !!(MUS.audio && !MUS.audio.paused && MUS.audio.src);
        const p = $('ink-music-play');
        if (p) p.textContent = playing ? '⏸' : '▶';
        const v = $('ink-music-vol');
        if (v) v.textContent = Math.round(musVol() * 100) + '%';
    }
    function musPaintList() {
        const box = $('ink-music-list');
        if (!box) return;
        box.textContent = MUS.list.length ? '' : 'Sem faixas';
        MUS.list.forEach((t, i) => {
            const row = document.createElement('div');
            row.className = 'ia-trk' + (i === MUS.cur ? ' on' : '');
            const b = document.createElement('button');
            b.className = 'ia-trk-t'; b.textContent = t.title; b.title = t.title;
            b.onclick = () => musPlay(i);
            row.appendChild(b);
            box.appendChild(row);
        });
    }

    /* ================================================================== *
     * 12. MISSÕES
     * ================================================================== */
    const meta = { on: false, done: 0, seen: new Set() };
    const metaKey = st => { const c = st.p != null ? st.p : st.pg; return c == null ? null : location.pathname + '#' + c; };

    function metaToggle() {
        if (meta.on) {
            meta.on = false;
            metaPaint();
            setStatus('🎯 Missão pausada');
            return;
        }
        meta.on = true;
        meta.done = 0;
        meta.seen.clear();
        // A página atual é apenas o ponto de partida; a missão conta as próximas
        // páginas visitadas, inclusive durante navegação manual (sem iniciar o leitor).
        const k = metaKey(readState());
        if (k) meta.seen.add(k);
        metaPaint();
        setStatus(`🎯 Missão iniciada: leia ${cfg.metaGoal} páginas`);
    }
    function metaTick() {
        if (document.hidden) return;
        // Não depender de `running`: a missão também deve acompanhar a leitura manual.
        if (!meta.on || !location.pathname.startsWith('/ler/')) return;
        const k = metaKey(readState());
        if (!k || meta.seen.has(k)) return;
        meta.seen.add(k);
        meta.done++;
        if (meta.done >= cfg.metaGoal) {
            meta.on = false;
            metaPaint();
            const msg = `🏆 Missão cumprida: ${meta.done}/${cfg.metaGoal} páginas`;
            if (running) finish(msg); else setStatus(msg);
            return;
        }
        metaPaint();
    }
    setInterval(metaTick, 500);
    function metaPaint() {
        setText($('ink-meta-lbl'), meta.on ? `${meta.done}/${cfg.metaGoal}` : 'Ligar meta');
        const b = $('ink-meta-btn');
        if (b) b.classList.toggle('on', meta.on);
    }

    /* ================================================================== *
     * 12a. NOVIDADES 4.5.0
     * ================================================================== */

    /* ---- Copiar / compartilhar (no app usa o menu "Compartilhar" do Android) ---- */
    async function copyText(t) {
        try { await navigator.clipboard.writeText(t); return true; } catch (e) { }
        try {
            const ta = document.createElement('textarea');
            ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(ta); ta.focus(); ta.select();
            const ok = document.execCommand('copy'); ta.remove();
            return !!ok;
        } catch (e) { return false; }
    }
    const nativeApp = () => !!(window.InkNative && typeof window.InkNative.share === 'function');
    async function shareText(t) {
        if (!t) return;
        if (nativeApp()) { try { window.InkNative.share(t); return; } catch (e) { } }
        if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
        setStatus(await copyText(t) ? '📋 Copiado (compartilhar não disponível aqui)' : '⚠ Não consegui compartilhar');
    }
    const shareChapter = () => shareText(`${(document.title || 'Ink').trim()}\n${location.href}`);
    const copyCantada = async () => {
        if (!cfg.girl || !TICK.cur) return;
        setStatus(await copyText(TICK.cur) ? '💘 Cantada copiada! (💬 envia pra alguém)' : '⚠ Não consegui copiar');
    };

    /* ---- Continuar de onde parou ---- */
    let _lastRec = '';
    const READ_RESUME = { busy: false };
    function trackRead() {
        if (READ_RESUME.busy || document.hidden || !location.pathname.startsWith('/ler/')) return;
        const st = readState();
        const label = stateLabel(st);
        const path = location.pathname + location.search;
        const sig = path + '|' + label;
        if (sig === _lastRec) return;
        _lastRec = sig;
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const item = { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${label}`, t: Date.now() };
        cfg.last = item;
        const wk = workKey() || location.pathname;
        const hist = Array.isArray(cfg.readHistory[wk]) ? cfg.readHistory[wk] : [];
        const historyChanged = !hist.length || hist[0].path !== path || hist[0].page !== item.page;
        if (historyChanged) cfg.readHistory[wk] = [item, ...hist.filter(x => !(x.path === path && x.page === item.page))].slice(0, 40);
        const hk = Object.keys(cfg.readHistory); while (hk.length > 80) delete cfg.readHistory[hk.shift()];
        saveCfg(); contPaint(); if (historyChanged) historyPaint();
    }
    function contPaint() {
        Prep.paint();
        const b = $('ink-cont'); if (!b) return;
        const l = cfg.last;
        const here = location.pathname + location.search;
        const hide = !l || !l.path || l.path === here;
        if (b.hidden !== hide) b.hidden = hide;
        if (hide) return;
        const s = b.querySelector('span'), v = '↩ Continuar: ' + l.label;
        if (s && s.textContent !== v) { s.textContent = v; b.title = l.label; }
    }
    function goContinue() {
        if (!cfg.last || !cfg.last.path) return;
        try { sessionStorage.setItem('ink_resume', JSON.stringify(cfg.last)); } catch (e) { }
        location.href = cfg.last.path;
    }

    /* ---- Favoritos ---- */
    function favAdd() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra uma página de leitura para favoritar'); return; }
        const path = location.pathname + location.search;
        const st = readState();
        const page = stateLabel(st);
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const inp = $('ink-fav-note'), note = inp ? inp.value.trim().slice(0, 80) : '';
        const fav = { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${page}`, note, t: Date.now() };
        cfg.favs = [fav, ...(cfg.favs || []).filter(f => !(f.path === path && f.label === fav.label))].slice(0, 50);
        if (inp) inp.value = '';
        saveCfg(); favPaint(); setStatus('⭐ Favorito salvo');
    }
    function favPaint() {
        const box = $('ink-fav-list'); if (!box) return;
        box.textContent = '';
        (cfg.favs || []).forEach(f => {
            const row = document.createElement('div'); row.className = 'ia-row';
            const go = document.createElement('button'), del = document.createElement('button');
            go.className = del.className = 'ia-chip'; go.style.flex = '4';
            go.textContent = f.label + (f.note ? ' — ' + f.note : ''); go.title = go.textContent;
            del.textContent = '✕'; del.title = 'Apagar favorito';
            go.onclick = () => { try { sessionStorage.setItem('ink_resume', JSON.stringify(f)); } catch (e) { } location.href = f.path; };
            del.onclick = () => { cfg.favs = cfg.favs.filter(x => x !== f); saveCfg(); favPaint(); };
            row.append(go, del); box.appendChild(row);
        });
    }

    /* ---- Marcadores, lista Ler depois e histórico por obra ---- */
    function currentReadItem() {
        const path = location.pathname + location.search;
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const st = readState();
        return { path, page: st.p != null ? st.p : st.pg, total: st.pt != null ? st.pt : st.pgt, label: `${(wt || document.title || 'Ink').trim().slice(0, 60)} · ${stateLabel(st)}`, t: Date.now() };
    }
    function bookmarkAdd() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra uma página de leitura para marcar'); return; }
        const note = ($('ink-bookmark-note')?.value || '').trim().slice(0,100);
        const item = { ...currentReadItem(), note };
        cfg.bookmarks = [item, ...(cfg.bookmarks || []).filter(x => x.path !== item.path)].slice(0,200);
        if ($('ink-bookmark-note')) $('ink-bookmark-note').value = '';
        saveCfg(); bookmarkPaint(); setStatus('📍 Marcador salvo');
    }
    function readLaterAdd(path, label) {
        const item = { path: path || location.pathname + location.search, label: (label || document.title || 'Capítulo').slice(0,100), t: Date.now() };
        if (!item.path || !/^\//.test(item.path)) { setStatus('⚠ Não consegui identificar o capítulo'); return; }
        cfg.readLater = [item, ...(cfg.readLater || []).filter(x => x.path !== item.path)].slice(0,200);
        saveCfg(); laterPaint(); setStatus('📚 Adicionado à lista Ler depois');
    }
    function laterAddCurrent() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('⚠ Abra um capítulo ou use Adicionar capítulos listados'); return; }
        readLaterAdd(location.pathname + location.search, document.title);
    }
    function paintLinks(box, items, empty, removeFn) {
        if (!box) return; box.textContent = '';
        if (!items.length) { box.textContent = empty; return; }
        items.slice(0,30).forEach((it, idx) => {
            const row = document.createElement('div'); row.className = 'ia-row';
            const go = document.createElement('button'), del = document.createElement('button');
            go.className = del.className = 'ia-chip'; go.style.flex='4'; del.style.flex='0 0 42px';
            go.textContent = (it.label || it.path || 'Item') + (it.note ? ' — ' + it.note : '');
            go.title = go.textContent;
            go.onclick = () => { try { sessionStorage.setItem('ink_resume', JSON.stringify(it)); } catch(e){} location.href = it.path; };
            del.textContent = '✕'; del.title = 'Remover'; del.onclick = () => { removeFn(it,idx); };
            row.append(go,del); box.appendChild(row);
        });
    }
    function bookmarkPaint() {
        paintLinks($('ink-bookmark-list'), cfg.bookmarks || [], 'Nenhum marcador salvo', (it) => { cfg.bookmarks = cfg.bookmarks.filter(x=>x!==it); saveCfg(); bookmarkPaint(); });
    }
    function laterPaint() {
        paintLinks($('ink-later-list'), cfg.readLater || [], 'Lista vazia', (it) => { cfg.readLater = cfg.readLater.filter(x=>x!==it); saveCfg(); laterPaint(); });
    }
    function historyPaint() {
        const box = $('ink-history-list'); if (!box) return;
        const wk = workKey() || location.pathname; const items = cfg.readHistory[wk] || [];
        paintLinks(box, items, 'Sem histórico registrado para esta obra', (it) => { cfg.readHistory[wk] = items.filter(x=>x!==it); saveCfg(); historyPaint(); });
    }

    /* ---- Atalhos de teclado (Alt+Shift+tecla) ---- */
    function hotkeys(e) {
        if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
        const f = {
            KeyP: () => $('ink-go') && $('ink-go').click(),
            KeyV: () => toggleVoice(),
            KeyR: () => repeatLine(),
            KeyS: () => favAdd(),
            KeyM: () => { cfg.min = !cfg.min; saveCfg(); applyMin(); }
        }[e.code];
        if (!f) return;
        e.preventDefault(); e.stopPropagation(); f();
    }

    /* ---- Mangá automático: segue o botão MANGÁ do próprio leitor do Ink ---- */
    const SITE = { sig: '', noBtn: 0 };
    const siteShown = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('#ink-panel,#ink-news,#ink-auto-row,#ink-order-bar,.bz-order'); };
    const siteLabel = b => `${b.getAttribute('aria-label') || ''} ${b.title || ''}`;
    function siteBtnOn(b) {
        for (const a of ['aria-pressed', 'aria-checked', 'aria-selected']) { const v = b.getAttribute(a); if (v === 'true') return true; if (v === 'false') return false; }
        if (/(^|\s|--|__)(is-)?(active|on|selected|ativo)(\s|$)/i.test(b.getAttribute('class') || '')) return true;
        // sem marcação: o botão aceso tem fundo; compara com os vizinhos
        const fundo = e => { const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(e).backgroundColor); if (!m) return 0; const v = m[1].split(/[,\s/]+/).filter(Boolean); return v.length > 3 ? parseFloat(v[3]) : 1; };
        const eu = fundo(b), outros = [...b.parentElement.children].filter(x => x !== b).map(fundo);
        if (outros.length) {
            if (eu > Math.min(...outros) + 0.03) return true;
            if (eu + 0.03 < Math.max(...outros)) return false;
        }
        return null;
    }
    // 'manga', 'hq' ou null (não dá pra saber agora, ex.: controles escondidos)
    function siteMode() {
        if (!location.pathname.startsWith('/ler/')) return null;
        const btns = $$('button,[role=button],[role=radio],[role=tab]').filter(siteShown);
        const mb = btns.find(b => /^[^\p{L}]*mang[aá][^\p{L}]*$/iu.test(txt(b)) || /(modo|leitura|dire[cç][aã]o)[^|]{0,20}mang[aá]/i.test(siteLabel(b)));
        if (mb) { const on = siteBtnOn(mb); return on === false ? 'hq' : 'manga'; }
        // sem botão MANGÁ: só conclui que é HQ se a barra de modos de página estiver na tela
        const zoom = btns.find(b => /ligar\s*bubble\s*zoom/i.test(siteLabel(b)) && !/desligar/i.test(siteLabel(b)));
        const group = zoom && zoom.parentElement, next = group && group.nextElementSibling;
        return next && $$('button', next).filter(siteShown).length >= 2 ? 'hq' : null;
    }
    function setMode(m) {
        const manga = m === 'manga';
        if (cfg.manga === manga) return;
        cfg.manga = manga; saveCfg(); workSave();
        try { OrderBar.sync(); } catch (e) { }
        refreshPanel();
        setStatus(manga ? '📖 Mangá ativado automaticamente' : '📚 HQ ativado automaticamente');
    }
    // só age quando o site muda, para o botão do painel continuar valendo se você trocar na mão
    function siteTick() {
        if (Prep.on) return;
        const m = siteMode();
        if (!m) { SITE.noBtn = 0; return; }
        // a barra pode aparecer aos poucos: HQ só vale depois de confirmado duas vezes
        if (m === 'hq' && ++SITE.noBtn < 2) return;
        if (m === 'manga') SITE.noBtn = 0;
        const sig = location.pathname + '|' + m;
        if (sig === SITE.sig) return;
        SITE.sig = sig;
        setMode(m);
    }

    /* ---- Por obra ---- */
    const WORK = { path: '', key: '' };
    function applyWork(k) {
        if (!cfg.perWork || !k) return;
        const w = cfg.works[k]; if (!w) return;
        cfg.speed = 1; // velocidade fixa também ao restaurar configurações por obra
        if (typeof w.manga === 'boolean' && w.manga !== cfg.manga) { cfg.manga = w.manga; try { OrderBar.sync(); } catch (e) { } }
        saveCfg(); refreshPanel();
    }
    function workTick() {
        if (location.pathname === WORK.path) return;
        WORK.path = location.pathname;
        if (!location.pathname.startsWith('/ler/') && RX_OBRA.test(location.pathname)) {
            try { sessionStorage.setItem('ink_work', location.pathname); sessionStorage.setItem('ink_work_title', (document.title || '').trim().slice(0, 60)); } catch (e) { }
        }
        const k = workKey();
        if (k !== WORK.key) { WORK.key = k; applyWork(k); }
    }

    /* ---- Timer de sono ---- */
    const SLEEP_MIN = [0, 15, 30, 45, 60, 90];
    const SLEEP_CAP = [0, 1, 2, 3, 5];
    const SLEEP = { endAt: 0, caps: 0, fading: false, t0: 0 };
    const FADE_MS = 20000;
    function sleepArm() {
        SLEEP.fading = false;
        SLEEP.endAt = cfg.sleepMin ? Date.now() + cfg.sleepMin * 60000 : 0;
        SLEEP.caps = cfg.sleepCaps | 0;
    }
    function sleepChapter() {
        if (SLEEP.caps > 0 && --SLEEP.caps === 0 && !SLEEP.fading) { SLEEP.fading = true; SLEEP.t0 = Date.now(); }
    }
    function sleepTick() {
        const st = $('ink-sl-st');
        const now = Date.now();
        if (!running) {
            if (SLEEP.fading) { SLEEP.fading = false; musFade(1); }
            if (st && st.textContent) st.textContent = '';
            return;
        }
        if (!SLEEP.fading && SLEEP.endAt && now >= SLEEP.endAt) { SLEEP.fading = true; SLEEP.t0 = now; }
        if (SLEEP.fading) {
            const f = 1 - (now - SLEEP.t0) / FADE_MS;
            setText(st, '😴 Apagando o som…');
            if (f <= 0) {
                SLEEP.fading = false; SLEEP.endAt = 0; SLEEP.caps = 0;
                stop('😴 Timer de sono: boa noite!');
                musPauseAll(); musFade(1);
            } else musFade(f);
            return;
        }
        if (!st) return;
        const parts = [];
        if (SLEEP.endAt) { const s = Math.max(0, Math.round((SLEEP.endAt - now) / 1000)); parts.push(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }
        if (SLEEP.caps > 0) parts.push(`${SLEEP.caps} cap.`);
        setText(st, parts.length ? '😴 Restam ' + parts.join(' · ') : '');
    }
    setInterval(sleepTick, 1000);
    const stepIn = (arr, cur, d) => { const i = Math.max(0, arr.indexOf(cur)); return arr[Math.min(arr.length - 1, Math.max(0, i + d))]; };

    /* ---- Filtro de olho automático por horário ---- */
    const EYEA = { last: null };
    function eyeWant() {
        const h = new Date().getHours(), a = cfg.eyeFrom | 0, b = cfg.eyeTo | 0;
        if (a === b) return false;
        return a < b ? (h >= a && h < b) : (h >= a || h < b);
    }
    function eyeAutoTick() {
        if (!cfg.eyeAuto) { EYEA.last = null; return; }
        const w = eyeWant();
        if (EYEA.last !== w) {
            EYEA.last = w;
            if (cfg.eye !== w) { cfg.eye = w; saveCfg(); applyEye(); refreshPanel(); }
        }
    }

    /* ---- Tela de bloqueio (Media Session + áudio silencioso) ---- */
    const KA = { a: null };
    function silentUrl() {
        const sr = 8000, n = sr, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
        const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
        w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
        w(36, 'data'); v.setUint32(40, n, true);
        for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
        return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    }
    function mediaMeta() {
        const ms = navigator.mediaSession; if (!ms) return;
        try {
            ms.playbackState = running ? 'playing' : 'paused';
            if (typeof MediaMetadata !== 'undefined') ms.metadata = new MediaMetadata({
                title: (document.title || 'Ink').trim().slice(0, 80), artist: 'Ink Leitor', album: running ? stateLabel(readState()) : 'Parado'
            });
        } catch (e) { }
    }
    function kaStart() {
        if (cfg.media === false) return;
        try {
            if (!KA.a) { KA.a = new Audio(silentUrl()); KA.a.loop = true; KA.a.volume = 0.02; }
            KA.a.play().catch(() => { });
        } catch (e) { }
        mediaMeta();
    }
    function kaStop() {
        try { if (KA.a) KA.a.pause(); } catch (e) { }
        mediaMeta();
    }
    function mediaInit() {
        const ms = navigator.mediaSession; if (!ms) return;
        const set = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) { } };
        set('play', () => { if (!running) mainLoop(); });
        set('pause', () => stop('Parado.'));
        set('stop', () => stop('Parado.'));
        set('nexttrack', () => musNext(1));
        set('previoustrack', () => musNext(-1));
    }

    /* ---- Estatísticas e sequência ---- */
    const STAT = { seen: new Set(), n: 0, day: '' };
    const dkey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const dayOf = k => cfg.stats.days[k] || (cfg.stats.days[k] = { pages: 0, secs: 0 });
    const activeDay = x => !!x && ((x.secs || 0) >= 60 || (x.pages || 0) >= 3);
    function fmtT(s) { s = s | 0; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h${String(m).padStart(2, '0')}` : (m ? `${m} min` : `${s}s`); }
    function streakN() {
        const D = cfg.stats.days; const d = new Date();
        if (!activeDay(D[dkey(d)])) d.setDate(d.getDate() - 1);
        let n = 0;
        while (activeDay(D[dkey(d)]) && n < 4000) { n++; d.setDate(d.getDate() - 1); }
        return n;
    }
    function pruneStats() {
        const ks = Object.keys(cfg.stats.days).sort();
        if (ks.length > 120) ks.slice(0, ks.length - 120).forEach(k => delete cfg.stats.days[k]);
    }
    function statsPaint() {
        const box = $('ink-stats'); if (!box) return;
        const D = cfg.stats.days, t = D[dkey()] || { pages: 0, secs: 0 };
        let tp = 0, ts = 0;
        for (const k in D) { tp += D[k].pages || 0; ts += D[k].secs || 0; }
        const sr = streakN();
        const lines = [
            `Hoje: ${t.pages} págs · ${fmtT(t.secs)}`,
            `🎯 Meta diária: ${Math.min(t.pages, cfg.dailyGoal)}/${cfg.dailyGoal} páginas`,
            `Total: ${tp} págs · ${fmtT(ts)}`,
            `🔥 Sequência: ${sr} dia${sr === 1 ? '' : 's'}`
        ];
        const vals = [];
        for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); vals.push((D[dkey(d)] || {}).secs || 0); }
        const mx = Math.max(60, ...vals);
        // só redesenha quando algum número mudou de verdade
        const sig = lines.join('|') + '|' + vals.map(v => Math.max(6, Math.round(v / mx * 100)) + fmtT(v)).join(',');
        if (box.dataset.sig === sig) return;
        box.dataset.sig = sig;
        box.textContent = '';
        lines.forEach(s => { const d = document.createElement('div'); d.textContent = s; box.appendChild(d); });
        const bars = document.createElement('div'); bars.className = 'ia-bars';
        vals.forEach(v => { const s = document.createElement('span'); s.style.height = Math.max(6, Math.round(v / mx * 100)) + '%'; s.title = fmtT(v); bars.appendChild(s); });
        box.appendChild(bars);
    }
    // Missões de evento: classifica objetivos por tipo e nunca mistura HQs com páginas.
    const EVENT_MISSIONS = { items: [], target: 0, active: false, lastScan: 0 };
    // Uma HQ só é considerada concluída quando o Ink exibe a tela final real.
    // O título funciona como chave para não contar duas vezes a mesma tela.
    const EVENT_BOOK_COMPLETIONS = new Set();
    function detectFinishedBook() {
        let panel = null;
        try {
            panel = document.querySelector('.pre-read__copy');
            const kicker = panel?.querySelector('.pre-read__kicker');
            if (!panel || !kicker || !/^HQ\s+finalizada$/i.test(txt(kicker))) return false;
            const title = txt(panel.querySelector('.pre-read__title'));
            if (!title) return false;
            const key = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const bookMissions = EVENT_MISSIONS.items.filter(item => item.type === 'books');
            if (!bookMissions.length || EVENT_BOOK_COMPLETIONS.has(key)) return false;
            EVENT_BOOK_COMPLETIONS.add(key);
            let changed = false;
            for (const item of bookMissions) {
                const before = Number.isFinite(item.current) ? item.current : 0;
                item.current = Math.min(item.goal, before + 1);
                item.remaining = Math.max(0, item.goal - item.current);
                changed = true;
            }
            if (changed) {
                paintEventMissions();
                setStatus(`✓ HQ concluída: ${title}. Progresso das missões de conclusão atualizado.`);
            }
            return changed;
        } catch (e) { logErr('event-book-finish', e); return false; }
    }
    function observeFinishedBooks() {
        if (!document.body || window.__inkBookFinishObserver) return;
        const check = () => detectFinishedBook();
        window.__inkBookFinishObserver = new MutationObserver(coalesce(check, 250));
        window.__inkBookFinishObserver.observe(document.body, { childList: true, subtree: true });
        check();
    }
    const EVENT_PAGE_RE = /(?:\b(?:ler|leia|leitura|read|reading)\b[^\d]{0,90}(\d{1,4})\s*(?:p[aá]g(?:ina)?s?|pages?)|(\d{1,4})\s*(?:p[aá]g(?:ina)?s?|pages?)[^.!]{0,90}\b(?:ler|leia|leitura|read|reading)\b)/i;
    const EVENT_BOOK_RE = /\b(?:terminar|termine|concluir|conclua|finalizar|finalize|complete|finish)\b[^.!]{0,90}\b(\d{1,3})\s*(?:hqs?|quadrinhos|mangas?|mang[aá]s|volumes?|edi[cç][oõ]es|issues?|comics?|books?)\b|\b(\d{1,3})\s*(?:hqs?|quadrinhos|mangas?|mang[aá]s|volumes?|edi[cç][oõ]es|issues?|comics?|books?)\b[^.!]{0,90}\b(?:terminar|concluir|finalizar|complete|finish)\b/i;
    const EVENT_MISSION_HINT = /\b(?:miss[aã]o|mission|ler|leia|leitura|read|reading|terminar|termine|concluir|conclua|finalizar|complete|finish|fac[cç][aã]o|faction|her[oó]i|hero|cole[cç][aã]o|collection)\b/i;
    function eventScanRoots() {
        const roots = [], seen = new Set();
        const add = root => {
            if (!root || seen.has(root)) return;
            seen.add(root); roots.push(root);
            let all = [];
            try { all = root.querySelectorAll('*'); } catch (e) { }
            for (const el of all) {
                if (el.shadowRoot) add(el.shadowRoot);
                if (el.tagName === 'IFRAME') { try { if (el.contentDocument) add(el.contentDocument); } catch (e) { } }
            }
        };
        add(document);
        return roots;
    }
    function eventProgress(text, candidate, goal) {
        let current = null;
        const fraction = String(text || '').match(/(?:^|\D)(\d{1,4})\s*\/\s*(\d{1,4})(?:\D|$)/);
        if (fraction && Number(fraction[2]) === goal && Number(fraction[1]) <= goal) current = Number(fraction[1]);
        let progress = null;
        try { progress = candidate.querySelector('progress,[role="progressbar"]'); } catch (e) { }
        if (progress) {
            const max = Number(progress.max || progress.getAttribute('aria-valuemax') || goal);
            const val = Number(progress.value ?? progress.getAttribute('aria-valuenow'));
            if (Number.isFinite(val) && Number.isFinite(max) && max > 0) current = Math.min(goal, Math.max(0, Math.round(val / max * goal)));
        }
        return current;
    }
    function scanEventMissions(force = false) {
        const now = Date.now();
        if (!force && (document.hidden || isInkReaderRoute())) return EVENT_MISSIONS.items;
        if (!force && now - EVENT_MISSIONS.lastScan < 1800) return EVENT_MISSIONS.items;
        EVENT_MISSIONS.lastScan = now;
        const found = [], seen = new Set();
        for (const root of eventScanRoots()) {
            let elements = [];
            try { elements = root.querySelectorAll('li,article,[role="listitem"],[class*="mission" i],[class*="quest" i],[class*="task" i],div,section'); } catch (e) { continue; }
            for (const el of elements) {
                if (el.closest && el.closest('#ink-panel')) continue;
                let raw = '';
                try { raw = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(); } catch (e) { }
                if (!raw || raw.length < 5 || raw.length > 650 || !EVENT_MISSION_HINT.test(raw)) continue;
                const pageMatch = raw.match(EVENT_PAGE_RE);
                const bookMatch = raw.match(EVENT_BOOK_RE);
                if (!pageMatch && !bookMatch) continue;
                // Prefere o menor cartão que ainda contenha a descrição e o contador.
                let parentText = '';
                try { parentText = (el.parentElement?.innerText || el.parentElement?.textContent || '').replace(/\s+/g, ' ').trim(); } catch (e) { }
                if (parentText && parentText.length <= 650 && parentText.length > raw.length &&
                    ((pageMatch && EVENT_PAGE_RE.test(parentText)) || (bookMatch && EVENT_BOOK_RE.test(parentText)))) continue;
                try { if (el.getClientRects && !el.getClientRects().length) continue; } catch (e) { }
                const type = bookMatch ? 'books' : 'pages';
                const goal = Number(bookMatch ? (bookMatch[1] || bookMatch[2]) : (pageMatch[1] || pageMatch[2]));
                if (!goal || goal > 10000) continue;
                const current = eventProgress(raw, el, goal);
                const requiresContext = /(fac[cç][aã]o|faction|her[oó]i|hero|cole[cç][aã]o|collection)/i.test(raw);
                const key = `${type}:${raw.toLowerCase()}:${goal}`;
                if (seen.has(key)) continue;
                seen.add(key);
                found.push({ type, title: raw.slice(0, 180), goal, current,
                    remaining: current == null ? null : Math.max(0, goal - current),
                    eligible: type === 'pages' && !requiresContext,
                    requiresContext });
                if (found.length >= 40) break;
            }
            if (found.length >= 40) break;
        }
        // Ao navegar do evento para o leitor, os cartões do evento deixam
        // de existir no DOM. Preserve a última leitura válida para permitir
        // iniciar a missão já dentro da HQ, sem perder os objetivos detectados.
        if (found.length || !isInkReaderRoute()) EVENT_MISSIONS.items = found;
        paintEventMissions();
        return EVENT_MISSIONS.items;
    }
    function paintEventMissions() {
        const box = $('ink-event-missions-list');
        const status = $('ink-event-missions-status');
        const start = $('ink-event-missions-start');
        if (!box || !status) return;
        const items = EVENT_MISSIONS.items;
        box.textContent = '';
        if (!items.length) {
            status.textContent = 'Abra a aba do evento e deixe os cartões de missão visíveis para detectar os objetivos.';
            if (start) start.disabled = true;
            return;
        }
        const pages = items.filter(x => x.type === 'pages');
        const books = items.filter(x => x.type === 'books');
        const actionable = pages.filter(x => x.eligible && x.remaining != null && x.remaining > 0);
        const maxRemaining = actionable.reduce((m, x) => Math.max(m, x.remaining), 0);
        status.textContent = `${items.length} objetivo(s) detectado(s): ${pages.length} de páginas · ${books.length} de conclusão de HQ`;
        if (start) {
            start.disabled = !EVENT_MISSIONS.active && maxRemaining <= 0;
            start.textContent = EVENT_MISSIONS.active ? '⏸ Parar missões' : '▶ Ler para cumprir missões';
        }
        items.forEach(item => {
            const row = document.createElement('div');
            row.className = 'ia-mstat';
            let detail;
            if (item.type === 'books') detail = item.current == null ? `Meta: concluir ${item.goal} HQ(s) · exige finalizar HQ(s)` : `${item.current}/${item.goal} HQ(s) concluída(s) · restante: ${item.remaining}`;
            else if (item.current == null) detail = `Meta: ${item.goal} páginas · progresso oficial não disponível; automação não será iniciada`;
            else detail = `${item.current}/${item.goal} páginas · faltam ${item.remaining}`;
            if (item.requiresContext) detail += ' · abra a HQ/facção exigida';
            row.textContent = `${item.title.slice(0, 110)} — ${detail}`;
            box.appendChild(row);
        });
    }
    // A automação de missões só pode começar dentro do leitor real.
    // Na página do evento, frações como 22/25 podem ser confundidas com
    // contadores de página pelo detector genérico do leitor.
    function isInkReaderRoute() {
        const path = String(location.pathname || '').toLowerCase();
        return /^\/(?:ler|leitor|reader)(?:\/|$)/.test(path);
    }
    function toggleEventMissionRun() {
        if (EVENT_MISSIONS.active) {
            EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
            if (running) stop('Missões pausadas.');
            paintEventMissions(); return;
        }
        const items = scanEventMissions(true);
        if (!items.length) { setStatus('Abra o evento e deixe os cartões de missão visíveis para detectar os objetivos.'); return; }
        if (!isInkReaderRoute()) {
            setStatus('Missões detectadas. Para iniciar sem ficar preso na tela do evento, abra uma HQ, entre no leitor e clique em “Ler para cumprir missões” novamente.');
            return;
        }
        const actionable = items.filter(x => x.type === 'pages' && x.eligible && x.remaining != null && x.remaining > 0);
        const remaining = actionable.reduce((m, x) => Math.max(m, x.remaining), 0);
        if (remaining <= 0) {
            const hasUnknown = items.some(x => x.type === 'pages' && x.remaining == null);
            setStatus(hasUnknown ? 'O evento não expôs o progresso oficial das páginas. Atualize o evento ou confira o contador antes de iniciar.' : 'Não há meta de páginas com progresso confirmado para automatizar. Metas de conclusão de HQ precisam ser finalizadas no fluxo normal.');
            return;
        }
        const today = (cfg.stats.days[dkey()] || {}).pages || 0;
        EVENT_MISSIONS.target = today + remaining;
        EVENT_MISSIONS.active = true;
        if (!running) mainLoop();
        setStatus(`🎯 Leitura iniciada · ${remaining} página(s) restantes conforme o contador do evento; a conclusão de HQs é acompanhada separadamente. Ritmo fixo: 10 s por página para dar margem ao registro do Ink.`);
        paintEventMissions();
    }

    function statTick() {
        STAT.n++;
        const today = dkey();
        if (STAT.day !== today) { STAT.day = today; STAT.seen.clear(); }
        if (running && !paused()) {
            const t = dayOf(dkey()); t.secs++;
            const k = metaKey(readState());
            if (k && !STAT.seen.has(k)) { STAT.seen.add(k); if (STAT.seen.size > 1) t.pages++; }
            if (STAT.n % 5 === 0) mediaMeta();
        }
        if (running && STAT.n % 10 === 0) { pruneStats(); saveCfg(); }
        if (running && cfg.tab === 'more' && !cfg.min && !document.hidden && STAT.n % 3 === 0) statsPaint();
        if (STAT.n % 3 === 0) scanEventMissions();
        if (EVENT_MISSIONS.active && running) {
            if (!isInkReaderRoute()) {
                EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
                stop('Missões pausadas: você saiu do leitor. Abra uma HQ para continuar.');
                scanEventMissions();
                return;
            }
            const pages = (cfg.stats.days[dkey()] || {}).pages || 0;
            if (pages >= EVENT_MISSIONS.target) {
                EVENT_MISSIONS.active = false; EVENT_MISSIONS.target = 0;
                stop('✓ Meta local de leitura atingida. Atualize o evento e confirme o progresso oficial antes de coletar recompensas.');
                scanEventMissions();
            }
        }
    }
    setInterval(statTick, 1000);
    // A tela "HQ finalizada" surge após avançar da última página; tanto
    // "Ler a próxima" quanto sair passam por esse mesmo estado final.
    observeFinishedBooks();

    // Resgate automático: só aciona cartões oficialmente marcados como prontos.
    const EVENT_AUTO_CLAIM = { observer: null, states: new WeakMap(), started: false };
    function processReadyEventClaims() {
        if (!document.body) return;
        let buttons = [];
        try { buttons = document.querySelectorAll('.event-mission.is-ready .event-mission__claim'); } catch (e) { return; }
        for (const button of buttons) {
            if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') continue;
            try { if (!button.getClientRects().length) continue; } catch (e) { continue; }
            const card = button.closest('.event-mission');
            if (!card || !card.classList.contains('is-ready')) continue;
            let state = EVENT_AUTO_CLAIM.states.get(button);
            if (state && (state.done || state.pending || state.failed)) continue;
            if (!state) { state = { attempts: 0, pending: false, done: false, failed: false }; EVENT_AUTO_CLAIM.states.set(button, state); }
            state.pending = true; state.attempts++;
            try { button.click(); } catch (e) { state.pending = false; state.failed = true; logErr('event-auto-claim', e); continue; }
            // Aguarda o próprio site atualizar o cartão; no máximo duas tentativas.
            setTimeout(() => {
                const stillReady = button.isConnected && card.isConnected && card.classList.contains('is-ready') && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
                state.pending = false;
                if (!stillReady) { state.done = true; return; }
                if (state.attempts < 2) setTimeout(processReadyEventClaims, 1200);
                else { state.failed = true; console.warn('[Ink] O evento não confirmou o resgate automático; verifique a coleta.'); }
            }, 3500);
        }
    }
    function observeReadyEventClaims() {
        if (EVENT_AUTO_CLAIM.started || !document.body) return;
        EVENT_AUTO_CLAIM.started = true;
        EVENT_AUTO_CLAIM.observer = new MutationObserver(coalesce(processReadyEventClaims, 250));
        EVENT_AUTO_CLAIM.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled'] });
        processReadyEventClaims();
    }
    observeReadyEventClaims();

    /* ---- Backup das configurações ---- */
    async function backupExport() {
        const ta = $('ink-bk'); if (!ta) return;
        let orderCfg = {}; try { orderCfg = JSON.parse(localStorage.getItem('ink_ord_cfg') || '{}'); } catch (e) { }
        const { musicKey: _omitKey, ...cfgOut } = cfg;   // a chave do Apps Script não vai no backup
        const text = JSON.stringify({ app: 'ink-leitor', schema: 3, v: VERSION, exportedAt: new Date().toISOString(), cfg: cfgOut, music: MUS.list, order: orderCfg });
        ta.value = text;
        const ok = await copyText(text);
        let downloaded = false;
        if (nativeApp()) { try { window.InkNative.share(text); } catch (e) { } }
        else {
            try {
                const u = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                const a = document.createElement('a'); a.href = u; a.download = `ink-backup-${VERSION}.json`;
                document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); downloaded = true;
            } catch (e) { }
        }
        setStatus([ok ? '📋 Backup copiado' : '', downloaded ? '💾 arquivo JSON baixado' : ''].filter(Boolean).join(' · ') || '💾 Backup gerado na caixa acima.');
    }
    async function backupImport() {
        const ta = $('ink-bk'); if (!ta) return;
        try {
            const j = JSON.parse(ta.value.trim());
            if (!j || j.app !== 'ink-leitor' || !isRecord(j.cfg)) throw new Error('não parece um backup do Ink');
            const keepKey = cfg.musicKey;
            mergeConfig(j.cfg, true);
            if (!Object.prototype.hasOwnProperty.call(j.cfg, 'musicKey')) cfg.musicKey = keepKey;
            if (Array.isArray(j.music)) { try { localStorage.setItem('ink_music_list', JSON.stringify(j.music)); } catch (e) { } }
            if (j.order && typeof j.order === 'object') { try { localStorage.setItem('ink_ord_cfg', JSON.stringify(j.order)); } catch (e) { } }
            if (!await saveCfgDurable()) throw new Error('não consegui gravar o backup no armazenamento do navegador');
            setStatus('✓ Backup restaurado. Recarregando…');
            setTimeout(() => location.reload(), 700);
        } catch (e) { setStatus('⚠ Backup inválido: ' + (e.message || e)); }
    }

    /* ---- Tela cheia (app: esconde as barras do Android; navegador: Fullscreen API) ---- */
    function applyFull() {
        if (window.InkNative && typeof window.InkNative.fullscreen === 'function') {
            try { window.InkNative.fullscreen(!!cfg.full); } catch (e) { }
            return;
        }
        try {
            if (cfg.full && !document.fullscreenElement) document.documentElement.requestFullscreen();
            else if (!cfg.full && document.fullscreenElement) document.exitFullscreen();
        } catch (e) { }
    }
    function toggleFull() { cfg.full = !cfg.full; saveCfg(); applyFull(); refreshPanel(); }

    /* ================================================================== *
     * 12b. ATUALIZAÇÃO (compara com o content.js do GitHub)
     *  Extensão: o botão "Atualizar" pede ao bg.js para baixar o arquivo novo; depois F5.
     *  App (APK): a ponte nativa baixa e recarrega a página sozinha.
     *  Sem nenhum dos dois (Tampermonkey): baixa o arquivo como fallback.
     * ================================================================== */
    const UPD_URL = 'https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/content.js';
    const UPD = { text: '', ver: '', log: null };
    const vnum = v => String(v).split('.').map(n => parseInt(n, 10) || 0);
    const vGt = (a, b) => {
        const x = vnum(a), y = vnum(b);
        for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
        return false;
    };

    let updSeq = 0;
    const updWait = new Map();
    window.addEventListener('message', e => {
        const d = e.data;
        if (e.source !== window || !d || !d.inkUpdRes) return;
        const f = updWait.get(d.inkUpdRes);
        if (f) { updWait.delete(d.inkUpdRes); f(d); }
    });
    function extSync() {   // pede ao bg.js / app para baixar e registrar o script novo
        return new Promise((res, rej) => {
            const id = ++updSeq;
            const t = setTimeout(() => { updWait.delete(id); rej(new Error('sem extensão')); }, 12000);
            updWait.set(id, d => { clearTimeout(t); d.err ? rej(new Error(d.err)) : res(d.data); });
            window.postMessage({ inkUpd: id }, '*');
        });
    }
    function downloadNew() {
        const url = URL.createObjectURL(new Blob([UPD.text], { type: 'text/javascript' }));
        const a = document.createElement('a'); a.href = url; a.download = 'content.js';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setStatus('Baixado como content.js. Troque o arquivo e recarregue.');
    }
    async function applyUpdate() {
        // PC e APK Android: guarda a versão nova e recarrega a página.
        // No próximo carregamento, o bootstrap executa a cópia guardada antes desta versão embutida.
        if (window.__INK_PC__ || window.InkNative) {
            if (!UPD.text || !UPD.ver) { setStatus('⚠ Toque em verificar atualização e tente de novo.'); return; }
            try { localStorage.setItem('ink_pc_hot', JSON.stringify({ ver: UPD.ver, text: UPD.text })); }
            catch (e) { setStatus('⚠ Não consegui guardar a atualização. Feche e abra o programa.'); return; }
            setStatus('✓ Atualizado! Reiniciando…');
            setTimeout(() => location.reload(), 600);
            return;
        }
        // Android without the native install bridge: download directly, no 12-second extension wait.
        if (/Android/i.test(navigator.userAgent) && UPD.text) {
            downloadNew();
            setStatus('⬇ content.js baixado. Importe/substitua no gerenciador de scripts e recarregue. Aplicação automática exige suporte do APK.');
            return;
        }
        setStatus('⏳ Atualizando…');
        try {
            const r = await extSync();
            if (r && r.ok) setStatus(r.src === 'app' ? '✓ Atualizado! Recarregando…' : `✓ Atualizado (${r.src}). Aperte F5 para aplicar.`);
            else setStatus('⚠ Ative "Permitir scripts de usuário" nos Detalhes da extensão e tente de novo.');
        } catch (e) {
            // A ponte InkNative pode existir para compartilhar/tela cheia, sem implementar atualização.
            // Se o comando inkUpd não responder, não bloqueia o fallback de download por causa disso.
            if (UPD.text) {
                downloadNew();
                setStatus('⬇ O app não respondeu ao pedido de instalação. Solicitei o download de content.js; importe o arquivo no gerenciador de scripts e recarregue o Ink. A instalação automática exige suporte no APK.');
            } else {
                setStatus('⚠ ' + (e.message || e));
            }
        }
    }

    const hideUpd = () => { const b = $('ink-upd'); if (b) b.hidden = true; };
    function showUpd() {
        const b = $('ink-upd'); if (!b) return;
        b.textContent = '';
        const s = document.createElement('span'); s.textContent = `⬆ Nova versão ${UPD.ver} · ver novidades`; s.style.cursor = 'pointer'; s.onclick = () => openNews();
        const dl = document.createElement('button'); dl.className = 'ia-upd-b'; dl.textContent = 'Atualizar';
        dl.onclick = applyUpdate;
        const x = document.createElement('button'); x.className = 'ia-upd-b'; x.textContent = '✕'; x.title = 'Ignorar esta versão';
        x.onclick = () => { cfg.updSkip = UPD.ver; saveCfg(); hideUpd(); };
        b.append(s, dl, x);
        b.hidden = false;
    }
    // O arquivo precisa terminar com o marcador de fim e compilar. Evita instalar uma cópia cortada.
    function validScript(t) {
        if (typeof t !== 'string' || t.length < 20000) return false;
        if (!t.trimEnd().endsWith('/*' + 'INK_EOF' + '*/')) return false;
        try { new Function(t); } catch (e) { if (e instanceof SyntaxError) return false; }   // CSP pode bloquear Function: aí só vale o marcador
        return true;
    }
    async function checkUpdate(manual) {
        try {
            if (manual) setStatus('🔄 Verificando atualização…');
            const r = await fetch(UPD_URL + '?t=' + Date.now(), { cache: 'no-store' });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const t = await r.text();
            if (!validScript(t)) throw new Error('arquivo do GitHub incompleto/cortado, não vou atualizar');
            const m = /const VERSION = '([\d.]+)'/.exec(t);
            if (!m) throw new Error('versão não encontrada no arquivo');
            UPD.text = t; UPD.ver = m[1]; UPD.log = parseCL(t);
            newsDot(); if ($('ink-news')) renderNews();
            if (vGt(m[1], VERSION)) {
                if (manual || cfg.updSkip !== m[1]) showUpd();
                if (manual) setStatus(`⬆ Nova versão ${m[1]} disponível`);
            } else {
                hideUpd();
                if (manual) setStatus(`✓ Já está na versão mais recente (${VERSION})`);
            }
        } catch (e) { if (manual) setStatus('⚠ Não consegui verificar: ' + (e.message || e)); }
    }


    /* ================================================================== *
     * 12b. NOVIDADES (o que veio de novo)
     *  A lista abaixo é lida também do arquivo NOVO no GitHub, então o painel
     *  mostra as novidades ANTES de você atualizar.
     *  REGRA: ao subir a versão, adicione uma entrada NO TOPO e mantenha JSON válido
     *  (aspas duplas, sem vírgula sobrando) entre os marcadores CL_START e CL_END.
     * ================================================================== */
    /*CL_START*/
    const CHANGELOG = [
        { "v": "4.20.46", "d": "2026-12-03", "t": [
            "Menos CPU: a detecção do contador de páginas, do botão de próximo capítulo e dos pop-ups do site passou a testar o texto antes de consultar estilos e posição dos elementos",
            "O comportamento é o mesmo; a leitura e o preparo só ficam mais leves, principalmente em celulares"
        ] },
        { "v": "4.20.45", "d": "2026-12-03", "t": [
            "Corrige o avanço por clique/toque: o clique agora atravessa o painel do Ink em vez de cair nele quando ele cobre o ponto de toque",
            "Corrige a mensagem \"Você parou em: undefined\" quando o ponto salvo não tinha rótulo",
            "No PC o painel fica translúcido durante a leitura e volta ao normal ao passar o mouse",
            "A contagem da missão de páginas não roda com a aba oculta"
        ] },
        { "v": "4.20.44", "d": "2026-12-03", "t": [
            "Remove o modo Ansiedade, que não tinha mais efeito desde o ritmo fixo de 10 s",
            "O modo Menina vem desligado por padrão em novas instalações (quem já usa mantém a escolha)",
            "O backup não inclui mais a chave do Apps Script; ao importar, a chave atual é preservada",
            "Novo atalho Alt+Shift+M para minimizar ou expandir o painel",
            "Abas do painel com aria-selected e painéis com role=tabpanel, melhorando leitores de tela",
            "A verificação de pop-ups do site pausa com a aba oculta, gastando menos bateria"
        ] },
        { "v": "4.20.43", "d": "2026-12-03", "t": [
            "Corrige a busca do botão de próximo capítulo por rel=next/aria-label, que nunca encontrava nada",
            "Atalhos Alt+Shift+I/J, Refazer pendentes e Voltar preparo agora respeitam a exclusão com o Auto Mangá/HQ",
            "Importar backup passa a gravar com carimbo novo, evitando que uma cópia antiga do IndexedDB sobrescreva o backup",
            "A varredura de missões não percorre mais a página inteira dentro do leitor nem com a aba oculta (menos CPU/bateria)",
            "Textos corrigidos: ritmo de 10 s por página e remoção de atalho de velocidade que não existe mais"
        ] },
        { "v": "4.20.42", "d": "2026-11-29", "t": [
            "Corrige: depois de aparecer \"HQ finalizada\" no painel, a próxima leitura não iniciava (o script lia o próprio texto do painel como se fosse a tela do site)",
            "Menos uso de CPU e bateria: os avisos de fim de HQ e de missão pronta rodam no máximo 4 vezes por segundo",
            "Remove código sem uso"
        ] },
        { "v": "4.20.41", "d": "2026-11-29", "t": [
            "A espera automática passa para 10 segundos por página, acima do padrão de 8 segundos usado pelo leitor do Ink no registro normal",
            "No modo de rolagem, identifica primeiro a imagem/página realmente visível e reinicia a contagem ao trocar de imagem",
            "A rolagem automática mantém ritmo fixo, sem acelerações ou reversões do modo Ansiedade",
            "O contador mostra o tempo restante correto e o modo de missões informa o novo ritmo"
        ] },
        { "v": "4.20.40", "d": "2026-11-29", "t": [
            "A tela HQ FINALIZADA encerra a rolagem mesmo se o botão Ler a próxima não for detectado na primeira verificação",
            "Não percorre comentários ou recomendações como se fossem páginas do quadrinho",
            "Auto-próx usa o botão Ler a próxima e informa quando ele não responde"
        ] },
        { "v": "4.20.39", "d": "2026-11-29", "t": [
            "No modo de rolagem, segura cada página/imagem por pelo menos 5 segundos antes de continuar",
            "Reconhece o botão Ler a próxima na tela HQ FINALIZADA e deixa de rolar comentários/recomendações como se fossem páginas do quadrinho",
            "Impede iniciar o leitor fora de uma tela de leitura válida"
        ] },
        { "v": "4.20.35", "d": "2026-11-29", "t": [
            "Leitura automática mantém cada página por cerca de 5 s, inclusive no modo de missões, para dar tempo ao Ink de registrar"
        ] },
        { "v": "4.20.34", "d": "2026-11-29", "t": [
            "O controle de velocidade do Ler sozinho agora fica logo abaixo do botão de ler, com o nome Velocidade da leitura, em vez de ficar escondido no fim da aba"
        ] },
        { "v": "4.20.33", "d": "2026-11-29", "t": [
            "A janela O que há de novo passa a mostrar as versões 4.20.31 e 4.20.32, que estavam sem registro"
        ] },
        { "v": "4.20.32", "d": "2026-11-29", "t": [
            "Corrigida a rolagem automática: durante o Ler sozinho, o painel do Ink não rola mais para baixo sozinho quando está por cima do centro da tela",
            "A leitura passa a rolar apenas a página do quadrinho, ignorando o painel e os demais elementos do próprio Ink"
        ] },
        { "v": "4.20.31", "d": "2026-11-29", "t": [
            "Corrigido: ao preparar o capítulo ou restaurar o preparo anterior, a leitura em voz alta agora é realmente parada antes de começar"
        ] },
        { "v": "4.20.28", "d": "2026-11-29", "t": [
            "No Android, Atualizar baixa content.js imediatamente em vez de esperar por uma extensão/bridge que não responde",
            "Aviso explica que instalação automática exige suporte do APK"
        ] },
        { "v": "4.20.27", "d": "2026-11-29", "t": [
            "O APK Android passa a usar o mesmo mecanismo de atualização persistente do PC, sem depender da resposta inkUpd da extensão",
            "A nova versão é guardada no localStorage e executada automaticamente após recarregar a página; a cópia embutida é substituída quando receber uma versão igual ou mais nova",
            "Se o comando nativo não responder em ambientes sem suporte a atualização persistente, o script solicita o download de content.js como alternativa"
        ] },
        { "v": "4.20.26", "d": "2026-11-29", "t": [
            "Após atualizar pelo app no celular, o leitor recarrega automaticamente para aplicar a versão nova, como no PC",
            "Mostra aviso de reinicialização antes de reabrir a página do leitor"
        ] },
        { "v": "4.20.25", "d": "2026-11-29", "t": [
            "Painel no celular mais compacto: reduzidos a altura máxima e o espaço ocupado pela navegação",
            "Controles e recursos continuam acessíveis pela rolagem interna, sem alterar o layout do computador"
        ] },
        { "v": "4.20.24", "d": "2026-11-29", "t": [
            "Corrigida a identificação da versão no cabeçalho do userscript, que estava diferente da versão interna",
            "Mantida a proteção da leitura automática contra encerramento prematuro após falhas temporárias de avanço"
        ] },
        { "v": "4.20.23", "d": "2026-11-29", "t": [
            "Corrigida a leitura automática que encerrava após apenas 3 falhas de avanço",
            "Agora revalida os contadores e tenta novamente antes de desistir, tolerando atrasos do leitor no Android"
        ] },
        { "v": "4.20.21", "d": "2026-11-29", "t": [
            "Adicionado resgate automático de recompensas para missões oficialmente marcadas como prontas",
            "O painel aguarda a atualização do evento e limita as tentativas para evitar cliques duplicados",
            "O código não altera XP nem contadores: a confirmação continua sendo feita pelo próprio Ink"
        ] },
        { "v": "4.20.20", "d": "2026-11-29", "t": [
            "Missões de conclusão de HQ agora avançam ao detectar a tela oficial HQ finalizada",
            "A conclusão é reconhecida antes da escolha entre Ler a próxima e sair, sem contar páginas comuns",
            "O título da HQ impede que a mesma tela final seja contabilizada duas vezes durante a sessão"
        ] },
        { "v": "4.20.19", "d": "2026-11-28", "t": [
            "Corrigido o arraste das bolhas: os eventos de movimento e soltura acompanham o elemento que está sob o ponteiro",
            "O preparo agora reproduz a mudança de alvo durante o gesto, permitindo que o ordenador reconheça a posição de destino"
        ] },
        { "v": "4.20.18", "d": "2026-11-29", "t": [
            "Corrigido o clique em Ler sozinho para preservar a aba que já estava selecionada no painel",
            "O botão compacto de leitura usa a mesma proteção e não propaga o clique para a navegação",
            "Iniciar, pausar ou retomar a leitura não força a abertura da aba Mais"
        ] },
        { "v": "4.20.17", "d": "2026-11-29", "t": [
            "Corrigido o início das missões na página do evento: agora a leitura só começa dentro do leitor de HQ",
            "Evita confundir frações dos cartões do evento (como 22/25) com contadores de página do leitor",
            "Se sair do leitor durante uma missão, o modo de missão é pausado em vez de continuar preso na tela do evento",
            "A orientação do painel informa que é necessário abrir uma HQ e entrar no leitor antes de iniciar a missão",
            "Os objetivos detectados no evento são preservados ao navegar para o leitor, permitindo iniciar a missão sem perder a lista"
        ] },
        { "v": "4.20.16", "d": "2026-11-29", "t": [
            "Separadas missões de leitura de páginas e missões de conclusão de HQs/volumes",
            "O detector reconhece objetivos como Terminar 2 HQs e apresenta o progresso sem convertê-los em páginas",
            "A automação de leitura só inicia com progresso de páginas exposto pelo evento; metas sem contador e metas de conclusão de HQ não iniciam leitura genérica",
            "O encerramento informa que a meta local precisa ser confirmada no contador oficial do evento"
        ] },
        { "v": "4.20.15", "d": "2026-11-29", "t": [
            "Corrigida a detecção de missões: agora examina cartões menores, iframes de mesma origem e shadow roots abertos",
            "Reconhecimento de metas de leitura com variações de texto e progresso exposto em barras ou frações",
            "Metas de facção, herói e coleção também entram no acompanhamento, respeitando a necessidade de abrir o conteúdo correto",
            "A varredura manual força uma nova leitura da página do evento antes de iniciar a automação"
        ] },
        { "v": "4.20.29", "d": "2026-11-29", "t": [
            "Corrigida a busca do botão Próximo capítulo com textos normalizados, rótulos acessíveis e links rel=next",
            "A leitura automática agora tenta reconhecer botões de capítulo com variações de texto e elementos de ícone"
        ] },
        { "v": "4.20.14", "d": "2026-11-29", "t": [
            "Adicionado detector genérico de missões de leitura em eventos do Ink, sem depender do nome do evento",
            "O painel identifica metas de páginas e exibe progresso quando o próprio evento disponibiliza um contador",
            "Novo modo Ler para cumprir missões usa a leitura existente e para ao atingir a meta estimada; recompensas continuam no fluxo oficial"
        ] },
        { "v": "4.20.13", "d": "2026-11-28", "t": [
            "Painel de missão voltou a contar páginas também durante a navegação manual, sem exigir que Ler sozinho esteja ligado",
            "Ativar uma missão não inicia mais a leitura automática por conta própria",
            "Ao concluir a meta, o painel atualiza o progresso e encerra a leitura automática somente se ela estiver em execução"
        ] },
        { "v": "4.20.12", "d": "2026-11-28", "t": [
            "Corrigida a largura efetiva do painel no computador: a regra compacta antiga não reduz mais o Painel 2.0",
            "Aumentado o espaço útil da área de conteúdo e estabilizadas as colunas da navegação lateral",
            "Ajustados cabeçalho, rolagem interna e barra inferior para evitar atalhos cortados em telas menores"
        ] },
        { "v": "4.20.11", "d": "2026-11-28", "t": [
            "Painel 2.0 reconstruído com identidade visual Avengers: Doomsday em acabamento verde metálico e grafite",
            "Navegação lateral no computador e barra inferior no celular, com conteúdo organizado e responsivo",
            "Preservadas as funções existentes, os identificadores dos controles e os mecanismos do organizador"
        ] },
        { "v": "4.20.10", "d": "2026-11-28", "t": [
            "Corrigida a aplicação das skins: a seleção agora funciona independentemente do botão legado Menina",
            "Impedida a classe visual antiga boy de sobrescrever as cores das skins selecionadas",
            "O painel e a janela de novidades passam a aplicar a mesma skin ativa imediatamente"
        ] },
        { "v": "4.20.9", "d": "2026-11-28", "t": [
            "Corrigida a detecção do layout do painel em dispositivos com toque, inclusive tablets e computadores com tela sensível ao toque",
            "O painel agora atualiza o layout automaticamente ao redimensionar a janela ou girar o celular/tablet",
            "Evitado manter o painel preso ao modo celular ou computador depois de uma mudança de orientação ou tamanho"
        ] },
        { "v": "4.20.8", "d": "2026-11-28", "t": [
            "Adicionada a skin Avengers: Doomsday ao seletor de aparência",
            "Visual inspirado na identidade verde metálica, aço envelhecido e capa verde escura associada ao Doutor Destino",
            "Aplicados acabamento metálico, brilho verde discreto e cartões escuros no painel e na janela de novidades",
            "Mantida a adaptação da skin para celular, tablet e computador, sem imagens pesadas ou animações contínuas"
        ] },
        { "v": "4.20.7", "d": "2026-11-28", "t": [
            "Adicionadas cinco novas skins: Dark Neon, Clean White, AMOLED, Cyberpunk e Sakura, mantendo Gatinha e Lobo",
            "Seletor de skins agora usa grade responsiva com prévia de cores e indicação acessível da opção ativa",
            "No celular, aumentadas as áreas de toque e respeitadas as margens seguras da tela",
            "No PC, painel mais largo e compacto, com realce visual ao passar o mouse",
            "Ajustados o painel e a janela de novidades para telas estreitas e modo paisagem"
        ] },
        { "v": "4.20.6", "d": "2026-11-28", "t": [
            "Criado o SmartOrganizer como coordenador único das operações de ordenação",
            "Auto Mangá/HQ e Preparar capítulo agora compartilham exclusão mútua para impedir operações concorrentes",
            "Mantidos os módulos internos de arraste, confirmação, recuperação, checkpoints e auditoria",
            "A auditoria final agora informa explicitamente quando ainda existem páginas com falha pendentes"
        ] },
        { "v": "4.20.5", "d": "2026-11-28", "t": [
            "Ritmo adaptativo agora considera o tempo real entre o início do arraste e a confirmação do movimento; respostas lentas reduzem o ritmo mesmo quando o gesto acaba funcionando",
            "Cada movimento continua aguardando a posição nova ficar estável antes de iniciar o próximo",
            "Preparar capítulo confere a ordem real das miniaturas com o mesmo algoritmo de HQ/Mangá antes de permitir salvar a página",
            "Se a verificação da ordem falhar, a página entra no fluxo de recuperação automática com até duas novas tentativas",
            "O fechamento do capítulo só considera concluídas as páginas efetivamente salvas ou confirmadas como vazias; falhas permanecem como pendências"
        ] },
        { "v": "4.20.4", "d": "2026-11-28", "t": [
            "Os três ritmos de arraste agora são realmente utilizados: moderado, lento e extra lento",
            "Auto Mangá/HQ, Preparar capítulo e Desfazer começam no ritmo lento equilibrado",
            "Quando o Ink não confirma um arraste, a próxima tentativa usa um ritmo mais lento",
            "Após 12 movimentos confirmados, o sistema testa gradualmente um ritmo mais rápido",
            "Reduzidos os tempos dos gestos sem retirar a confirmação de posição e a espera de estabilização"
        ] },
        { "v": "4.20.3", "d": "2026-11-28", "t": [
            "Preparar capítulo agora aguarda 900 ms após localizar a página antes de abrir o organizador",
            "Espera 1,1 s após abrir Arrumar as bolhas e exige 850 ms de estabilidade das miniaturas",
            "Aguarda 1,2 s antes de salvar e 1,1 s depois do fechamento do organizador",
            "A pausa entre páginas foi aumentada de no máximo 180 ms para 2,6 s, seguida de 1,4 s após a troca",
            "Páginas puladas e páginas com falha também recebem intervalos seguros antes de avançar",
            "O arraste extra lento da versão anterior foi mantido e continua sendo usado no preparo do capítulo"
        ] },
        { "v": "4.20.2", "d": "2026-11-28", "t": [
            "Auto Mangá/HQ e Preparar capítulo agora usam por padrão o ritmo extra lento de arraste",
            "Aumentado o tempo de pressão, a quantidade de passos e o intervalo entre movimentos do ponteiro",
            "Aumentadas as esperas para o Ink registrar a soltura e confirmar que a bolha estabilizou na nova posição",
            "Desativada qualquer aceleração automática: o ritmo permanece lento durante toda a execução",
            "Aumentado o intervalo entre tentativas quando um arraste não é reconhecido"
        ] },
        { "v": "4.20.1", "d": "2026-11-28", "t": [
            "Arraste das bolhas desacelerado: mantém o ponteiro pressionado, percorre o caminho em vários passos e aguarda o site registrar cada movimento",
            "A confirmação agora exige que a bolha permaneça na nova posição antes de iniciar o próximo arraste",
            "Desativados os saltos de várias posições e a aceleração automática após acertos; o sorter move uma posição por gesto para priorizar confiabilidade",
            "Cada tentativa recalcula a posição real da bolha, evitando continuar com índices antigos durante animações",
            "Aumentado o limite de movimentos por bolha para páginas com muitas miniaturas"
        ] },
        { "v": "4.20.0", "d": "2026-11-28", "t": [
            "Checkpoint do preparo agora é gravado imediatamente antes de avançar página; o progresso não depende do debounce comum das configurações",
            "Persistência reforçada: tenta localStorage, usa IndexedDB como cópia de segurança quando necessário e recupera a cópia mais recente na próxima abertura",
            "Se o armazenamento local estiver cheio, cria uma cópia compacta preservando o estado e as páginas pendentes, priorizando o progresso sobre históricos e snapshots antigos",
            "Remove a duplicação dos snapshots durante o preparo; o histórico de desfazer é consolidado ao concluir",
            "Adicionada recuperação automática de falhas transitórias do controlador, Bubble Zoom e abertura do organizador, com até duas novas tentativas por página",
            "Reduzida a frequência das buscas amplas do contador, da engrenagem e da linha de varredura para diminuir o uso de CPU",
            "Relatório inclui tentativas de recuperação e estado do armazenamento"
        ] },
        { "v": "4.19.0", "d": "2026-11-28", "t": [
            "Preparo não marca mais páginas como vazias quando o contador, a varredura ou a engrenagem falham; erros de detecção ficam como pendências para revisão",
            "A espera da varredura agora depende da estabilidade do contador e da linha de leitura; a engrenagem é localizada em uma etapa separada",
            "Busca do controlador reforçada com sliders, atributos acessíveis, rótulos de página e tentativas seguras de revelar os controles",
            "Congelamento registra todas as barras alteradas e restaura os estilos mesmo quando o site recria o controlador",
            "Relatório copiável inclui diagnóstico do controlador e progresso visual acompanha as páginas concluídas"
        ] },
        { "v": "4.18.6", "d": "2026-11-28", "t": [
            "A detecção do contador agora aceita contador simples, contador combinado, rótulos de página e atributos acessíveis do leitor",
            "A busca também examina nós de texto dentro de barras com vários botões e reduz varreduras repetidas do DOM",
            "O congelamento visual da barra só começa depois que o contador é localizado, evitando esconder o próprio controle usado pelo preparo",
            "O leitor recebe um evento de movimento não clicável para revelar controles por hover, sem avançar a página"
        ] },
        { "v": "4.18.5", "d": "2026-11-28", "t": [
            "Corrigido o contador de páginas que deixava de ser reconhecido quando o preparo congelava a barra do leitor",
            "O contador original continua legível internamente mesmo com a barra transparente; se o site recriar a barra, a busca é refeita",
            "Mantido o congelamento visual da barra para evitar que ela se mova durante o preparo"
        ] },
        { "v": "4.18.4", "d": "2026-11-28", "t": [
            "Preparar capítulo agora processa cada página uma única vez, sem a pré-varredura duplicada que atrasava o início",
            "A detecção aceita o contador da página mesmo quando o site não mostra o contador separado de balões",
            "Páginas em que o ordenador abre sem tiles são registradas como vazias, não como falhas"
        ] },
        { "v": "4.18.3", "d": "2026-11-28", "t": [
            "Toques, cliques, arrastes e rolagens dentro do painel do Ink não pausam mais a leitura automática",
            "A leitura inicia sem herdar a pausa do toque ou atalho usado para acioná-la; interações na página continuam pausando normalmente",
            "O botão Pausar e os atalhos de controle continuam funcionando"
        ] },
        { "v": "4.18.2", "d": "2026-11-28", "t": [
            "Configurações e backups agora passam pela mesma validação, aceitando apenas campos conhecidos e corrigindo valores inválidos",
            "Reduzido o polling agressivo durante arrastes e esperas do preparo para diminuir o uso de CPU",
            "Corrigida uma condição de corrida na criação do worker OCR quando o idioma é alterado durante o carregamento",
            "Adicionadas verificações para capturas e imagens inválidas antes de executar o OCR",
            "Falhas na inicialização e na limpeza do preparo agora encerram o estado de execução com mais segurança"
        ] },
        { "v": "4.16.1", "d": "2026-11-27", "t": [
            "Preparar capítulo agora espera a linha vermelha de varredura do site terminar antes de continuar a página",
            "Só depois que a varredura acaba e os balões aparecem é que o preparo abre o Arrumar as bolhas; páginas sem balões continuam sendo puladas sem travar",
            "Vale também para o botão Voltar preparo"
        ] },
        { "v": "4.16.0", "d": "2026-11-27", "t": [
            "Mega atualização: simulação de preparo sem salvar, estimativa de bolhas que mudariam e tempo por página",
            "Relatório copiável, lista de páginas com falha, refazer somente pendentes, barra de progresso e tempo restante",
            "Atalhos Alt+Shift+I/K/J para iniciar, parar e continuar; aviso sonoro e notificações opcionais",
            "Fila de capítulos da obra com preparo em sequência, retomada automática e ritmo adaptativo do arraste",
            "Histórico por obra, retomada da leitura, marcadores, lista Ler depois e metas diárias com sequência",
            "Backup completo em JSON: inclui fila, progresso, relatórios, histórico, marcadores, favoritos e configurações",
            "Snapshots por página e botão Voltar para restaurar o estado anterior do preparo; temporizadores e observadores são limpos ao concluir"
        ] },
        { "v": "4.15.0", "d": "2026-11-27", "t": [
            "Fila de capítulos e preparo em sequência para os capítulos listados na página da obra",
            "Preparo da obra inteira com retomada após navegar ou reabrir o Ink e estimativa de ritmo baseada no histórico"
        ] },
        { "v": "4.14.0", "d": "2026-11-27", "t": [
            "Preparo avançado: simulação, medição por página, relatório de falhas, refazer pendentes, progresso e ETA",
            "Atalhos de preparo, histórico de ordem por página e restauração do preparo anterior",
            "Limpeza dos timers/observers do preparo ao parar, terminar ou falhar"
        ] },
        { "v": "4.13.18", "d": "2026-11-27", "t": [
            "Corrigido o histórico do painel de novidades: a lista agora inclui a nota da versão 4.13.17, que estava ausente",
            "A versão 4.13.18 também registra esta correção para que o programa detecte a atualização e mostre a novidade"
        ] },
        { "v": "4.13.17", "d": "2026-11-27", "t": [
            "Auto Mangá: organiza os quadros por faixas, de cima para baixo e da direita para a esquerda, considerando quadros de tamanhos diferentes",
            "Modo HQ mantém a lógica anterior; prévia, desfazer e controles do ordenador continuam disponíveis"
        ] },
        { "v": "4.13.16", "d": "2026-11-27", "t": [
            "Leitura automática mais leve: assinatura visual e verificação do botão de próximo capítulo agora usam caches curtos",
            "Menos varreduras repetidas da página ao procurar o modal de bolhas e a lista de capítulos"
        ] },
        { "v": "4.13.15", "d": "2026-11-27", "t": [
            "Preparar capítulo pula as páginas que já ficaram salvas num preparo anterior (se sobraram só algumas, refaz só elas). \"Recomeçar do zero\" continua refazendo tudo",
            "Novo botão \"Parar se as Tintas acabarem\" (desligado por padrão): quando o site avisa que as Tintas de hoje caíram, o preparo para depois de salvar a página e você continua depois em Continuar"
        ] },
        { "v": "4.13.14", "d": "2026-11-27", "t": [
            "A barra de páginas do site não avança mais com o Preparar capítulo ligado: acha a faixa inteira (número + barra deslizante), copia o valor da barra e, se não achar, congela pelo menos o número"
        ] },
        { "v": "4.13.13", "d": "2026-11-27", "t": [
            "A barra de páginas congelada durante o preparo agora fica mesmo parada na tela: antes a cópia seguia a barra original e subia quando o site mudava o layout (ex.: ao aparecer 2/8 · 158/178)"
        ] },
        { "v": "4.13.12", "d": "2026-11-27", "t": [
            "Arrumar bolhas agora mostra quantas bolhas precisam mesmo ser movidas (\"Movendo 2 de 7 · as outras 5 já estão no lugar\"); as que já estão na ordem certa não são tocadas"
        ] },
        { "v": "4.13.11", "d": "2026-11-27", "t": [
            "Preparar capítulo no máximo: arraste rápido em 1 passo, conferências do site a cada ~2 ms e esperas mínimas ao carregar as bolhas e ao assentar a animação",
            "Se o arraste de 1 passo falhar, ele sobe sozinho para o ritmo médio/lento e volta ao rápido depois de acertar 10 vezes seguidas"
        ] },
        { "v": "4.13.10", "d": "2026-11-27", "t": [
            "No programa de PC, o botão Atualizar agora aplica a versão nova e reinicia a página sozinho, sem precisar fechar e abrir o programa"
        ] },
        { "v": "4.13.9", "d": "2026-11-27", "t": [
            "Arrumar bolhas mais rápido: move só as bolhas que estão fora do lugar (a maior sequência já certa fica parada), com bem menos arrastes por página",
            "Espera um pouco menos as bolhas carregarem ao abrir cada página"
        ] },
        { "v": "4.13.8", "d": "2026-11-27", "t": [
            "A barra de páginas do site (ex.: 109/178) fica parada enquanto o Preparar capítulo está ligado; o preparo segue arrumando as páginas normalmente e a barra volta ao normal quando ele termina"
        ] },
        { "v": "4.13.7", "d": "2026-11-27", "t": [
            "Preparar capítulo tenta trocar de página sem desligar e ligar o Bubble Zoom a cada página (mais rápido); se o site não aceitar, volta sozinho ao jeito anterior"
        ] },
        { "v": "4.13.6", "d": "2026-11-27", "t": [
            "Preparar capítulo e Auto Mangá/HQ no limite: arraste em 2 passos quase sem pausa e sem esperas fixas ao trocar de página e ao salvar",
            "Páginas sem balões esperam até 1 s (antes 1,5 s)"
        ] },
        { "v": "4.13.5", "d": "2026-11-27", "t": [
            "Preparar capítulo e Auto Mangá/HQ de novo mais rápidos: arraste com ainda menos passos e quase sem pausas, e conferências mais frequentes do site",
            "Páginas sem balões esperam até 1,5 s (antes 2,5 s) e as pausas ao trocar de página e ao salvar quase sumiram"
        ] },
        { "v": "4.13.4", "d": "2026-11-26", "t": [
            "Preparar capítulo e Auto Mangá/HQ ainda mais rápidos: o arraste das bolhas usa menos passos e esperas bem menores em todos os ritmos",
            "O preparo confere o site com mais frequência e espera menos ao trocar de página, ao carregar as bolhas e ao fechar a tela de arrumar",
            "Páginas sem balões agora esperam até 2,5 s (antes eram 4 s)"
        ] },
        { "v": "4.13.3", "d": "2026-11-26", "t": [
            "O painel não pula mais durante o Preparar capítulo: o status e a linha de progresso têm altura fixa (texto longo rola dentro da caixa)",
            "A linha Continuar não some quando o preparo começa, então nada se mexe de lugar",
            "O detalhe de cada posição das bolhas aparece só no status do topo; o painel só reescreve um texto quando ele realmente mudou"
        ] },
        { "v": "4.13.2", "d": "2026-11-26", "t": [
            "Preparar capítulo e Auto Mangá/HQ bem mais rápidos: o arraste das bolhas ficou mais curto, sem esperas fixas, e quando dá move a bolha direto para o lugar certo",
            "Se o arraste rápido falhar, ele volta sozinho para o modo lento e seguro, e depois de acertar várias vezes tenta o rápido de novo",
            "Páginas sem balões agora esperam até 4 s (antes eram 7 s) e as pausas entre as páginas ficaram menores"
        ] },
        { "v": "4.13.1", "d": "2026-11-26", "t": [
            "No programa de PC, o botão Atualizar não baixa mais arquivos: avisa para fechar e abrir"
        ] },
        { "v": "4.13.0", "d": "2026-11-26", "t": [
            "Mangá automático: o painel segue o botão MANGÁ do leitor do Ink",
            "Preparar capítulo confere o modo do site antes de começar"
        ] },
        { "v": "4.12.0", "d": "2026-11-26", "t": [
            "Novo botão Continuar: o preparo volta da página onde parou",
            "Recomeçar do zero agora pede um segundo toque, para evitar toque por engano"
        ] },
        { "v": "4.11.0", "d": "2026-11-26", "t": [
            "Novo botão Preparar capítulo: arruma e salva as bolhas página por página e volta para a página 1",
            "Páginas que não derem certo não são salvas e aparecem na lista para revisar"
        ] },
        { "v": "4.10.0", "d": "2026-11-26", "t": [
            "Arrumar as bolhas: novos botões Prévia, Desfazer e Parar, e andamento durante o arraste",
            "Dicionário de pronúncia e botão para repetir a última fala",
            "Páginas favoritas com anotação",
            "Atalhos de teclado no PC com Alt+Shift"
        ] },
        { "v": "4.9.3", "d": "2026-11-26", "t": [
            "Arraste das bolhas ajustado: move uma posição por vez, rolando a fileira para a bolha ficar visível",
            "Bolhas empilhadas agora são lidas de cima para baixo"
        ] },
        { "v": "4.9.2", "d": "2026-11-26", "t": [
            "Auto Mangá/HQ: o quadrado + não é mais contado como bolha, o que causava o erro de não ler a posição das bolhas"
        ] },
        { "v": "4.9.1", "d": "2026-11-26", "t": [
            "Auto Mangá/HQ corrigido: quando as miniaturas das bolhas não permitem calcular a posição, o painel agora lê pelas caixas numeradas desenhadas sobre a página",
            "A mensagem de erro agora diz o que tentou, para facilitar achar o problema"
        ] },
        { "v": "4.9.0", "d": "2026-11-26", "t": [
            "Interface refeita: botões principais na aba Ler e o resto em seções que abrem e fecham",
            "Controles de − e + maiores e padronizados; o status agora fica no topo",
            "Arrastar o painel não vigia mais os toques da página inteira",
            "No modo leve o título fica parado e o painel não usa sombra",
            "Menos atualizações da tela quando nada muda ou o app está em segundo plano"
        ] },
        { "v": "4.8.3", "d": "2026-11-26", "t": [
            "Erros do próprio script não chegam mais no tratador de erros do site (timers, observadores, leitura e início protegidos)",
            "Popups e cortinas escuras agora são escondidos em vez de removidos, para não quebrar o app do site",
            "Se o site mostrar \"O Ink não abriu neste aparelho\", o painel recarrega 1x e, se repetir, entra em modo seguro por 30 min",
            "Erros do script ficam registrados no console como [Ink] erro em… (e em window.__inkErrs)"
        ] },
        { "v": "4.8.2", "d": "2026-11-25", "t": [
            "Versão completa reenviada (a cópia anterior no GitHub tinha vindo cortada) e novo build do APK",
            "Regra nova no cabeçalho: o arquivo sempre termina com o marcador de fim"
        ] },
        { "v": "4.8.1", "d": "2026-11-25", "t": [
            "Proteção contra arquivo cortado: o painel só oferece atualizar se o arquivo do GitHub estiver completo e sem erro",
            "Se o arquivo do GitHub vier incompleto, o painel avisa em vez de instalar uma versão quebrada"
        ] },
        { "v": "4.8.0", "d": "2026-11-25", "t": [
            "Novo botão ⏭ Pular telas iniciais na aba Ler: fecha os avisos e novidades que o site abre ao entrar",
            "Pula sozinho nos primeiros segundos depois de abrir (liga/desliga em Mais → Pular telas sozinho)",
            "Só clica em fechar / agora não / pular; nunca em Ver agora ou Aceitar"
        ] },
        { "v": "4.7.0", "d": "2026-11-25", "t": [
            "Painel bem menor e compacto, escuro em todos os temas (inclusive no PC)",
            "Nova aba Ajustes: voz, filtro de olho, skins e missão saíram da aba Ler",
            "A aba Ler agora cabe sem rolar: só o botão de ler, velocidade e os atalhos"
        ] },
        { "v": "4.6.0", "d": "2026-11-25", "t": [
            "Painel de novidades: toque no botão 🆕 do topo para ver o que mudou",
            "Mostra as novidades da versão nova antes de você atualizar, com botão Atualizar agora",
            "Abre sozinho uma vez depois que o app atualiza; bolinha vermelha avisa quando há novidade"
        ] },
        { "v": "4.5.1", "d": "2026-11-25", "t": [
            "Interface mobile nova: escura, opaca e com botões maiores",
            "Corrigido o painel claro demais no modo menina (texto sumia nos botões)",
            "A versão do APK agora é sempre igual à do content.js"
        ] },
        { "v": "4.5.0", "d": "", "t": [
            "Continuar de onde parou, com botão no painel",
            "Velocidade e direção lembradas por obra",
            "Timer de sono por minutos ou capítulos",
            "Filtro de olho automático por horário",
            "Controles na tela de bloqueio e opção de pular balões sem sentido",
            "OCR em português, inglês e japonês",
            "Estatísticas de leitura, tela cheia, backup e compartilhar"
        ] }
    ];
    /*CL_END*/

    function parseCL(text) {
        try {
            const m = /\/\*CL_START\*\/\s*const CHANGELOG = (\[[\s\S]*?\]);?\s*\/\*CL_END\*\//.exec(text);
            if (!m) return null;
            const a = JSON.parse(m[1]);
            return Array.isArray(a) ? a : null;
        } catch (e) { return null; }
    }
    function newsEntries() {
        const map = new Map();
        (UPD.log || []).forEach(e => { if (e && e.v) map.set(e.v, e); });
        CHANGELOG.forEach(e => map.set(e.v, e));
        return [...map.values()].sort((a, b) => (vGt(a.v, b.v) ? -1 : vGt(b.v, a.v) ? 1 : 0));
    }
    const hasNewer = () => !!(UPD.ver && vGt(UPD.ver, VERSION));
    function newsDot() {
        const d = $('ink-news-dot'); if (!d) return;
        d.hidden = !(cfg.seenVer !== VERSION || hasNewer());
    }
    function newsTheme() {
        const n = $('ink-news'); if (!n) return;
        n.classList.toggle('boy', !cfg.girl && curSkin().id === 'gato');
        SKINS.forEach(k => n.classList.toggle('skin-' + k.id, curSkin().id === k.id));
    }
    function closeNews() {
        const n = $('ink-news'); if (n) n.remove();
        document.removeEventListener('keydown', newsKey, true);
    }
    function newsKey(e) { if (e.key === 'Escape') closeNews(); }
    function renderNews() {
        const box = $('ink-news-body'); if (!box) return;
        box.textContent = '';
        const el = (tag, cls, text) => { const x = document.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };

        const ban = el('div', 'nw-ban' + (hasNewer() ? ' up' : ''));
        if (hasNewer()) {
            ban.append(el('div', 'nw-ban-t', `⬆ Nova versão ${UPD.ver} disponível`), el('div', 'nw-ban-s', `Você está na ${VERSION}.`));
            const b = el('button', 'nw-btn', 'Atualizar agora');
            b.onclick = async () => { b.disabled = true; b.textContent = '⏳ Atualizando…'; await applyUpdate(); b.textContent = window.__INK_PC__ ? '⏳ Reiniciando…' : '✓ Pedido enviado'; };
            ban.append(b);
        } else {
            ban.append(el('div', 'nw-ban-t', `✓ Versão ${VERSION} (mais recente conhecida)`));
            const b = el('button', 'nw-btn', 'Verificar agora');
            b.onclick = async () => { b.disabled = true; b.textContent = '🔄 Verificando…'; await checkUpdate(true); if ($('ink-news')) renderNews(); };
            ban.append(b);
        }
        box.append(ban);

        if (hasNewer() && !newsEntries().some(e => e.v === UPD.ver)) {
            box.append(el('div', 'nw-card new', 'Esta versão ainda não tem notas de novidades.'));
        }
        newsEntries().forEach(e => {
            const isNew = vGt(e.v, VERSION), cur = e.v === VERSION;
            const c = el('div', 'nw-card' + (isNew ? ' new' : ''));
            const h = el('div', 'nw-ch');
            h.append(el('span', 'nw-v', 'v' + e.v));
            if (isNew) h.append(el('span', 'nw-tag', 'NOVA'));
            else if (cur) h.append(el('span', 'nw-tag cur', 'INSTALADA'));
            if (e.d) h.append(el('span', 'nw-d', e.d.split('-').reverse().join('/')));
            c.append(h);
            const ul = el('ul');
            (Array.isArray(e.t) ? e.t : []).forEach(x => ul.append(el('li', null, String(x))));
            c.append(ul);
            box.append(c);
        });
    }
    function openNews() {
        if ($('ink-news')) { closeNews(); return; }
        const n = document.createElement('div');
        n.id = 'ink-news';
        n.innerHTML = `<div class="nw-box" role="dialog" aria-label="Novidades">
  <div class="nw-head"><div class="nw-title">🆕 O que há de novo</div><button class="nw-x" id="ink-news-x" aria-label="Fechar">✕</button></div>
  <div class="nw-body" id="ink-news-body"></div></div>`;
        n.addEventListener('click', e => { if (e.target === n) closeNews(); });
        document.body.appendChild(n);
        $('ink-news-x').onclick = closeNews;
        document.addEventListener('keydown', newsKey, true);
        newsTheme(); renderNews();
        cfg.seenVer = VERSION; saveCfg(); newsDot();
        if (!UPD.ver) checkUpdate(false).then(() => { if ($('ink-news')) renderNews(); });
    }

    /* ================================================================== *
     * 13. ÍCONES + CSS
     * ================================================================== */
    const svg = (p, fill) => `<svg viewBox="0 0 24 24" width="16" height="16" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${p}</svg>`;
    const ICO = {
        play: svg('<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/>', true),
        pause: svg('<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>', true),
        sort: svg('<path d="M7 4v16M7 4L3.5 7.5M7 4l3.5 3.5M17 20V4M17 20l-3.5-3.5M17 20l3.5-3.5"/>'),
        clean: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>'),
        reset: svg('<path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5"/>'),
        book: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5v16"/>'),
        min: svg('<path d="M6 9l6 6 6-6"/>'),
        max: svg('<path d="M6 15l6-6 6 6"/>'),
        voice: svg('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>'),
    };

    const CSS = `
/* interface 4.9.0: um bloco só, sem desfoque; tamanhos por variável (.mob = celular) */
#ink-panel{--ib-bg:#2a1622;--ib-card:#43233a;--ib-line:#6d3654;--ib-txt:#ffeef5;--ib-dim:#e2b0c7;--ib-ac:#ff4f9a;
--h:30px;--hgo:36px;--r:9px;--g:4px;--fs:11.5px;
position:fixed;bottom:12px;right:12px;z-index:2147483000;box-sizing:border-box;width:min(224px,calc(100vw - 16px));max-height:calc(100dvh - 24px);overflow:hidden auto;overscroll-behavior:contain;
padding:8px;border:1px solid var(--ib-line);border-radius:16px;background:var(--ib-bg);color:var(--ib-txt);font:var(--fs)/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.45)}
#ink-panel.mob{--h:44px;--hgo:50px;--r:12px;--g:6px;--fs:13px;width:min(320px,calc(100vw - 16px));max-height:min(76dvh,calc(100dvh - 24px));padding:10px;border-radius:20px}
#ink-panel.skin-lobo{--ib-bg:#161c2a;--ib-card:#252e43;--ib-line:#3f4c6b;--ib-txt:#eef2fa;--ib-dim:#a3afc8;--ib-ac:#5f8fd0}
#ink-panel.skin-neon{--ib-bg:#15131f;--ib-card:#252039;--ib-line:#514478;--ib-txt:#f5f0ff;--ib-dim:#b9abd8;--ib-ac:#a78bfa}
#ink-panel.skin-white{--ib-bg:#f7f8fc;--ib-card:#e9ecf5;--ib-line:#cbd2e4;--ib-txt:#20263a;--ib-dim:#626d87;--ib-ac:#6757d9;color-scheme:light}
#ink-panel.skin-amoled{--ib-bg:#000;--ib-card:#111116;--ib-line:#292933;--ib-txt:#f5f5fa;--ib-dim:#aaaabc;--ib-ac:#9b7cff}
#ink-panel.skin-cyber{--ib-bg:#0c1020;--ib-card:#1b1a32;--ib-line:#51426e;--ib-txt:#f8efff;--ib-dim:#c3acd9;--ib-ac:#ff4fa3}
#ink-panel.skin-sakura{--ib-bg:#fff1f7;--ib-card:#ffe1ed;--ib-line:#f0b7d0;--ib-txt:#592a45;--ib-dim:#9e6681;--ib-ac:#e65396;color-scheme:light}
#ink-panel.skin-doomsday{--ib-bg:#0a100d;--ib-card:#17221b;--ib-line:#4b5c4c;--ib-txt:#e9efe7;--ib-dim:#aab8a8;--ib-ac:#527647;color-scheme:dark;
background-color:var(--ib-bg);background-image:radial-gradient(ellipse at 92% 0%,rgba(130,169,91,.22),transparent 42%),linear-gradient(145deg,rgba(205,218,194,.065),transparent 36%),linear-gradient(155deg,#111a14,#080c0a 78%);
border-color:#60765e;box-shadow:0 8px 28px rgba(0,0,0,.62),0 0 0 1px rgba(145,180,120,.12),inset 0 1px rgba(225,235,218,.09)}
#ink-panel.skin-doomsday .ia-title{color:#c1d7a7;text-shadow:0 0 13px rgba(147,190,105,.28)}
#ink-panel.skin-doomsday .ia-sec{color:#b9c8ad}
#ink-panel.skin-doomsday .ia-go{background:linear-gradient(135deg,#688b53,#38543b);border:1px solid #829b70;box-shadow:inset 0 1px rgba(255,255,255,.13),0 3px 10px rgba(0,0,0,.25)}
#ink-panel.skin-doomsday .ia-tab.on{background:linear-gradient(135deg,#64834e,#3f6040);color:#fff}
#ink-panel.skin-doomsday .ia-chip.on,#ink-panel.skin-doomsday .ia-skin.on,#ink-panel.skin-doomsday .ia-trk.on{background:linear-gradient(135deg,#66864f,#466443);color:#fff}
#ink-panel.skin-doomsday .ia-fold{border-top-color:rgba(158,185,142,.24)}
#ink-panel.skin-doomsday .ia-skin{border-color:rgba(150,177,137,.32)}
#ink-panel.boy{--ib-bg:#121216;--ib-card:#222228;--ib-line:#393942;--ib-txt:#f4f2ef;--ib-dim:#b0adba;--ib-ac:#e8573f}
#ink-panel.lite{box-shadow:none}
#ink-panel *{box-sizing:border-box}
#ink-panel button{all:unset;box-sizing:border-box;cursor:pointer;user-select:none;touch-action:manipulation;-webkit-tap-highlight-color:transparent;display:inline-flex;align-items:center;justify-content:center;gap:5px}
#ink-panel button:active{filter:brightness(1.3)}
#ink-panel button:focus-visible{outline:2px solid var(--ib-txt);outline-offset:-2px}
#ink-panel [hidden]{display:none!important}

#ink-panel .ia-head{display:flex;align-items:center;gap:var(--g);cursor:grab;touch-action:none}
#ink-panel .ia-title{flex:1;min-width:0;font-weight:800;color:var(--ib-ac);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ink-panel .ia-title.tick:not(.still){text-overflow:clip}
#ink-panel .ia-tick-in{display:inline-block;padding-left:100%;white-space:nowrap}
@keyframes ink-tick{from{transform:translateX(0)}to{transform:translateX(-100%)}}
#ink-panel .ia-ib{position:relative;flex:none;width:calc(var(--h) - 4px);height:calc(var(--h) - 4px);border-radius:var(--r);background:var(--ib-card)}
#ink-panel .ia-dot{position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;background:#ff3b3b}

/* 4.13.3: status com altura FIXA (2 linhas, o que passar rola dentro da caixa): o painel não cresce nem encolhe quando a mensagem muda */
#ink-panel .ia-status{height:calc(2.6em + 8px);margin-top:var(--g);padding:4px 2px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ib-line) transparent;color:var(--ib-dim);overflow-wrap:anywhere}
#ink-panel.run .ia-status{color:var(--ib-txt)}
/* 4.13.3: progresso do "Preparar capítulo", também com altura fixa */
#ink-panel .ia-pst{height:calc(2 * 1.35em + 2px);margin-top:var(--g);padding:0 2px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--ib-line) transparent;font-size:.85em;line-height:1.35;color:var(--ib-dim);overflow-wrap:anywhere}

#ink-panel .ia-tabs{display:flex;gap:2px;margin-top:var(--g);padding:2px;border-radius:calc(var(--r) + 2px);background:var(--ib-card)}
#ink-panel .ia-tab{flex:1;min-width:0;min-height:calc(var(--h) - 4px);flex-direction:column;gap:0;border-radius:var(--r);color:var(--ib-dim);font-size:.85em;font-weight:700;white-space:nowrap;overflow:hidden}
#ink-panel .ia-tab.on{background:var(--ib-ac);color:#fff}
#ink-panel .ia-pane.hide{display:none}
/* fora da tela (não display:none) para o YouTube continuar tocando */
#ink-panel .ia-pane.ghost,#ink-panel.min #ink-body{position:absolute;left:-9999px;top:0;width:220px;visibility:hidden}
#ink-panel .ia-pane.ghost #ink-yt-box,#ink-panel.min #ink-yt-box{visibility:visible}

#ink-panel .ia-go{width:100%;height:var(--hgo);margin-top:var(--g);border-radius:var(--r);background:var(--ib-ac);color:#fff;font-size:1.15em;font-weight:800}
#ink-panel.run .ia-go{background:var(--ib-card);box-shadow:inset 0 0 0 2px var(--ib-ac);color:var(--ib-txt)}
#ink-panel .ia-cont{display:flex;justify-content:flex-start;width:100%;min-height:var(--h);margin-top:var(--g);padding:4px 10px;border-radius:var(--r);box-shadow:inset 0 0 0 1px var(--ib-ac);font-weight:700}
#ink-panel .ia-cont span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

#ink-panel .ia-row{display:flex;gap:var(--g);margin-top:var(--g);align-items:stretch}
#ink-panel .ia-chip{flex-direction:column;gap:2px;min-height:var(--h);padding:3px;border-radius:var(--r);background:var(--ib-card);color:var(--ib-txt);font-size:.88em;font-weight:600;text-align:center}
#ink-panel .ia-row>.ia-chip{flex:1;flex-direction:row;gap:4px;font-size:1em}
#ink-panel .ia-chip.on,#ink-panel .ia-skin.on,#ink-panel .ia-trk.on{background:var(--ib-ac);color:#fff}
#ink-panel .ia-chip svg{width:1.35em;height:1.35em}
#ink-panel .ia-step>.ia-chip{flex:0 0 calc(var(--h) + 10px);font-size:1.35em}
#ink-panel .ia-val{flex:1;min-width:0;align-self:center;text-align:center;font-weight:700}
#ink-panel .ia-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--g);margin-top:var(--g)}
#ink-panel .ia-grid.four{grid-template-columns:repeat(4,1fr)}
#ink-panel .ia-grid>.ia-chip{min-height:calc(var(--h) + 8px)}

#ink-panel .ia-fold{margin-top:var(--g);border-top:1px solid var(--ib-line)}
#ink-panel .ia-fold>summary{display:flex;align-items:center;justify-content:space-between;min-height:var(--h);padding:0 2px;cursor:pointer;list-style:none;font-weight:700;user-select:none;-webkit-tap-highlight-color:transparent}
#ink-panel .ia-fold>summary::-webkit-details-marker{display:none}
#ink-panel .ia-fold>summary::after{content:"+";color:var(--ib-ac);font-size:1.3em}
#ink-panel .ia-fold[open]>summary::after{content:"−"}
#ink-panel .ia-fold>:last-child{margin-bottom:var(--g)}

#ink-panel .ia-sec{margin:calc(var(--g)*2) 2px 2px;font-size:.82em;letter-spacing:.6px;text-transform:uppercase;color:var(--ib-dim);font-weight:700}
#ink-panel .ia-skins{display:flex;gap:var(--g)}
#ink-panel .ia-skin{flex:1;min-height:var(--h);border-radius:var(--r);background:var(--ib-card);font-weight:600}
#ink-panel .ia-inp{display:block;width:100%;min-height:var(--h);margin-top:var(--g);padding:5px 8px;border-radius:var(--r);border:1px solid var(--ib-line);background:var(--ib-card);color:var(--ib-txt);font:inherit;outline:none}
#ink-panel .ia-inp:focus{border-color:var(--ib-ac)}
#ink-panel .ia-inp::placeholder{color:var(--ib-dim)}
#ink-panel textarea.ia-inp{min-height:54px;resize:none;font-size:.9em}
#ink-panel .ia-statbox{margin-top:var(--g);padding:7px 10px;border-radius:var(--r);background:var(--ib-card);line-height:1.55}
#ink-panel .ia-bars{display:flex;align-items:flex-end;gap:3px;height:30px;margin-top:5px}
#ink-panel .ia-bars span{flex:1;background:var(--ib-ac);border-radius:3px 3px 0 0}

#ink-panel #ink-upd{display:flex;align-items:center;gap:6px;margin-top:var(--g);padding:5px 8px;border-radius:var(--r);background:var(--ib-ac);color:#fff;font-weight:700}
#ink-panel #ink-upd span{flex:1}
#ink-panel .ia-upd-b{min-height:calc(var(--h) - 8px);padding:3px 9px;border-radius:7px;background:rgba(0,0,0,.25);color:#fff;font-weight:700}

#ink-panel.min{width:auto;padding:5px;border-radius:14px;overflow:visible}
#ink-panel.min .ia-title,#ink-panel.min #ink-upd-chk,#ink-panel.min #ink-news-btn{display:none}
#ink-panel #ink-mini-go{display:none;background:var(--ib-ac);color:#fff}
#ink-panel.min #ink-mini-go{display:inline-flex}

#ink-panel #ink-yt-box{margin-top:var(--g);border-radius:var(--r);overflow:hidden;aspect-ratio:16/9;background:#000}
#ink-panel #ink-yt-box:empty{display:none}
#ink-panel #ink-yt-box.off{position:absolute;left:-9999px;top:0;width:200px;height:113px;margin:0}
#ink-panel #ink-yt-box iframe{width:100%;height:100%;border:0;display:block}
#ink-panel .ia-mstat{margin-top:var(--g);color:var(--ib-dim);overflow-wrap:anywhere}
#ink-panel .ia-mstat:empty{display:none}
#ink-panel .ia-music-list{max-height:140px;overflow:auto;overscroll-behavior:contain;margin-top:var(--g);padding:3px;border-radius:var(--r);background:var(--ib-card);color:var(--ib-dim)}
#ink-panel .ia-trk{display:flex;border-radius:6px;content-visibility:auto;contain-intrinsic-size:auto 36px}
#ink-panel .ia-trk-t{flex:1;justify-content:flex-start;min-height:calc(var(--h) - 8px);padding:3px 6px;color:inherit;text-align:left}

#ink-panel .ia-prep-progress{margin-top:5px;padding:0 2px}
#ink-panel .ia-prep-progress-track{height:7px;border-radius:99px;overflow:hidden;background:var(--ib-card)}
#ink-panel .ia-prep-progress-track span{display:block;width:0;height:100%;border-radius:99px;background:var(--ib-ac);transition:width .18s ease}
#ink-panel .ia-prep-progress-meta{display:flex;flex-direction:column;gap:2px;margin-top:4px;color:var(--ib-dim);font-size:11px;line-height:1.35}
#ink-panel .ia-prep-progress-meta span{overflow-wrap:anywhere}
#ink-panel .ia-prep-progress:has(#ink-prep-progress-label:empty){display:none}
/* ---------- painel de novidades ---------- */
#ink-news{position:fixed;inset:0;z-index:2147483200;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--n-bg:#2a1622;--n-card:rgba(255,130,180,.14);--n-line:rgba(255,150,195,.38);--n-txt:#ffeef5;--n-dim:#e2b0c7;--n-ac:#ff4f9a}
#ink-news.skin-lobo{--n-bg:#161c2a;--n-card:rgba(150,170,205,.16);--n-line:rgba(170,190,225,.34);--n-txt:#eef2fa;--n-dim:#a3afc8;--n-ac:#5f8fd0}
#ink-news.skin-neon{--n-bg:#15131f;--n-card:rgba(167,139,250,.13);--n-line:rgba(167,139,250,.34);--n-txt:#f5f0ff;--n-dim:#b9abd8;--n-ac:#a78bfa}
#ink-news.skin-white{--n-bg:#f7f8fc;--n-card:rgba(103,87,217,.08);--n-line:rgba(75,85,120,.22);--n-txt:#20263a;--n-dim:#626d87;--n-ac:#6757d9}
#ink-news.skin-amoled{--n-bg:#000;--n-card:rgba(255,255,255,.07);--n-line:rgba(255,255,255,.17);--n-txt:#f5f5fa;--n-dim:#aaaabc;--n-ac:#9b7cff}
#ink-news.skin-cyber{--n-bg:#0c1020;--n-card:rgba(255,79,163,.11);--n-line:rgba(255,79,163,.3);--n-txt:#f8efff;--n-dim:#c3acd9;--n-ac:#ff4fa3}
#ink-news.skin-sakura{--n-bg:#fff1f7;--n-card:rgba(230,83,150,.09);--n-line:rgba(180,85,130,.25);--n-txt:#592a45;--n-dim:#9e6681;--n-ac:#e65396}
#ink-news.skin-doomsday{--n-bg:#0a100d;--n-card:rgba(124,157,104,.13);--n-line:rgba(160,188,142,.32);--n-txt:#e9efe7;--n-dim:#aab8a8;--n-ac:#78975f;color-scheme:dark}
#ink-news.skin-doomsday .nw-box{background-image:radial-gradient(ellipse at 95% 0%,rgba(130,169,91,.19),transparent 48%),linear-gradient(155deg,#111a14,#080c0a 80%);border-color:#60765e;box-shadow:0 12px 42px rgba(0,0,0,.62),0 0 22px rgba(122,160,94,.08)}
#ink-news.skin-doomsday .nw-title{color:#c1d7a7;text-shadow:0 0 12px rgba(147,190,105,.24)}
#ink-news.skin-doomsday .nw-btn,#ink-news.skin-doomsday .nw-tag{background:linear-gradient(135deg,#66864f,#466443);color:#fff}
#ink-news.skin-doomsday .nw-card.new,#ink-news.skin-doomsday .nw-ban.up{border-color:#8aa777;box-shadow:inset 0 0 0 1px rgba(138,167,119,.12)}
#ink-news.boy{--n-bg:#121216;--n-card:rgba(255,255,255,.08);--n-line:rgba(255,255,255,.16);--n-txt:#f4f2ef;--n-dim:#b0adba;--n-ac:#e8573f}
#ink-news *{box-sizing:border-box}
#ink-news .nw-box{width:min(480px,100%);max-height:84dvh;display:flex;flex-direction:column;background:var(--n-bg);color:var(--n-txt);border:1.5px solid var(--n-line);border-bottom:0;border-radius:22px 22px 0 0;box-shadow:0 -10px 40px rgba(0,0,0,.5)}
@media (min-width:700px){#ink-news{align-items:center}#ink-news .nw-box{border-bottom:1.5px solid var(--n-line);border-radius:22px}}
#ink-news .nw-head{display:flex;align-items:center;gap:8px;padding:14px 16px 8px}
#ink-news .nw-title{flex:1;font-weight:800;font-size:18px;color:var(--n-ac)}
#ink-news .nw-x{width:38px;height:38px;border-radius:12px;border:1px solid var(--n-line);background:var(--n-card);color:var(--n-txt);font:inherit;font-size:16px;cursor:pointer;touch-action:manipulation}
#ink-news .nw-body{overflow-y:auto;overscroll-behavior:contain;padding:4px 16px max(18px,env(safe-area-inset-bottom))}
#ink-news .nw-ban{padding:12px;border-radius:14px;background:var(--n-card);border:1px solid var(--n-line)}
#ink-news .nw-ban.up{border-color:var(--n-ac)}
#ink-news .nw-ban-t{font-weight:800}
#ink-news .nw-ban-s{color:var(--n-dim);font-size:12.5px;margin-top:2px}
#ink-news .nw-btn{display:block;width:100%;min-height:44px;margin-top:10px;border:0;border-radius:12px;background:var(--n-ac);color:#fff;font:inherit;font-weight:800;cursor:pointer;touch-action:manipulation}
#ink-news .nw-btn:disabled{opacity:.6}
#ink-news .nw-card{margin-top:10px;padding:10px 12px;border-radius:14px;background:var(--n-card);border:1px solid var(--n-line)}
#ink-news .nw-card.new{border-color:var(--n-ac)}
#ink-news .nw-ch{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#ink-news .nw-v{font-weight:800;font-size:15px}
#ink-news .nw-tag{padding:2px 8px;border-radius:99px;background:var(--n-ac);color:#fff;font-size:10.5px;font-weight:800;letter-spacing:.5px}
#ink-news .nw-tag.cur{background:transparent;border:1px solid var(--n-ac);color:var(--n-ac)}
#ink-news .nw-d{margin-left:auto;color:var(--n-dim);font-size:12px}
#ink-news ul{margin:7px 0 0;padding-left:18px}
#ink-news li{margin:4px 0}

#ink-order{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0 4px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
#ink-order .io-pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#f1efec;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);border-radius:11px;padding:8px 12px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#ink-order .io-pill:hover{background:rgba(255,255,255,.14)}
#ink-order .io-seg{display:flex;gap:2px;margin-left:auto;padding:3px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.1);border-radius:13px}
#ink-order .io-seg button{font-size:12.5px;font-weight:600;border:0;border-radius:10px;padding:7px 12px;cursor:pointer;color:#bdbac6;background:transparent;touch-action:manipulation}
#ink-order .io-seg button.on{color:#fff;background:linear-gradient(135deg,#e8573f,#ff8a4c)}
#ink-order-status{font:12.5px/1.4 system-ui,-apple-system,sans-serif;padding:8px 11px;margin:6px 0 2px;border-radius:10px;background:rgba(90,170,255,.1);border:1px solid rgba(90,170,255,.22);color:#a9d2ff}
#ink-order-status:empty{display:none}
@media (pointer:coarse),(max-width:700px){
#ink-order{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#ink-order .io-pill{justify-content:center;min-height:48px;font-size:13.5px}
#ink-order .io-seg{grid-column:1/-1;margin:0;width:100%}
#ink-order .io-seg button{flex:1;min-height:44px;font-size:14px}
}

/* 4.17.0 — redesenho compacto: menos largura, altura e ruído visual */
#ink-panel{
  --h:32px;--hgo:38px;--r:10px;--g:5px;--fs:12px;
  width:min(218px,calc(100vw - 14px));max-height:min(72dvh,calc(100dvh - 16px));
  padding:7px;border-radius:15px;border:1px solid color-mix(in srgb,var(--ib-ac) 35%,var(--ib-line));
  background:linear-gradient(155deg,color-mix(in srgb,var(--ib-bg) 94%,#fff 6%),var(--ib-bg));
  box-shadow:0 10px 32px rgba(0,0,0,.38),0 1px 0 rgba(255,255,255,.06) inset;
  font-size:var(--fs);line-height:1.25;backdrop-filter:blur(12px)
}
#ink-panel.mob{
  --h:36px;--hgo:42px;--r:10px;--g:5px;--fs:12px;
  width:min(268px,calc(100vw - 14px));max-height:min(70dvh,calc(100dvh - 16px));
  padding:8px;border-radius:17px
}
#ink-panel .ia-head{gap:4px;min-height:27px;padding-bottom:3px}
#ink-panel .ia-title{font-size:13px;letter-spacing:.1px}
#ink-panel .ia-ib{width:27px;height:27px;border-radius:8px;font-size:12px}
#ink-panel .ia-status{
  height:auto;min-height:0;max-height:2.7em;overflow:auto;
  margin-top:3px;padding:4px 6px;border-radius:7px;
  background:color-mix(in srgb,var(--ib-card) 72%,transparent);
  font-size:10.5px;line-height:1.3
}
#ink-panel .ia-tabs{gap:3px;margin-top:5px;padding:3px;border-radius:10px}
#ink-panel .ia-tab{min-height:29px;border-radius:7px;font-size:10.5px;flex-direction:row;gap:3px}
#ink-panel .ia-go{height:var(--hgo);min-height:var(--hgo);margin-top:5px;border-radius:10px;font-size:1em;letter-spacing:.1px}
#ink-panel .ia-cont{min-height:30px;margin-top:5px;padding:4px 7px;border-radius:8px;font-size:11px}
#ink-panel .ia-row{gap:4px;margin-top:4px}
#ink-panel .ia-chip{min-height:var(--h);padding:3px 5px;border-radius:8px;font-size:10.5px}
#ink-panel .ia-row>.ia-chip{gap:3px;font-size:10.5px}
#ink-panel .ia-chip svg{width:1.1em;height:1.1em}
#ink-panel .ia-step>.ia-chip{flex-basis:32px;font-size:1.15em}
#ink-panel .ia-grid{gap:4px;margin-top:4px}
#ink-panel .ia-grid>.ia-chip{min-height:36px}
#ink-panel .ia-fold{margin-top:5px;border-color:color-mix(in srgb,var(--ib-line) 70%,transparent)}
#ink-panel .ia-fold>summary{min-height:29px;font-size:11px}
#ink-panel .ia-sec{margin:8px 2px 2px;font-size:9.5px;letter-spacing:.45px}
#ink-panel .ia-inp{min-height:32px;margin-top:4px;padding:5px 7px;border-radius:8px;font-size:11px}
#ink-panel textarea.ia-inp{min-height:48px}
#ink-panel .ia-statbox{margin-top:5px;padding:6px 8px;border-radius:9px;font-size:10.5px}
#ink-panel .ia-prep-progress{margin-top:4px}
#ink-panel .ia-prep-progress-track{height:5px}
#ink-panel .ia-prep-progress-meta{flex-direction:row;justify-content:space-between;font-size:9.5px}
#ink-panel #ink-prep-scan{font-size:9.5px;white-space:normal;line-height:1.15}
#ink-panel #ink-prep{font-weight:750}
#ink-panel .ia-pst{height:auto;max-height:2.5em;font-size:10px}
#ink-panel .ia-music-list{max-height:110px}
#ink-panel.min{padding:4px;border-radius:12px}
@media(max-width:380px){
  #ink-panel.mob{width:min(248px,calc(100vw - 12px));right:6px;bottom:6px}
}
@media(prefers-reduced-motion:no-preference){
  #ink-panel button{transition:background .14s ease,transform .14s ease,filter .14s ease}
  #ink-panel button:active{transform:scale(.97)}
}

/* 4.20.7 — skins e painel responsivos para celular e computador */
#ink-panel .ia-skins{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--g);width:100%}
#ink-panel .ia-skin{display:flex;align-items:center;justify-content:flex-start;gap:7px;min-width:0;min-height:36px;padding:5px 7px;border:1px solid var(--ib-line);border-radius:var(--r);background:var(--ib-card);color:var(--ib-txt);font-size:.88em;text-align:left;overflow:hidden}
#ink-panel .ia-skin-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ink-panel .ia-swatch{display:block;flex:none;width:17px;height:17px;border-radius:50%;border:1px solid rgba(127,127,127,.35);background:linear-gradient(135deg,#2a1622 0 50%,#ff4f9a 50%)}
#ink-panel .sw-lobo{background:linear-gradient(135deg,#161c2a 0 50%,#5f8fd0 50%)}
#ink-panel .sw-neon{background:linear-gradient(135deg,#15131f 0 50%,#a78bfa 50%)}
#ink-panel .sw-white{background:linear-gradient(135deg,#f7f8fc 0 50%,#6757d9 50%)}
#ink-panel .sw-amoled{background:linear-gradient(135deg,#000 0 50%,#9b7cff 50%)}
#ink-panel .sw-cyber{background:linear-gradient(135deg,#0c1020 0 50%,#ff4fa3 50%)}
#ink-panel .sw-sakura{background:linear-gradient(135deg,#fff1f7 0 50%,#e65396 50%)}
#ink-panel .sw-doomsday{background:linear-gradient(135deg,#080d0a 0 43%,#9ca99b 44% 60%,#557b48 61%);box-shadow:inset 0 0 0 1px rgba(220,235,210,.2)}
#ink-panel .ia-skin.on{border-color:var(--ib-ac);background:color-mix(in srgb,var(--ib-ac) 18%,var(--ib-card));color:var(--ib-txt);box-shadow:inset 0 0 0 1px var(--ib-ac)}
#ink-panel.skin-white .ia-skin.on,#ink-panel.skin-sakura .ia-skin.on{color:var(--ib-txt)}
#ink-panel.skin-white .ia-swatch,#ink-panel.skin-sakura .ia-swatch{border-color:rgba(40,40,60,.3)}

/* Computador: painel um pouco mais largo, controles compactos e hover */
@media (min-width:701px) and (pointer:fine){
  #ink-panel:not(.mob){width:min(286px,calc(100vw - 24px));max-height:min(82dvh,calc(100dvh - 24px));padding:10px}
  #ink-panel:not(.mob) .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  #ink-panel:not(.mob) .ia-skin{min-height:34px;padding:5px 8px;font-size:11.5px}
  #ink-panel:not(.mob) .ia-swatch{width:16px;height:16px}
  #ink-panel:not(.mob) .ia-skin:hover{border-color:var(--ib-ac);filter:brightness(1.08);transform:translateY(-1px)}
}

/* Celular/tablet: alvos de toque maiores, safe-area e rolagem sem cortar opções */
@media (max-width:700px),(pointer:coarse){
  #ink-panel{--h:42px;--hgo:48px;--g:6px;--fs:13px;width:min(340px,calc(100vw - 14px));right:max(7px,env(safe-area-inset-right));bottom:max(7px,env(safe-area-inset-bottom));max-width:calc(100vw - 14px);max-height:min(78dvh,calc(100dvh - env(safe-area-inset-top) - 14px));}
  #ink-panel.mob{--h:42px;--hgo:48px;--g:6px;width:min(340px,calc(100vw - 14px));padding:9px;border-radius:17px}
  #ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
  #ink-panel .ia-skin{min-height:44px;padding:7px 8px;font-size:12px;gap:8px}
  #ink-panel .ia-swatch{width:19px;height:19px}
  #ink-panel button{touch-action:manipulation}
  #ink-news{padding-top:env(safe-area-inset-top)}
  #ink-news .nw-box{max-height:calc(88dvh - env(safe-area-inset-top));padding-bottom:env(safe-area-inset-bottom)}
}

/* Celular estreito e modo paisagem */
@media (max-width:360px){
  #ink-panel.mob{width:calc(100vw - 12px);right:6px;bottom:max(6px,env(safe-area-inset-bottom));padding:7px}
  #ink-panel .ia-skin{min-height:42px;padding:6px;font-size:11px;gap:5px}
  #ink-panel .ia-swatch{width:16px;height:16px}
}
@media (max-height:500px) and (max-width:900px){
  #ink-panel.mob{max-height:84dvh;width:min(320px,calc(100vw - 14px))}
  #ink-panel .ia-skins{gap:4px}
  #ink-panel .ia-skin{min-height:36px}
}

/* 4.20.11 — Painel 2.0: Avengers Doomsday, navegação lateral no PC e inferior no celular */
#ink-panel{
  --ib-bg:#080d0a;--ib-card:#17221b;--ib-line:#53644f;--ib-txt:#edf2e9;--ib-dim:#aab8a8;--ib-ac:#78975f;
  width:min(760px,calc(100vw - 32px));max-height:min(86dvh,900px);right:18px;bottom:18px;
  padding:12px;border:1px solid #71836a;border-radius:20px;
  background:radial-gradient(ellipse at 100% 0%,rgba(133,165,103,.2),transparent 38%),linear-gradient(145deg,#111a14,#080c0a 78%);
  box-shadow:0 18px 60px rgba(0,0,0,.72),0 0 0 1px rgba(190,210,175,.08),inset 0 1px rgba(235,245,225,.12);
  color:var(--ib-txt);font-size:13px;backdrop-filter:blur(18px)
}
#ink-panel.skin-doomsday{--ib-bg:#080d0a;--ib-card:#17221b;--ib-line:#53644f;--ib-txt:#edf2e9;--ib-dim:#aab8a8;--ib-ac:#78975f}
#ink-panel .ia-head{min-height:42px;padding:2px 3px 9px;border-bottom:1px solid rgba(160,185,145,.2);gap:8px}
#ink-panel .ia-title{font-size:17px;letter-spacing:.35px;color:#c1d7a7;text-shadow:0 0 14px rgba(147,190,105,.25)}
#ink-panel .ia-ib{width:34px;height:34px;border:1px solid rgba(160,185,145,.25);background:linear-gradient(145deg,#263329,#111813);border-radius:10px}
#ink-panel #ink-body{display:grid;grid-template-columns:148px minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr);grid-template-areas:"update update" "status status" "nav content";gap:9px 12px;min-height:320px;height:min(690px,calc(86dvh - 70px));max-height:calc(min(86dvh,900px) - 70px)}
#ink-panel #ink-upd{grid-area:update;min-width:0}
#ink-panel .ia-status{grid-area:status;min-height:30px;height:auto;max-height:54px;margin:0;padding:7px 10px;border:1px solid rgba(160,185,145,.17);border-radius:10px;background:rgba(20,31,23,.82);font-size:11.5px}
#ink-panel .ia-tabs{grid-area:nav;display:flex;flex-direction:column;align-self:start;gap:6px;margin:0;padding:7px;border:1px solid rgba(160,185,145,.2);border-radius:13px;background:rgba(10,16,12,.78)}
#ink-panel .ia-tab{justify-content:flex-start;flex-direction:row;gap:10px;min-height:43px;padding:0 12px;border:1px solid transparent;border-radius:9px;color:#b9c7b2;font-size:12.5px;font-weight:750;letter-spacing:.15px}
#ink-panel .ia-tab span{display:inline}
#ink-panel .ia-tab.on{color:#f5faef;background:linear-gradient(135deg,#607d4c,#344b36);border-color:#819b70;box-shadow:inset 0 1px rgba(255,255,255,.14),0 4px 14px rgba(0,0,0,.22)}
#ink-panel .ia-pane{grid-area:content;min-width:0;min-height:0;max-height:100%;overflow:auto;overscroll-behavior:contain;padding:2px 4px 8px 0;scrollbar-width:thin;scrollbar-color:#53644f transparent}
#ink-panel .ia-pane.hide{display:none}
#ink-panel .ia-pane.ghost{position:absolute;left:-9999px;top:0;width:220px;visibility:hidden;overflow:visible}
#ink-panel .ia-go{min-height:46px;height:46px;border-radius:12px;background:linear-gradient(135deg,#688b53,#38543b);border:1px solid #829b70;box-shadow:inset 0 1px rgba(255,255,255,.13),0 4px 14px rgba(0,0,0,.28);font-size:14px}
#ink-panel .ia-chip,#ink-panel .ia-skin{border:1px solid rgba(145,173,132,.22);background:linear-gradient(145deg,rgba(37,53,40,.92),rgba(19,29,22,.95));color:#e8efe3}
#ink-panel .ia-chip{min-height:38px;border-radius:10px}
#ink-panel .ia-sec{color:#b9c8ad;font-size:10px;letter-spacing:1px;margin-top:13px}
#ink-panel .ia-fold{border-top-color:rgba(158,185,142,.24)}
#ink-panel .ia-fold>summary{min-height:38px}
#ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
#ink-panel .ia-skin{min-height:42px;padding:7px 9px}
#ink-panel .ia-skin.on{border-color:#a2bd8b;background:linear-gradient(135deg,rgba(104,139,83,.48),rgba(42,65,46,.8));box-shadow:inset 0 0 0 1px #78975f}
#ink-panel .ia-prep-progress-track span{background:linear-gradient(90deg,#78975f,#c1d7a7)}
#ink-panel button:focus-visible,#ink-panel input:focus-visible,#ink-panel select:focus-visible,#ink-panel textarea:focus-visible{outline:2px solid #c1d7a7;outline-offset:2px}
#ink-panel.min{width:auto;max-height:none;padding:7px}
@media(max-width:700px),(pointer:coarse){
  #ink-panel,#ink-panel.mob{width:min(620px,calc(100vw - 12px));max-height:min(88dvh,900px);right:6px;bottom:max(6px,env(safe-area-inset-bottom));padding:9px;border-radius:17px}
  #ink-panel #ink-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr) auto;grid-template-areas:"update" "status" "content" "nav";gap:6px;height:min(78dvh,calc(88dvh - 62px));min-height:250px;max-height:calc(min(88dvh,900px) - 62px)}
  #ink-panel .ia-tabs{grid-area:nav;position:sticky;z-index:4;bottom:0;order:5;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));flex-direction:row;gap:4px;margin:0;padding:5px;padding-bottom:max(5px,env(safe-area-inset-bottom));border:1px solid rgba(160,185,145,.25);border-radius:13px;background:rgba(7,12,9,.97);box-shadow:0 -8px 22px rgba(0,0,0,.3)}
  #ink-panel .ia-status{max-height:42px;min-height:27px;padding:5px 8px;font-size:10.5px}
  #ink-panel .ia-pane{grid-area:content;max-height:100%;padding:1px 2px 8px 0}
  #ink-panel .ia-tab{justify-content:center;flex-direction:column;gap:1px;min-height:43px;padding:3px 1px;font-size:10.5px;white-space:normal}
  #ink-panel .ia-tab span{display:block;font-size:10px}
  #ink-panel .ia-skins{grid-template-columns:repeat(2,minmax(0,1fr))}
  #ink-panel .ia-go{min-height:46px}
  #ink-panel .ia-chip{min-height:40px}
  #ink-panel.min{width:auto}
}
@media(max-width:380px){
  #ink-panel,#ink-panel.mob{width:calc(100vw - 10px);right:5px;padding:7px}
  #ink-panel .ia-tab{font-size:9.5px}
  #ink-panel .ia-tab span{font-size:9px}
}
@media(prefers-reduced-motion:no-preference){
  #ink-panel .ia-tab,#ink-panel .ia-chip,#ink-panel .ia-skin{transition:background .16s ease,border-color .16s ease,transform .16s ease}
  #ink-panel .ia-tab:hover,#ink-panel .ia-chip:hover,#ink-panel .ia-skin:hover{border-color:rgba(193,215,167,.65);filter:brightness(1.12)}
}


/* 4.20.12 — correção de dimensionamento: vence as regras compactas legadas */
#ink-panel.cmp:not(.min){
  box-sizing:border-box!important;
  width:min(640px,calc(100vw - 36px))!important;
  max-width:calc(100vw - 36px)!important;
  max-height:min(86dvh,900px)!important;
  padding:13px!important;
  overflow:hidden!important;
}
#ink-panel.cmp:not(.min) #ink-body{
  box-sizing:border-box;
  width:100%;min-width:0;
  grid-template-columns:136px minmax(0,1fr)!important;
  grid-template-rows:auto auto minmax(0,1fr)!important;
  grid-template-areas:"update update" "status status" "nav content"!important;
  gap:10px 13px!important;
  height:min(720px,calc(86dvh - 82px))!important;
  min-height:280px!important;max-height:calc(86dvh - 82px)!important;
}
#ink-panel.cmp:not(.min) .ia-head{min-width:0;display:flex;align-items:center;gap:7px}
#ink-panel.cmp:not(.min) .ia-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ink-panel.cmp:not(.min) .ia-ib{flex:0 0 36px;width:36px;height:36px}
#ink-panel.cmp:not(.min) .ia-tabs{min-width:0;width:100%;align-self:start}
#ink-panel.cmp:not(.min) .ia-tab{min-width:0;width:100%;white-space:nowrap}
#ink-panel.cmp:not(.min) .ia-pane{box-sizing:border-box;width:100%;min-width:0;max-width:100%;overflow-x:hidden;overflow-y:auto;padding:2px 6px 12px 0}
#ink-panel.cmp:not(.min) .ia-row{display:flex;flex-wrap:wrap;min-width:0;gap:7px}
#ink-panel.cmp:not(.min) .ia-row>.ia-chip{flex:1 1 110px;min-width:0;white-space:normal;overflow-wrap:anywhere}
#ink-panel.cmp:not(.min) .ia-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}
#ink-panel.cmp:not(.min) .ia-grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}
#ink-panel.cmp:not(.min) .ia-grid>.ia-chip{min-width:0;white-space:normal;overflow-wrap:anywhere}
#ink-panel.cmp:not(.min) .ia-fold>summary{white-space:normal;overflow-wrap:anywhere}
@media(max-width:700px),(pointer:coarse){
  #ink-panel:not(.min),#ink-panel.mob:not(.min){
    box-sizing:border-box!important;width:min(440px,calc(100vw - 16px))!important;
    max-width:calc(100vw - 16px)!important;right:8px!important;
    bottom:max(8px,env(safe-area-inset-bottom))!important;
    max-height:min(88dvh,calc(100dvh - 16px))!important;padding:9px!important;
    overflow:hidden!important
  }
  #ink-panel:not(.min) #ink-body{
    box-sizing:border-box;width:100%;min-width:0;
    grid-template-columns:minmax(0,1fr)!important;
    grid-template-rows:auto auto minmax(0,1fr) auto!important;
    grid-template-areas:"update" "status" "content" "nav"!important;
    gap:6px!important;height:min(78dvh,calc(88dvh - 76px))!important;
    min-height:220px!important;max-height:calc(88dvh - 76px)!important
  }
  #ink-panel:not(.min) .ia-tabs{grid-area:nav;display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:4px!important;min-width:0;width:100%;margin:0!important;position:relative;bottom:auto;padding:5px!important}
  #ink-panel:not(.min) .ia-tab{min-width:0;min-height:45px;padding:3px 1px!important;white-space:normal!important;flex-direction:column!important;justify-content:center;gap:2px!important;font-size:10.5px!important}
  #ink-panel:not(.min) .ia-tab span{display:block!important;font-size:10px}
  #ink-panel:not(.min) .ia-pane{grid-area:content;min-height:0;max-height:100%;overflow-x:hidden;overflow-y:auto;padding:2px 2px 10px 0}
  #ink-panel:not(.min) .ia-row{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
  #ink-panel:not(.min) .ia-row>.ia-chip{flex:1 1 125px;min-width:0;white-space:normal;overflow-wrap:anywhere}
  #ink-panel:not(.min) .ia-grid.four{grid-template-columns:repeat(4,minmax(0,1fr))}
}
@media(max-width:700px){
  #ink-panel.cmp:not(.min){width:min(440px,calc(100vw - 16px))!important;max-width:calc(100vw - 16px)!important;right:8px!important}
  #ink-panel.cmp:not(.min) #ink-body{grid-template-columns:minmax(0,1fr)!important;grid-template-rows:auto auto minmax(0,1fr) auto!important;grid-template-areas:"update" "status" "content" "nav"!important;height:min(78dvh,calc(88dvh - 76px))!important;min-height:220px!important;max-height:calc(88dvh - 76px)!important}
  #ink-panel.cmp:not(.min) .ia-tabs{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;flex-direction:row!important}
  #ink-panel.cmp:not(.min) .ia-tab{flex-direction:column!important;justify-content:center;white-space:normal!important}
}
@media(max-width:380px){
  #ink-panel:not(.min){width:calc(100vw - 10px)!important;max-width:calc(100vw - 10px)!important;right:5px!important;padding:7px!important}
  #ink-panel:not(.min) .ia-row>.ia-chip{flex-basis:105px}
  #ink-panel:not(.min) .ia-grid.four{grid-template-columns:repeat(2,minmax(0,1fr))}
}

/* 4.20.25 — painel compacto em telas de celular; o conteúdo continua rolável */
@media(max-width:700px),(pointer:coarse){
  #ink-panel:not(.min),#ink-panel.mob:not(.min){
    box-sizing:border-box!important;
    width:min(380px,calc(100vw - 32px))!important;
    max-width:calc(100vw - 32px)!important;
    right:16px!important;
    max-height:min(64dvh,calc(100dvh - 24px))!important;
    padding:8px!important;
    border-radius:15px!important
  }
  #ink-panel:not(.min) #ink-body{
    height:min(54dvh,calc(64dvh - 68px))!important;
    min-height:170px!important;
    max-height:calc(64dvh - 68px)!important;
    gap:5px!important
  }
  #ink-panel:not(.min) .ia-head{min-height:36px!important;padding:1px 2px 6px!important;gap:6px!important}
  #ink-panel:not(.min) .ia-title{font-size:15px!important}
  #ink-panel:not(.min) .ia-ib{width:32px!important;height:32px!important}
  #ink-panel:not(.min) .ia-status{min-height:24px!important;max-height:34px!important;padding:4px 7px!important;font-size:10px!important}
  #ink-panel:not(.min) .ia-tab{min-height:38px!important}
  #ink-panel:not(.min) .ia-go{height:42px!important;min-height:42px!important;font-size:13px!important}
  #ink-panel:not(.min) .ia-chip{min-height:35px!important;font-size:12px!important}
}

/* 4.20.45 — no PC, o painel fica translúcido enquanto lê e volta ao normal ao passar o mouse */
@media (hover:hover) and (pointer:fine){
  #ink-panel.run:not(:hover):not(:focus-within){opacity:.6;transition:opacity .2s ease}
  #ink-panel.run:hover,#ink-panel.run:focus-within{opacity:1;transition:opacity .15s ease}
}
`;

    function injectCSS() {
        if ($('ink-css') && $('ink-css').dataset.v === VERSION) return;
        const old = $('ink-css'); if (old) old.remove();
        const s = document.createElement('style');
        s.id = 'ink-css'; s.dataset.v = VERSION; s.textContent = CSS;
        (document.head || document.documentElement).appendChild(s);
    }

    /* ================================================================== *
     * 14. PAINEL
     * ================================================================== */
    function panelUsesTouchLayout() {
        const width = Number(window.innerWidth) || document.documentElement.clientWidth || 1024;
        try { return width < 700 || window.matchMedia('(pointer: coarse)').matches; }
        catch (e) { return width < 700; }
    }
    let panelViewportEventsBound = false;
    function syncPanelViewport() {
        const panel = $('ink-panel');
        if (!panel) return;
        const mobile = panelUsesTouchLayout();
        const desiredClass = mobile ? 'mob' : 'cmp';
        if (panel.classList.contains(desiredClass)) return;
        panel.classList.toggle('mob', mobile);
        panel.classList.toggle('cmp', !mobile);
    }

    function buildPanel() {
        if ($('ink-panel')) return;
        const u = document.createElement('div');
        u.id = 'ink-panel';
        u.classList.add(panelUsesTouchLayout() ? 'mob' : 'cmp');   // acompanha largura e tipo de ponteiro
        if (cfg.min) u.classList.add('min');
        u.innerHTML = `
<div class="ia-head" id="ink-head">
  <div class="ia-title" id="ink-title">Ink ${VERSION}</div>
  <button class="ia-ib" id="ink-news-btn" title="Novidades">🆕<i class="ia-dot" id="ink-news-dot" hidden></i></button>
  <button class="ia-ib" id="ink-upd-chk" title="Verificar atualização">🔄</button>
  <button class="ia-ib" id="ink-mini-go" title="Ler">${ICO.play}</button>
  <button class="ia-ib" id="ink-min" title="minimizar">${ICO.min}</button>
</div>
<div id="ink-body">
  <div id="ink-upd" hidden></div>
  <div class="ia-status" id="ink-status" role="status"></div>
  <nav class="ia-tabs" aria-label="Navegação principal">
    <button class="ia-tab" data-tab="read" type="button" role="tab" aria-label="Início e leitura">📖 <span>Ler</span></button>
    <button class="ia-tab" data-tab="music" type="button" role="tab" aria-label="Música">🎵 <span>Música</span></button>
    <button class="ia-tab" data-tab="tune" type="button" role="tab" aria-label="Aparência e ajustes">🎚 <span>Ajustes</span></button>
    <button class="ia-tab" data-tab="more" type="button" role="tab" aria-label="Estatísticas e ferramentas">⚙ <span>Mais</span></button>
  </nav>

  <div class="ia-pane" data-pane="read">
    <button class="ia-cont" id="ink-cont" hidden><span></span></button>
    <button class="ia-go" id="ink-go">${ICO.play}<span>Ler sozinho</span></button>
    <div class="ia-sec">Ritmo automático fixo: 10 segundos por página</div>
    <details class="ia-fold" id="ink-event-missions" open>
      <summary>🎯 Missões de eventos</summary>
      <div id="ink-event-missions-status" class="ia-mstat">Detectando missões de leitura…</div>
      <div id="ink-event-missions-list"></div>
      <div class="ia-row"><button class="ia-chip" id="ink-event-missions-scan">↻ Atualizar missões</button><button class="ia-chip" id="ink-event-missions-start" disabled>▶ Ler para cumprir missões</button><button class="ia-chip" id="ink-event-missions-all">⚡ Atualizar + resgatar</button></div>
      <div class="ia-mstat">Compatível com eventos que exibem metas de leitura na página. A coleta de XP/recompensas continua no botão oficial do evento.</div>
    </details>
    <div class="ia-row"><button class="ia-chip" id="ink-prep" title="Arruma e salva as bolhas de todas as páginas">🧰 Preparar capítulo</button><button class="ia-chip" id="ink-prep-scan" title="Alterna para detecção por estabilidade do contador, sem depender da linha vermelha">🔴 Varredura: normal</button></div>
    <div class="ia-row"><button class="ia-chip" id="ink-tinta" title="Para o preparo quando o site avisar que as Tintas de hoje acabaram; continue depois em Continuar">⏸ Parar se as Tintas acabarem</button></div>
    <div class="ia-row" hidden><button class="ia-chip" id="ink-prep-go">▶ Continuar</button></div>
    <div class="ia-pst" id="ink-prep-st" hidden></div>
    <div class="ia-prep-progress" id="ink-prep-progress-wrap" hidden><div class="ia-prep-progress-track"><span id="ink-prep-progress"></span></div><div class="ia-prep-progress-meta"><span id="ink-prep-progress-label">0/0 páginas</span><span id="ink-prep-eta"></span></div></div>
    <details class="ia-fold">
      <summary>🧰 Ferramentas avançadas de preparo</summary>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-sim">🧪 Simular sem salvar</button><button class="ia-chip" id="ink-prep-copy">📋 Copiar relatório</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-retry">↻ Refazer pendentes</button><button class="ia-chip" id="ink-prep-undo">↶ Voltar preparo</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-notify">🔔 Avisos: ligados</button><button class="ia-chip" id="ink-prep-permission">Ativar notificação</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-prep-pace">⚡ Ritmo adaptativo: ligado</button></div>
      <div class="ia-sec">Fila de capítulos</div>
      <div class="ia-row"><button class="ia-chip" id="ink-queue-add">＋ Adicionar capítulos listados</button><button class="ia-chip" id="ink-queue-run">▶ Preparar fila</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-queue-current">＋ Adicionar capítulo atual</button><button class="ia-chip" id="ink-queue-pause">⏸ Pausar fila</button><button class="ia-chip" id="ink-queue-clear">Limpar fila</button></div>
      <div id="ink-queue-status" class="ia-mstat"></div><div id="ink-queue-list" class="ia-music-list"></div>
      <div class="ia-sec">Atalhos: Alt+Shift+I iniciar · K parar · J continuar</div>
    </details>
    <div class="ia-grid four">
      <button class="ia-chip" id="ink-manga">${ICO.book}<span>Mangá</span></button>
      <button class="ia-chip" id="ink-auto">✓<span>Auto-próx</span></button>
      <button class="ia-chip" id="ink-voice">${ICO.voice}<span>Voz</span></button>
      <button class="ia-chip" id="ink-eye">🌙<span>Olho</span></button>
    </div>
    <details class="ia-fold">
      <summary>Mais atalhos</summary>
      <div class="ia-grid">
        <button class="ia-chip" id="ink-perf">⚡<span>Leve</span></button>
        <button class="ia-chip" id="ink-full">⛶<span>Tela cheia</span></button>
        <button class="ia-chip" id="ink-girl">👧<span>Menina</span></button>
        <button class="ia-chip" id="ink-sharec">🔗<span>Compartilhar</span></button>
        <button class="ia-chip" id="ink-skipintro" title="Fecha avisos e novidades que o site abre ao entrar">⏭<span>Pular telas</span></button>
      </div>
    </details>
  </div>

  <div class="ia-pane hide" data-pane="tune">
    <div class="ia-sec">Voz do audiolivro</div>
    <select class="ia-inp" id="ink-vsel"></select>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-vr-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-vr">1×</span>
      <button class="ia-chip" id="ink-vr+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Filtro de olho</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyel-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyel">25%</span>
      <button class="ia-chip" id="ink-eyel+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Skins</div>
    <div class="ia-skins" role="group" aria-label="Escolher aparência">
      ${SKINS.map(k => `<button class="ia-skin" data-skin="${k.id}" type="button" aria-pressed="${cfg.skin === k.id}" title="Aplicar skin ${k.nome}"><span class="ia-swatch sw-${k.id}" aria-hidden="true"></span><span class="ia-skin-name">${k.emo} ${k.nome}</span></button>`).join('')}
    </div>
    <div class="ia-sec">Missão: meta de páginas</div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-meta-btn">🎯 <span id="ink-meta-lbl">Ligar meta</span></button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-meta-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-meta-val">10</span>
      <button class="ia-chip" id="ink-meta+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Meta diária de leitura</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-daily-" aria-label="Diminuir meta diária">−</button>
      <span class="ia-val" id="ink-daily-val">10 páginas</span>
      <button class="ia-chip" id="ink-daily+" aria-label="Aumentar meta diária">+</button>
    </div>
  </div>

  <div class="ia-pane" data-pane="music">
    <div class="ia-sec">YouTube</div>
    <input class="ia-inp" id="ink-yt-url" type="text" inputmode="url" autocomplete="off" placeholder="Cole o link (vídeo ou playlist)">
    <div class="ia-row">
      <button class="ia-chip" id="ink-yt-go" style="flex:2">▶ Tocar link</button>
      <button class="ia-chip" id="ink-yt-show" title="Mostrar/ocultar vídeo">🎬</button>
      <button class="ia-chip" id="ink-yt-x" title="Fechar player">✖</button>
    </div>
    <div id="ink-yt-box"></div>
    <div class="ia-sec">Controles</div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-music-prev">⏮</button>
      <button class="ia-chip" id="ink-music-play">▶</button>
      <button class="ia-chip" id="ink-music-next">⏭</button>
    </div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-music-vol-">🔉 −</button>
      <span class="ia-val" id="ink-music-vol">60%</span>
      <button class="ia-chip" id="ink-music-vol+">🔊 +</button>
    </div>
    <div class="ia-row">
      <button class="ia-chip" id="ink-duck">🎧 Baixar volume na fala</button>
    </div>
    <div class="ia-mstat" id="ink-music-status"></div>
    <details class="ia-fold">
      <summary>☁ Drive (opcional)</summary>
    <input class="ia-inp" id="ink-mus-url" type="text" autocomplete="off" placeholder="URL do app da web (Apps Script)">
    <input class="ia-inp" id="ink-mus-key" type="password" autocomplete="off" placeholder="Chave">
    <div class="ia-row">
      <button class="ia-chip" id="ink-mus-sync">☁ Sincronizar</button>
      <button class="ia-chip" id="ink-mus-shuf">🔀</button>
    </div>
    <div class="ia-music-list" id="ink-music-list"></div>
    </details>
  </div>

  <div class="ia-pane hide" data-pane="more">
    <div class="ia-statbox" id="ink-stats"></div>
    <details class="ia-fold">
      <summary>😴 Timer de sono</summary>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-slm-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-slm">Desligado</span>
      <button class="ia-chip" id="ink-slm+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-slc-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-slc">Sem limite de cap.</span>
      <button class="ia-chip" id="ink-slc+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-mstat" id="ink-sl-st"></div>
    </details>
    <details class="ia-fold">
      <summary>🌙 Filtro automático</summary>
    <div class="ia-row"><button class="ia-chip" id="ink-eyeauto">Auto por horário</button></div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyef-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyef">das 20h</span>
      <button class="ia-chip" id="ink-eyef+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-eyet-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-eyet">às 7h</span>
      <button class="ia-chip" id="ink-eyet+" aria-label="Aumentar">+</button>
    </div>
    </details>
    <details class="ia-fold">
      <summary>📖 Leitura e idioma</summary>
    <div class="ia-grid">
      <button class="ia-chip" id="ink-perwork">📌<span>Por obra</span></button>
      <button class="ia-chip" id="ink-skip">🧹<span>Pular lixo</span></button>
      <button class="ia-chip" id="ink-media">🔒<span>Tela bloq.</span></button>
    </div>
    <div class="ia-row"><button class="ia-chip" id="ink-skipauto">⏭ Pular telas sozinho</button></div>
    <div class="ia-sec">Idioma do OCR / voz</div>
    <select class="ia-inp" id="ink-ocrl"></select>
    </details>
    <details class="ia-fold">
      <summary>💘 Cantada</summary>
    <div class="ia-row">
      <button class="ia-chip" id="ink-cp">📋 Copiar</button>
      <button class="ia-chip" id="ink-sharep">💬 Enviar</button>
    </div>
    </details>
    <details class="ia-fold">
      <summary>🔁 Pronúncia e fala</summary>
    <div class="ia-row"><button class="ia-chip" id="ink-repeat">🔁 Repetir última fala</button></div>
    <textarea class="ia-inp" id="ink-dict" spellcheck="false" placeholder="Uma por linha: Luffy=Lúfi"></textarea>
    </details>
    <details class="ia-fold">
      <summary>⭐ Favoritos</summary>
    <input class="ia-inp" id="ink-fav-note" maxlength="80" placeholder="Anotação (opcional)">
    <div class="ia-row"><button class="ia-chip" id="ink-fav-add">⭐ Salvar esta página</button></div>
    <div id="ink-fav-list"></div>
    </details>
    <details class="ia-fold">
      <summary>⌨ Atalhos (PC)</summary>
    <div style="white-space:pre-line">Alt+Shift+P: ler / pausar
Alt+Shift+V: voz
Alt+Shift+R: repetir fala
Alt+Shift+S: salvar favorito
Alt+Shift+M: minimizar / expandir painel
Alt+Shift+I: iniciar preparo · K: parar · J: continuar</div>
    </details>
    <details class="ia-fold">
      <summary>📍 Marcadores e Ler depois</summary>
      <input class="ia-inp" id="ink-bookmark-note" maxlength="100" placeholder="Anotação do marcador (opcional)">
      <div class="ia-row"><button class="ia-chip" id="ink-bookmark-add">📍 Marcar página</button><button class="ia-chip" id="ink-later-add">＋ Ler depois</button></div>
      <div class="ia-sec">Marcadores</div><div id="ink-bookmark-list"></div>
      <div class="ia-sec">Ler depois</div><div id="ink-later-list"></div>
      <div class="ia-sec">Histórico desta obra</div><div id="ink-history-list"></div>
    </details>
    <details class="ia-fold">
      <summary>💾 Backup completo</summary>
    <textarea class="ia-inp" id="ink-bk" spellcheck="false" placeholder="Exporte aqui, ou cole um backup e toque em Importar"></textarea>
    <div class="ia-row">
      <button class="ia-chip" id="ink-bk-ex">💾 Exportar tudo</button>
      <button class="ia-chip" id="ink-bk-im">📥 Importar texto</button>
      <button class="ia-chip" id="ink-bk-file-btn">📂 Abrir arquivo</button>
      <input id="ink-bk-file" type="file" accept=".json,application/json" hidden>
    </div>
    </details>
  </div>
</div>`;
        (document.body || document.documentElement).appendChild(u);
        if (!panelViewportEventsBound) {
            window.addEventListener('resize', syncPanelViewport, { passive: true });
            window.addEventListener('orientationchange', syncPanelViewport, { passive: true });
            panelViewportEventsBound = true;
        }

        // ---- Handlers ----
        // O botão de leitura não deve trocar a aba do painel. Mantém a aba
        // realmente selecionada antes do clique e bloqueia qualquer clique
        // acidental propagado para os controles de navegação.
        const toggleReadFromPanel = ev => {
            if (ev) { ev.preventDefault(); ev.stopPropagation(); }
            const panel = $('ink-panel');
            const selected = panel && panel.querySelector('.ia-tab.on[data-tab]');
            const tabBefore = selected ? selected.dataset.tab : (cfg.tab || 'read');
            if (cfg.tab !== tabBefore) { cfg.tab = tabBefore; saveCfg(); }
            if (Prep.on) setStatus('⚠ Espere o preparo terminar ou pare-o');
            else if (running) stop('Parado.');
            else mainLoop();
            // refreshPanel() atualiza os botões de execução; a navegação fica
            // sob controle do usuário e permanece na aba que estava aberta.
            if (cfg.tab !== tabBefore) { cfg.tab = tabBefore; saveCfg(); }
            applyTab();
        };
        $('ink-go').onclick = toggleReadFromPanel;
        $('ink-mini-go').onclick = toggleReadFromPanel;
        $('ink-event-missions-scan').onclick = () => { EVENT_MISSIONS.lastScan = 0; scanEventMissions(); setStatus('Missões do evento atualizadas.'); };
        $('ink-event-missions-start').onclick = toggleEventMissionRun;
        $('ink-event-missions-all').onclick = () => {
            EVENT_MISSIONS.lastScan = 0;
            scanEventMissions(true);
            processReadyEventClaims();
            setStatus('⚡ Missões verificadas e resgates disponíveis acionados. Confira o evento para confirmar.');
        };
        scanEventMissions();
        $('ink-prep').onclick = () => Prep.start(false, { simulate: cfg.prepQueueAuto ? !!cfg.prepQueueSim : !!cfg.prepSimMode });
        $('ink-prep-scan').onclick = () => {
            cfg.prepScanAlt = !cfg.prepScanAlt;
            saveCfg();
            $('ink-prep-scan').textContent = cfg.prepScanAlt ? '🔴 Varredura: alternativa' : '🔴 Varredura: normal';
            $('ink-prep-scan').classList.toggle('on', cfg.prepScanAlt);
            setStatus(cfg.prepScanAlt
                ? '🔴 Varredura alternativa ligada: aguardando contador estável e controles das bolhas'
                : '🔴 Varredura normal ligada: reconhecendo a linha vermelha do site');
        };
        $('ink-prep-scan').textContent = cfg.prepScanAlt ? '🔴 Varredura: alternativa' : '🔴 Varredura: normal';
        $('ink-prep-scan').classList.toggle('on', !!cfg.prepScanAlt);
        $('ink-prep-go').onclick = () => Prep.start(true);
        $('ink-prep-sim').onclick = () => { cfg.prepSimMode = !cfg.prepSimMode; saveCfg(); $('ink-prep-sim').classList.toggle('on', cfg.prepSimMode); setStatus(cfg.prepSimMode ? '🧪 Simulação ligada: o preparo não salva alterações' : '🧰 Modo normal de preparo'); };
        $('ink-prep-copy').onclick = () => Prep.copyReport();
        $('ink-prep-retry').onclick = () => Prep.retryFailed();
        $('ink-prep-undo').onclick = () => Prep.rollback();
        $('ink-prep-notify').onclick = () => { cfg.prepNotify = cfg.prepNotify === false; saveCfg(); $('ink-prep-notify').textContent = cfg.prepNotify ? '🔔 Avisos: ligados' : '🔕 Avisos: desligados'; };
        $('ink-prep-pace').onclick = () => { cfg.prepAutoPace = cfg.prepAutoPace === false; saveCfg(); $('ink-prep-pace').textContent = cfg.prepAutoPace ? '⚡ Ritmo adaptativo: ligado' : '⏸ Ritmo adaptativo: desligado'; $('ink-prep-pace').classList.toggle('on', cfg.prepAutoPace); };
        $('ink-prep-permission').onclick = async () => { if (!('Notification' in window)) { setStatus('Notificações não suportadas neste navegador'); return; } try { const p = await Notification.requestPermission(); cfg.prepNotifications = p === 'granted'; saveCfg(); $('ink-prep-permission').textContent = cfg.prepNotifications ? '🔔 Notificações ativadas' : 'Ativar notificação'; setStatus(cfg.prepNotifications ? '✓ Notificações ativadas' : 'Notificações não autorizadas'); } catch(e) { setStatus('⚠ Não consegui ativar notificações'); } };
        $('ink-queue-add').onclick = () => PrepQueue.addListed();
        $('ink-queue-current').onclick = () => PrepQueue.addCurrent();
        $('ink-queue-run').onclick = () => PrepQueue.start();
        $('ink-queue-clear').onclick = () => PrepQueue.clear();
        $('ink-queue-pause').onclick = () => PrepQueue.pause();
        $('ink-tinta').classList.toggle('on', !!cfg.tintaStop);
        $('ink-tinta').onclick = () => { cfg.tintaStop = !cfg.tintaStop; saveCfg(); $('ink-tinta').classList.toggle('on', cfg.tintaStop); setStatus(cfg.tintaStop ? '⏸ O preparo vai parar quando as Tintas de hoje acabarem' : '▶ O preparo segue mesmo com as Tintas acabadas'); };
        $('ink-upd-chk').onclick = () => checkUpdate(true);
        $('ink-news-btn').onclick = () => openNews();
        $('ink-min').onclick = () => { cfg.min = !cfg.min; saveCfg(); applyMin(); };
        $$('[data-tab]', u).forEach(b => b.onclick = () => { cfg.tab = b.dataset.tab; saveCfg(); applyTab(); });
        $('ink-cont').onclick = goContinue;
        $('ink-manga').onclick = () => { cfg.manga = !cfg.manga; saveCfg(); workSave(); OrderBar.sync(); refreshPanel(); };
        $('ink-auto').onclick = () => { cfg.auto = !cfg.auto; saveCfg(); refreshPanel(); };
        $('ink-voice').onclick = toggleVoice;
        $('ink-eye').onclick = toggleEye;
        $('ink-girl').onclick = () => { cfg.girl = !cfg.girl; saveCfg(); applyTheme(); };
        $('ink-perf').onclick = () => { cfg.perf = !isPerf(); saveCfg(); tickStop(); applyTheme(); refreshPanel(); };
        $('ink-full').onclick = toggleFull;
        $('ink-sharec').onclick = shareChapter;
        $('ink-skipintro').onclick = () => { SkipIntro.now(); };
        $$('[data-skin]', u).forEach(b => b.onclick = () => { cfg.skin = b.dataset.skin; saveCfg(); applyTheme(); });
        $('ink-meta-btn').onclick = metaToggle;
        $('ink-meta-').onclick = () => { cfg.metaGoal = Math.max(1, cfg.metaGoal - 1); saveCfg(); metaPaint(); refreshPanel(); };
        $('ink-meta+').onclick = () => { cfg.metaGoal = Math.min(300, cfg.metaGoal + 1); saveCfg(); metaPaint(); refreshPanel(); };
        $('ink-daily-').onclick = () => { cfg.dailyGoal = Math.max(1, cfg.dailyGoal - 1); saveCfg(); statsPaint(); refreshPanel(); };
        $('ink-daily+').onclick = () => { cfg.dailyGoal = Math.min(300, cfg.dailyGoal + 1); saveCfg(); statsPaint(); refreshPanel(); };

        // voz
        $('ink-vsel').onchange = e => { cfg.vname = e.target.value; saveCfg(); };
        const stepRate = d => {
            let i = 0, best = 1e9;
            VRATES.forEach((v, k) => { const dd = Math.abs(v - cfg.vrate); if (dd < best) { best = dd; i = k; } });
            cfg.vrate = VRATES[Math.min(VRATES.length - 1, Math.max(0, i + d))];
            saveCfg(); refreshPanel();
        };
        $('ink-vr-').onclick = () => stepRate(-1);
        $('ink-vr+').onclick = () => stepRate(1);

        // olho
        const stepEye = d => { cfg.eyeLvl = Math.min(0.6, Math.max(0.05, Math.round((cfg.eyeLvl + d) * 100) / 100)); saveCfg(); applyEye(); refreshPanel(); };
        $('ink-eyel-').onclick = () => stepEye(-0.05);
        $('ink-eyel+').onclick = () => stepEye(0.05);

        // música
        $('ink-yt-url').value = cfg.ytUrl || '';
        $('ink-yt-url').addEventListener('keydown', e => { if (e.key === 'Enter') ytLoad(); });
        $('ink-yt-go').onclick = ytLoad;
        $('ink-yt-x').onclick = () => { ytStop(); musStatus('Player fechado'); };
        $('ink-yt-show').onclick = () => { cfg.ytShow = !cfg.ytShow; saveCfg(); refreshPanel(); };
        $('ink-music-play').onclick = musToggle;
        $('ink-music-prev').onclick = () => musNext(-1);
        $('ink-music-next').onclick = () => musNext(1);
        $('ink-music-vol-').onclick = () => musVolStep(-0.1);
        $('ink-music-vol+').onclick = () => musVolStep(0.1);
        $('ink-duck').onclick = () => { cfg.duck = cfg.duck === false; saveCfg(); if (cfg.duck === false) musDuck(false); refreshPanel(); };
        $('ink-mus-url').value = cfg.musicUrl || '';
        $('ink-mus-key').value = cfg.musicKey || '';
        $('ink-mus-url').onchange = e => { cfg.musicUrl = e.target.value.trim(); saveCfg(); };
        $('ink-mus-key').onchange = e => { cfg.musicKey = e.target.value.trim(); saveCfg(); };
        $('ink-mus-sync').onclick = musSync;
        $('ink-mus-shuf').onclick = () => { MUS.shuffle = !MUS.shuffle; $('ink-mus-shuf').classList.toggle('on', MUS.shuffle); };

        // mais
        $('ink-slm-').onclick = () => { cfg.sleepMin = stepIn(SLEEP_MIN, cfg.sleepMin | 0, -1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slm+').onclick = () => { cfg.sleepMin = stepIn(SLEEP_MIN, cfg.sleepMin | 0, 1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slc-').onclick = () => { cfg.sleepCaps = stepIn(SLEEP_CAP, cfg.sleepCaps | 0, -1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-slc+').onclick = () => { cfg.sleepCaps = stepIn(SLEEP_CAP, cfg.sleepCaps | 0, 1); saveCfg(); refreshPanel(); if (running) sleepArm(); };
        $('ink-eyeauto').onclick = () => { cfg.eyeAuto = !cfg.eyeAuto; EYEA.last = null; saveCfg(); eyeAutoTick(); refreshPanel(); };
        const hr = (k, d) => { cfg[k] = ((cfg[k] | 0) + d + 24) % 24; EYEA.last = null; saveCfg(); eyeAutoTick(); refreshPanel(); };
        $('ink-eyef-').onclick = () => hr('eyeFrom', -1);
        $('ink-eyef+').onclick = () => hr('eyeFrom', 1);
        $('ink-eyet-').onclick = () => hr('eyeTo', -1);
        $('ink-eyet+').onclick = () => hr('eyeTo', 1);
        $('ink-perwork').onclick = () => { cfg.perWork = !cfg.perWork; saveCfg(); if (cfg.perWork) workSave(); refreshPanel(); };
        $('ink-skip').onclick = () => { cfg.skipJunk = !cfg.skipJunk; saveCfg(); refreshPanel(); };
        $('ink-skipauto').onclick = () => { cfg.skipIntro = !cfg.skipIntro; saveCfg(); refreshPanel(); };
        $('ink-media').onclick = () => { cfg.media = cfg.media === false; saveCfg(); if (cfg.media === false) kaStop(); else if (running) kaStart(); refreshPanel(); };
        const sel = $('ink-ocrl');
        OCR_LANGS.forEach(l => { const o = document.createElement('option'); o.value = l.id; o.textContent = l.nome; sel.appendChild(o); });
        sel.onchange = e => {
            cfg.ocrLang = e.target.value; cfg.vname = ''; saveCfg(); fillVoices(); refreshPanel();
            if (cfg.voice) ocrWorker().catch(x => setStatus('⚠ OCR: ' + (x.message || x)));
        };
        $('ink-cp').onclick = copyCantada;
        $('ink-sharep').onclick = () => shareText(TICK.cur || '');
        $('ink-bk-ex').onclick = backupExport;
        $('ink-bk-im').onclick = backupImport;
        $('ink-bk-file-btn').onclick = () => $('ink-bk-file').click();
        $('ink-bk-file').onchange = async e => {
            const file = e.target.files && e.target.files[0]; if (!file) return;
            try { $('ink-bk').value = await file.text(); backupImport(); }
            catch (err) { setStatus('⚠ Não consegui ler o arquivo de backup'); }
            e.target.value = '';
        };
        $('ink-repeat').onclick = repeatLine;
        $('ink-dict').value = cfg.dict || '';
        $('ink-dict').oninput = e => { cfg.dict = e.target.value; saveCfg(); };
        $('ink-fav-add').onclick = favAdd;
        $('ink-bookmark-add').onclick = bookmarkAdd;
        $('ink-later-add').onclick = laterAddCurrent;
        favPaint(); bookmarkPaint(); laterPaint(); historyPaint(); PrepQueue.paint();
        $('ink-prep-sim').classList.toggle('on', !!cfg.prepSimMode);
        $('ink-prep-notify').textContent = cfg.prepNotify === false ? '🔕 Avisos: desligados' : '🔔 Avisos: ligados';
        $('ink-prep-pace').textContent = cfg.prepAutoPace === false ? '⏸ Ritmo adaptativo: desligado' : '⚡ Ritmo adaptativo: ligado';
        $('ink-prep-pace').classList.toggle('on', cfg.prepAutoPace !== false);
        $('ink-prep-permission').textContent = cfg.prepNotifications ? '🔔 Notificações ativadas' : 'Ativar notificação';
        document.addEventListener('keydown', hotkeys, true);

        // campos de texto: não deixa as teclas vazarem pros atalhos do site
        ['keydown', 'keyup', 'keypress'].forEach(t => u.addEventListener(t, e => {
            if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.stopPropagation();
        }));

        // Drag (e toque no título = copiar a cantada)
        const head = $('ink-head');
        let drag = null;
        const onDown = e => {
            if (e.button > 0 || e.target.closest('button')) return;
            const r = u.getBoundingClientRect();
            drag = { id: e.pointerId, ox: e.clientX - r.left, oy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, w: r.width, h: r.height, moved: false, title: !!e.target.closest('#ink-title') };
            try { head.setPointerCapture(e.pointerId); } catch (x) { }
            e.preventDefault();
        };
        const onMove = e => {
            if (!drag || e.pointerId !== drag.id) return;
            if (!drag.moved) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return; drag.moved = true; }
            const x = Math.max(0, Math.min(innerWidth - drag.w, e.clientX - drag.ox));
            const y = Math.max(0, Math.min(innerHeight - drag.h, e.clientY - drag.oy));
            u.style.left = x + 'px'; u.style.top = y + 'px'; u.style.bottom = 'auto'; u.style.right = 'auto';
            cfg.pos = { x, y };
        };
        const onUp = e => {
            if (!drag || e.pointerId !== drag.id) return;
            const d = drag; drag = null;
            if (d.moved) saveCfg();
            else if (d.title && e.type === 'pointerup') copyCantada();
        };
        head.addEventListener('pointerdown', onDown);
        head.addEventListener('pointermove', onMove);
        head.addEventListener('pointerup', onUp);
        head.addEventListener('pointercancel', onUp);
        // abrir/fechar uma seção muda a altura: mantém o painel dentro da tela
        u.addEventListener('toggle', applyPos, true);

        fillVoices(); musPaintList(); musPaintBtn();
        refreshPanel(); applyTheme(); applyTab(); applyMin(); applyEye(); metaPaint(); contPaint(); statsPaint();
    }

    function applyTab() {
        const u = $('ink-panel'); if (!u) return;
        const t = ['music', 'tune', 'more'].includes(cfg.tab) ? cfg.tab : 'read';
        $$('[data-tab]', u).forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
        $$('[data-pane]', u).forEach(pn => pn.setAttribute('role', 'tabpanel'));
        const r = u.querySelector('[data-pane="read"]'), m = u.querySelector('[data-pane="music"]'), x = u.querySelector('[data-pane="more"]'), tu = u.querySelector('[data-pane="tune"]');
        if (r) r.classList.toggle('hide', t !== 'read');
        if (tu) tu.classList.toggle('hide', t !== 'tune');
        if (x) x.classList.toggle('hide', t !== 'more');
        if (m) m.classList.toggle('ghost', t !== 'music'); // fica fora da tela (não some) p/ o YouTube continuar tocando
        if (t === 'more') statsPaint();
        applyPos();
    }
    function applyMin() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('min', !!cfg.min);
        const b = $('ink-min');
        if (b) b.innerHTML = cfg.min ? ICO.max : ICO.min;
        applyPos();
    }
    function applyPos() {
        const u = $('ink-panel'); if (!u || !cfg.pos) return;
        const r = u.getBoundingClientRect();
        const x = Math.min(Math.max(0, cfg.pos.x), Math.max(0, innerWidth - r.width));
        const y = Math.min(Math.max(0, cfg.pos.y), Math.max(0, innerHeight - r.height));
        u.style.left = x + 'px'; u.style.top = y + 'px'; u.style.bottom = 'auto'; u.style.right = 'auto';
    }
    /* ---- Modo menina: cantadas rolando no lugar do título/versão ---- */
    const CANTADAS = [
        "Você tem um mapa? Porque eu me perdi no brilho dos seus olhos.",
        "Você não é pescoço, mas mexeu com a minha cabeça.",
        "Se você fosse um sanduíche, seu nome seria x-princesa!",
        "Me chama de espírito obsessor e me deixa te possuir.",
        "Eu perdi meu número de telefone, me empresta o seu?",
        "Você não usa calcinha, você usa um porta-joias",
        "Havia dois ursos o Beijaeu e o Mebeija, então, o Beijaeu morreu. Quem sobrou?",
        "Seu nome é Tamara, né? Por que você TAMARAvilhosa.",
        "Estou fazendo uma campanha de doação de órgãos! Então, não quer doar seu coração pra mim?",
        "Você é o ovo que faltava na minha marmita.",
        "Você não foi feita com velas, fitinhas vermelhas, mel e rosas, mas é uma simpatia!",
        "Eu vou te dar um beijo. Se você não gostar, me devolve, tá?",
        "Não me formei em cardiologia, mas quero cuidar do seu coração.",
        "Você achou a minha chave, porque só ela abre o cadeado do seu coração.",
        "Se te fizer sorrir e com o olhar te conquistar, não a deixa partir, chegou a hora de amar.",
        "Nos detalhes da vida, você é o arco-íris que sempre enfeita o meu céu.",
        "Fazer Enem, só se for pra entrar no seu coração.",
        "No Whatsapp é ruim, deixa eu falar no seu ouvidinho.",
        "Se nada é para sempre, então, vem ser meu nada.",
        "Você é linda, mas está um pouco pálida: talvez seja cansaço de estar sempre passando no meu pensamento.",
        "Se beleza brotasse em ovos você seria dona da granja inteira!",
        "Você é o doce de leite que falta no meu churros.",
        "Seu pai é dono da Tam? — Não, por quê? — Porque queria saber como é que faz pra ter um avião desse em casa!",
        "Papo de urubu, pena de galinha, se você quer um beijinho dê uma risadinha.",
        "Eu não sou o Luciano Huck, mas eu quero você no meu lar doce lar, sua linda!",
        "Em cima da colina passa boi passa boiada, só saio da sua frente quando for minha namorada.",
        "Você não é piso molhado, mas eu já tô pronto, pra te passar o rodo, sua linda!",
        "Gata, eu rezo 1/3, para achar 1/2 De te levar pra 1/4!",
        "Me chama de previsão do tempo e diz que tá rolando um clima.",
        "Não sou traficante, mas eu quero a sua boca.",
        "Meu nome é Arnaldo, mas pode me chamar de Naldo, pois quando eu te vi perdi o ar.",
        "Seu pai é mecânico? Porque você é uma graxinha!",
        "Meu nome é muito grande. Melhor você me chamar de “Amor”.",
        "Você acredita em amor à primeira vista ou devo passar por aqui mais uma vez?",
        "Gata, você não é semáforo, mas é de parar o trânsito.",
        "Não sou o Papai Noel, mas eu poderia te proporcionar uma noite feliz.",
        "Você não é GPS quebrado, mas me deixa sem rumo.",
        "Você não é colesterol, mas afetou meu coração.",
        "Fica comigo que eu faço esquecer o João. — Que João? — Viu só, já está esquecendo…",
        "A pressa é sua inimiga? Porque eu ouvi dizer que a pressa é inimiga da perfeição.",
        "Pode até ter muita gente interessada, mas só consigo achar você interessante.",
        "Com você, parei de entender matemática. Sinto que somos sempre 1, apesar de sermos 2.",
        "Você é tão desejada quanto uma sexta-feira!",
        "Me perdi dentro de mim mesmo. E, quando me encontrei, foi com saudades de você.",
        "Aquele chocolate que faz declaração: Serenata de Amor.",
        "Black Friday do meu beijo: pede um e leva dois.",
        "Pessoas tentam agradar pessoas com coisas de valores. Eu tento te agradar com tudo que sou. Tem algo mais valioso do que isso?",
        "Você é poesia personificada.",
        "Agora, eu entendo qual a razão de chamarem de borboletas no estômago.",
        "Não existe amor à primeira vista. O que existe é a pessoa certa, no momento certo. Você por acaso estava lá!",
        "Casando comigo você nunca vai pegar na enxada! Só vai ter que fazer amor desde a manhã até a madrugada!",
        "Primeiramente, você é tão linda que não caga, lança bombom!",
        "Eu não sou plano de saúde, mas, se você quiser, eu acabo com a sua carência, sua linda.",
        "“Pulei na água até o umbigo, então, quer ficar comigo?”",
        "Gata, me pega no colo? É que minha mãe vem vindo e eu queria contar que andei de avião.",
        "Será que desligaram o wi-fi da horta? Meu chuchuzinho não está online.",
        "Tem certeza de que você não é um extraterrestre? Porque você abduziu o meu coração.",
        "Gata, seu nome é Camila? — Sim, por quê? — Então, vem “camilamber”!",
        "Você tem um band-aid? Porque ralei meu joelho caindo de amores por você.",
        "Se você está aqui, quem está gerenciando o céu?",
        "Você é tão gata que se eu te matar de amor ainda sobram mais 6 vidas.",
        "A economia grega anda tão ruim assim? — Por quê? — Porque até uma deusa grega como você veio morar aqui!",
        "Se felicidade fosse dinheiro, você seria o Banco Central e eu seria o maior investidor.",
        "Me passa o seu Twitter? O meu pai disse que eu devo seguir o meu sonho.",
        "Gata, você deve comer Photoshop no café da manhã! Pra ser tão linda assim!",
        "Desculpe, eu não já fiquei com você antes? Não? Vamos dar um jeito nisso.",
        "Não sou manteiga de cacau, mas adoraria amaciar seus lábios.",
        "Gata, que roupa feia, tira isso agora, sua linda!",
        "Sabe qual a diferença entre você e um milhão de reais? É que um milhão de reais eu tenho na minha casa.",
        "Vamos viajar o mundo usando meus créditos de desconto no Airbnb?",
        "Você é sempre gostosa assim ou hoje tá fantasiada de lasanha?",
        "Gata, você é uma paçoca? Porque só de sentir o cheiro já dá vontade de comer, sua linda!",
        "Você tem brigadeiro? — Não. — Então, me dá um beijinho.",
        "Você gosta de Toddy? Se você quiser, eu posso ser Toddynho seu.",
        "Você é como um bom café da manhã… Dá energia para um novo dia.",
        "Me chama de demaquilante e me deixa tirar seu batom.",
        "Gata, por você eu dou até um stop no jogo online, bebê.",
        "Eu até ficaria comigo mesmo, mas vou deixar essa oportunidade para você.",
        "Você não é Receita Federal, mas poderia se declarar pra mim.",
        "É melhor você controlar sua língua. Guarde ela aqui, junto da minha.",
        "Gata, queria saber se doeu quando você caiu do céu.",
        "O Natal está chegando, e eu não acredito em Papai Noel, mas queria que ele me desse você de presente de fim de ano.",
        "O único mal que eu quero para você, é que a sua mãe seja minha sogra.",
        "Eu só posso estar com problema de visão, porque eu não vejo a hora de te dar uns pega.",
        "Você não é horário de verão, mas eu gostaria de perder uma hora com você.",
        "Você não é GPS, mas queria encontrar o caminho das curvas do seu corpo.",
        "Nessa brincadeira de dizer que te amei, muitas vezes já fui campeão. Agora, me dê a recompensa e deixe eu entrar no teu coração.",
        "Quer saber uma verdade constrangedora? Eu nunca fui beijado por um anjo. Então, quer ser a primeira?",
        "Soube que você é a chave perfeita para abrir a porta do meu coração.",
        "Alguém sabe me dizer se Cicatricure já está curando as feridas do coração?",
        "Eu não sou o Yoshi, mas daria minha vida por você.",
        "Você não é o Pikachu, mas é sempre a minha primeira escolha.",
        "Meu amor é igual level no Tibia, infinito.",
        "Gata, desliga esse firewall e me deixa entrar em você.",
        "Você não é o Death Note, mas também causa ataque cardíaco.",
        "Quando eu te vi até joguei fora o meu Memory Card, você é inesquecível.",
        "Você vai receber a carta de Hogwarts, porque o que você faz com o meu coração só pode ser bruxaria.",
        "Meu sonho era ser o Batman para que você me chamasse sempre que precisasse de alguém. Como não tenho bat-sinal, vem de zap!",
        "Você conhece o Mario? Então, vem ser minha Peach!",
        "Eu sei que não sou herói da DC, mas você, com certeza, é, porque olha… que Maravilha.",
        "Não sou o Stephen King, mas meu coração fica iluminado quando você olha pra mim.",
        "Você não é Tesseract, entretanto, é a única pessoa capaz de abrir as portas do meu coração.",
        "Quando eu te vi deu tela azul…",
        "Me chama de Ash Ketchum, que eu te mostro meu Pikachu.",
        "Não sei sua composição corporal, mas chutaria lítio, neodímio, oxigênio e carbono. Sabe por quê? Porque você é Li-Nd-O-NA.",
        "Nosso amor é de outro mundo, porque mesmo fora da gravidade da Terra, eu ainda ficaria caidinho por você.",
        "Gata, entre Star Wars e Star Trek, eu queria mesmo era star com você.",
        "Se você fosse um algoritmo, seria o mais eficiente em roubar meu coração",
        "Gata, você é a senha do meu wi-fi, porque, sempre que te vejo, minha conexão fica mais forte.",
        "Você não é o Google, mas tem tudo o que eu procuro, sua linda!",
        "Desculpa, não te ouvi. Ah, você não falou nada? E não quer começar a falar comigo agora?",
        "Sempre fui bom em língua portuguesa, mas depois que te conheci notei que o dicionário ainda não tem uma palavra que defina com exatidão a tua perfeição.",
        "A previsão do meu horóscopo acertou em cheio. Ela dizia que hoje seria um dia de grandes emoções por causa da entrada de um novo amor na minha vida.",
        "Vou guardar para sempre esse dia na memória, porque foi o dia que eu conheci você, o amor da minha vida.",
        "Baixou a temperatura? Não? É que desde que você se aproximou de mim senti tantos arrepios.",
        "Hoje escutei uma música que me lembrou a que vai tocar no nosso casamento.",
        "Ei, o cupido te ligou? Ele queria pedir para você devolver o meu coração.",
        "Eu não sou dinheiro, mas posso te fazer feliz!",
        "Meu amor por você é igual à obra do governo: nunca acaba.",
        "Você é muito fofo(a), mas temos um problema: você gosta ou não de passas?",
        "O meu telefone continua corrigindo automaticamente seu nome para “Amor”. Acredito que seja um sinal.",
        "Você não é massagem cardíaca, mas reanima o meu coração!",
        "Eu queria ser grego, mas grego eu não posso ser, porque grego tem várias deusas e minha única deusa é você.",
        "Vontade de fazer aquilo que começa com s: ser o amor da sua vida.",
        "Com licença, você teria um amigo em comum que pudesse nos apresentar?",
        "Está vendo este meu amigo? Então, ele quer saber se você me acha fofo(a).",
        "Existe um vazio no meu coração que tem as suas medidas.",
        "Se preto fosse paixão e branco fosse carinho, o que eu sinto por você seria xadrezinho.",
        "Posso tirar uma foto sua? É para mostrar ao Papai Noel o que eu quero de presente.",
        "Da próxima vez que alguém me perguntar qual é meu tipo, irei mostrar a sua foto de perfil.",
        "Está calor, né? Mas não é de hoje que eu me derreto por você.",
        "Eu tenho uma memória terrível. Felizmente, você é inesquecível.",
        "Não sou poeta, mas seus olhos são a inspiração que eu precisava.",
        "Quando estou ao seu lado, sinto como se estivesse flutuando nas nuvens.",
        "Você é a definição perfeita de fofura. Não consigo resistir!",
        "Seu sorriso é como um raio de sol em um dia chuvoso. Não consigo evitar sorrir quando estou perto de você.",
        "Sua mãe é uma rosa e seu pai um jasmim, admiro os dois porque fizeram você especialmente para mim.",
        "Você pode não ser o meu primeiro/minha primeira, mas pode ser meu último/minha última.",
        "Estou escrevendo um artigo sobre as coisas boas da vida. Posso te incluir nele?",
        "Sua presença é tão cativante que o tempo parece parar quando você entra em uma sala.",
        "A sua companhia ilumina qualquer ambiente.",
        "Em um mundo repleto de imitações, você é uma obra-prima original que impressiona a todos ao redor.",
        "Seu charme e graça são como uma dança delicada que encanta a todos que têm o privilégio de testemunhar.",
        "Seus olhos brilham como safiras preciosas, e sua voz é como um suave acorde de violino.",
        "Você é uma poesia em movimento, sua delicadeza encanta a todos ao seu redor.",
        "Em um mundo ruidoso, sua elegância se destaca em um sussurro suave, conquistando corações sem esforço.",
        "Nada na vida é perfeito, mas você é o que mais se aproxima da perfeição.",
        "Seu pai é astronauta? Porque você é uma estrela.",
        "Você é de Brasília? Porque é um tesouro nacional.",
        "Ei, acabei de notar que você me notou. Então só queria avisar que notei você também.",
        "Onde é que eu deixo meu currículo para concorrer à vaga de amor da sua vida?",
        "Seu nome é VIVO? Porque você é tudo o que eu mais quero.",
        "Você acredita em amor à primeira vista? Nem eu. Espera, deixa eu te olhar de novo.",
        "Gata, você não é enquete do Datafolha, mas me deixa com a curiosidade de saber o resultado.",
        "Você é a tradução da palavra perfeição no dicionário.",
        "Eu não sou jardineiro, mas eu quero cuidar do seu jardim.",
        "Você é o arco-íris da minha vida.",
        "Me chama de outdoor e deixa eu fazer propaganda da sua beleza.",
        "Você é o meu mundo, mas eu quero ser o seu universo.",
        "Seu sorriso é a chave para o meu coração.",
        "Você é tão linda que até as flores invejam você.",
        "Me dê uma chance de te fazer feliz.",
        "Você é a música que eu mais gosto de ouvir.",
        "Você é a molécula de hidrogênio? Porque sem você não posso existir.",
        "Gata, eu sou um elétron e você é um próton. Nós dois juntos formamos um átomo de amor.",
        "Se eu fosse um ácido nucleico, você seria a minha hélice complementar.",
        "Você é uma equação matemática? Porque sem você não faz sentido.",
        "Querida, eu sou como o DNA helicase, eu quero desembrulhar seu código genético.",
        "Gato, você é um neutrino? Porque você é extremamente rápido e passa por mim sem nenhum impedimento.",
        "Você é um exoplaneta? Porque eu quero estudar tudo sobre você.",
        "Você é a minha constante de Planck. Sem você, nada faz sentido.",
        "Você é a hipótese de Riemann? Porque eu não posso deixar de pensar em você.",
        "Você é como um campo magnético, eu sou a carga elétrica e juntos nós podemos criar algo incrível.",
        "Gato, eu sou um químico e você é meu experimento favorito.",
        "Você é como uma molécula de hidrocarboneto, simples, mas com um potencial ilimitado.",
        "Você é uma força fundamental da natureza? Porque eu não posso resistir a você.",
        "Você é uma molécula aromática? Porque você é excepcionalmente bonita e única.",
        "Gata, você é um fóton? Porque você ilumina meu mundo.",
        "Você é tão linda(o) que acelera meu batimento cardíaco mais rápido do que um reator nuclear.",
        "Você é o carbono? Porque eu sinto uma ligação especial entre nós.",
        "Meu amor por você é como a entropia, sempre aumentando e nunca diminuindo.",
        "Você é o potencial de ação do meu neurônio, porque me deixa eletrizado(a) sempre que te vejo.",
        "Se você fosse um fóssil, eu te desenterraria e te chamaria de tesouro, sua linda.",
        "Se eu fosse uma enzima, seria helicase para despir seu DNA e replicar nosso amor.",
        "Você deve ser a força gravitacional, porque você atrai meu olhar onde quer que esteja.",
        "Meu amor por você é como pi: irracional, infinito e impossível de ser calculado.",
        "Eu só quero que você saiba, que eu estou pensando em você agora mesmo.",
        "Se você me der um beijo eu te dou um doce, um doce, um doce",
        "Você é a luz que ilumina o meu caminho, é o amor que eu sinto todo dia",
        "Você é como uma canção de amor, que não sai da minha cabeça",
        "Você é a música que eu quero tocar, a razão do meu cantar",
        "Você é a minha melodia preferida, não consigo tirar você da minha mente",
        "Você é como uma música que eu não consigo parar de ouvir, sempre presente em minha mente",
        "Você é a letra mais bonita que eu já escrevi, a canção que eu sempre quis ouvir",
        "Você é o meu ritmo, a batida do meu coração, a música que me faz feliz",
        "Você é como uma sinfonia perfeita, cada nota, cada acorde, é como música para os meus ouvidos",
        "Você é como uma música que toca no meu coração, que me faz sorrir, que me faz sonhar",
        "Você é a trilha sonora da minha vida, a melodia que eu quero cantar para sempre",
        "Você é como uma música que eu não consigo parar de ouvir, que me faz dançar, que me faz feliz",
        "Você é a música que eu sempre quis escrever, a canção que eu sempre quis cantar",
        "Você é como uma música que me faz sentir vivo, que me faz sonhar, que me faz amar",
        "Você é o meu filme favorito, não consigo parar de assistir a você.",
        "Você é o meu par perfeito para assistir ao filme ‘Um Amor Para Recordar’",
        "Eu gostaria de convidá-lo para assistir a um filme comigo. Qualquer um, desde que você esteja lá.",
        "Você é a minha cena favorita em cada filme",
        "Você é tão incrível que eu me sinto como se estivesse em um filme de ação toda vez que estou com você",
        "Eu queria ser a sua mocinha em um filme de aventura",
        "Você é o meu final feliz em cada filme romântico",
        "Você é a minha ‘Era Uma Vez’ preferida. E eu adoraria ser o seu ‘Felizes Para Sempre’",
        "Gato, você é tão lindo que poderia ser o protagonista de qualquer filme",
        "Você é o meu filme de terror favorito, porque eu sempre tenho um susto quando você chega perto.",
        "Eu poderia passar o dia inteiro assistindo a filmes com você. Vamos tentar isso?",
        "Gato, eu adoraria ser a protagonista do seu filme de amor",
        "Você é o meu ator favorito, e eu adoraria ter uma cena romântica com você",
        "Gata, você é tão incrível que eu sinto como se estivesse em um filme de comédia romântica toda vez que estou com você",
        "Você é o meu herói de ação preferido, e eu adoraria ser a sua parceira em qualquer missão",
        "Você é um sol em um dia de chuva.",
        "Com você, o meu clima interno está sempre ensolarado.",
        "Não precisa chover, só quero você molhada(o) de suor.",
        "Você é como um arco-íris em um dia cinzento.",
        "Você me faz sentir como se estivesse em um dia ensolarado mesmo quando está chovendo.",
        "Com você, o clima sempre fica quente.",
        "Você é a brisa fresca que eu preciso em um dia quente.",
        "Você é como uma tempestade de verão, intensa e inesquecível.",
        "Você é o meu clima ideal para qualquer dia.",
        "Com você, eu não preciso de sol para me aquecer.",
        "Você é como uma nevasca, linda e mágica.",
        "Com você, o inverno se torna a minha estação favorita.",
        "Você é a brisa suave que me acalma em um dia quente.",
        "Com você, até mesmo uma tempestade fica tranquila.",
        "Você é como um raio de sol em um dia nublado.",
        "Seu sorriso é como a resposta certa na prova, me faz sentir um verdadeiro vencedor.",
        "Você é como o lápis HB, sempre presente nas minhas anotações.",
        "Com você, eu me sinto como em uma aula de química, atraído pela sua química pessoal.",
        "Com você, eu sinto que posso conquistar qualquer coisa, assim como conquistei minha formatura.",
        "Com você, eu me sinto como em uma aula de matemática, encontrando a solução perfeita.",
        "Com você, eu me sinto como em uma aula de artes, apreciando a beleza de cada detalhe.",
        "Você é a luz do meu palco, iluminando todos os meus passos.",
        "Com você, eu me sinto como em uma peça de Shakespeare, vivendo um amor proibido.",
        "Você é como um ator de primeira classe, me fazendo querer aplaudir cada gesto seu.",
        "Você é como uma obra-prima teatral, capaz de me fazer sentir emoções intensas.",
        "Você é como uma trilha sonora emocionante, capaz de me fazer sentir cada nota.",
        "Seu sorriso é como o motor de um carro, me faz acelerar o coração.",
        "Você é como uma Harley Davidson, intensa e cheia de estilo.",
        "Você é como uma Lamborghini, exótica e fascinante.",
        "Se eu tivesse que escolher entre ter uma Ferrari e passar um tempo com você, escolheria você. Porque a única coisa melhor do que uma Ferrari é uma companhia maravilhosa."
    ];
    const TICK = { order: [], i: 0, on: false, t: 0, cur: '' };
    const tickNext = () => {
        if (TICK.i >= TICK.order.length) {
            TICK.order = CANTADAS.map((_, k) => k);
            for (let k = TICK.order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [TICK.order[k], TICK.order[j]] = [TICK.order[j], TICK.order[k]]; }
            TICK.i = 0;
        }
        return CANTADAS[TICK.order[TICK.i++]];
    };
    function tickStart() {
        const t = $('ink-title'); if (!t) return;
        if (TICK.on && t.querySelector('.ia-tick-in')) return;
        clearTimeout(TICK.t);
        TICK.on = true;
        t.textContent = '';
        t.classList.add('tick');
        const sp = document.createElement('span');
        sp.className = 'ia-tick-in';
        t.appendChild(sp);
        let reduce = false; try { reduce = matchMedia('(prefers-reduced-motion:reduce)').matches; } catch (e) { }
        const still = reduce || isPerf();   // modo leve: texto parado, sem redesenhar a tela o tempo todo
        t.classList.toggle('still', still);
        if (still) sp.style.paddingLeft = '0';
        const show = () => {
            if (!TICK.on || !sp.isConnected) return;
            if (still && TICK.cur && (document.hidden || cfg.min)) { TICK.t = setTimeout(show, 20000); return; }
            const s = tickNext();
            TICK.cur = s;
            sp.textContent = s;
            if (still) { sp.style.display = 'inline'; TICK.t = setTimeout(show, 20000); return; }
            sp.style.animation = 'none'; void sp.offsetWidth;
            sp.style.animation = `ink-tick ${Math.max(9, (s.length * 5.5 + 170) / 38).toFixed(1)}s linear 1`;
        };
        sp.addEventListener('animationend', show);
        show();
    }
    function tickStop() {
        TICK.on = false; clearTimeout(TICK.t);
        const t = $('ink-title'); if (!t) return;
        t.classList.remove('tick');
        t.textContent = '';
    }

    function applyTheme() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('boy', !cfg.girl && curSkin().id === 'gato');
        SKINS.forEach(k => u.classList.toggle('skin-' + k.id, curSkin().id === k.id));
        $$('[data-skin]', u).forEach(b => {
            const selected = b.dataset.skin === curSkin().id;
            b.classList.toggle('on', selected);
            b.setAttribute('aria-pressed', selected ? 'true' : 'false');
        });
        const t = $('ink-title');
        if (t) {
            t.title = curSkin().nome + ' ' + VERSION;
            if (cfg.girl) tickStart();
            else { tickStop(); t.textContent = curSkin().nome + ' ' + VERSION; }
        }
        const g = $('ink-girl');
        if (g) g.classList.toggle('on', cfg.girl);
        newsTheme();
    }
    function applyEye() {
        let o = $('ink-eye-el');
        if (!cfg.eye || !location.pathname.startsWith('/ler/')) { if (o) o.remove(); }
        else {
            if (!o) {
                o = document.createElement('div');
                o.id = 'ink-eye-el';
                o.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482000' + (IS_MOBILE ? '' : ';mix-blend-mode:multiply');
                document.body.appendChild(o);
            }
            const a = Math.min(0.6, Math.max(0.05, cfg.eyeLvl));
            o.style.background = IS_MOBILE ? `rgba(255,150,40,${0.04 + a * 0.3})` : `rgba(255,${Math.round(190 - a * 150)},${Math.round(110 - a * 150)},${0.35 + a * 0.9})`;
        }
        const b = $('ink-eye'); if (b) b.classList.toggle('on', cfg.eye);
    }
    function toggleEye() { cfg.eye = !cfg.eye; saveCfg(); applyEye(); }
    function toggleVoice() {
        cfg.voice = !cfg.voice; saveCfg(); refreshPanel();
        if (!cfg.voice) { cancelSpeech(); musDuck(false); return; }
        if (!TTS || !ptVoices().length) setStatus('⚠ Nenhuma voz encontrada para este idioma');
        else ocrWorker().then(() => { if (!running) setStatus('Audiolivro pronto'); }).catch(e => setStatus('⚠ OCR: ' + (e.message || e)));
    }
    function fillVoices() {
        const sel = $('ink-vsel'); if (!sel) return;
        const list = ptVoices();
        const cur = currentVoice();
        sel.textContent = '';
        if (!list.length) { const o = document.createElement('option'); o.textContent = 'Nenhuma voz para este idioma'; sel.appendChild(o); return; }
        list.forEach(v => {
            const o = document.createElement('option');
            o.value = v.name; o.textContent = (isNatural(v) ? '★ ' : '') + v.name.replace(/^Microsoft\s+/, '');
            if (cur && v.name === cur.name) o.selected = true;
            sel.appendChild(o);
        });
    }
    function refreshPanel() {
        const u = $('ink-panel'); if (!u) return;
        u.classList.toggle('run', running);
        u.classList.toggle('lite', isPerf());
        const g = $('ink-go');
        const mg = $('ink-mini-go');
        // só recria os ícones quando o estado muda
        if (g && g.dataset.run !== String(running)) {
            g.dataset.run = String(running);
            g.innerHTML = running ? ICO.pause + '<span>Pausar</span>' : ICO.play + '<span>Ler sozinho</span>';
            if (mg) mg.innerHTML = running ? ICO.pause : ICO.play;
        }
        // 4.13.3: cada texto só é reescrito se mudou (setText)
        const ma = $('ink-manga'); if (ma) ma.classList.toggle('on', cfg.manga);
        const au = $('ink-auto'); if (au) au.classList.toggle('on', cfg.auto);
        const vo = $('ink-voice'); if (vo) vo.classList.toggle('on', cfg.voice);
        const pe = $('ink-perf'); if (pe) pe.classList.toggle('on', isPerf());
        const ey = $('ink-eye'); if (ey) ey.classList.toggle('on', cfg.eye);
        setText($('ink-vr'), String(cfg.vrate) + '×');
        setText($('ink-eyel'), Math.round(cfg.eyeLvl * 100) + '%');
        setText($('ink-meta-val'), String(cfg.metaGoal));
        setText($('ink-daily-val'), `${cfg.dailyGoal} páginas`);
        const dk = $('ink-duck'); if (dk) dk.classList.toggle('on', cfg.duck !== false);
        const ys = $('ink-yt-show'); if (ys) ys.classList.toggle('on', cfg.ytShow !== false);
        const yb = $('ink-yt-box'); if (yb) yb.classList.toggle('off', cfg.ytShow === false);
        // novidades 4.5.0
        const fu = $('ink-full'); if (fu) fu.classList.toggle('on', !!cfg.full);
        setText($('ink-slm'), cfg.sleepMin ? cfg.sleepMin + ' min' : 'Desligado');
        setText($('ink-slc'), cfg.sleepCaps ? cfg.sleepCaps + (cfg.sleepCaps === 1 ? ' capítulo' : ' capítulos') : 'Sem limite de cap.');
        const ea = $('ink-eyeauto'); if (ea) ea.classList.toggle('on', !!cfg.eyeAuto);
        setText($('ink-eyef'), 'das ' + (cfg.eyeFrom | 0) + 'h');
        setText($('ink-eyet'), 'às ' + (cfg.eyeTo | 0) + 'h');
        const pw = $('ink-perwork'); if (pw) pw.classList.toggle('on', !!cfg.perWork);
        const sk = $('ink-skip'); if (sk) sk.classList.toggle('on', !!cfg.skipJunk);
        const me = $('ink-media'); if (me) me.classList.toggle('on', cfg.media !== false);
        const sa = $('ink-skipauto'); if (sa) sa.classList.toggle('on', cfg.skipIntro !== false);
        const ol = $('ink-ocrl'); if (ol && ol.value !== curLang().id) ol.value = curLang().id;
        contPaint();
        musPaintBtn();
    }

    /* ================================================================== *
     * 15. INIT
     * ================================================================== */
    function init() {
        injectCSS();
        buildPanel();
        applyPos();
        BubbleSorter.start();
        OrderBar.build();
        mediaInit();
        SkipIntro.start();
        if (window.InkNative && cfg.full) applyFull();
        // Retoma o ponto exato da leitura guardado no histórico, se a obra abrir na mesma página.
        let resumeRecord = null;
        try {
            resumeRecord = JSON.parse(sessionStorage.getItem('ink_resume') || 'null');
            if (resumeRecord) sessionStorage.removeItem('ink_resume');
        } catch (e) { }
        resumeRecord = resumeRecord || cfg.last;
        if (!cfg.prepQueueAuto && !(cfg.prep && cfg.prep.path === location.pathname) && resumeRecord && resumeRecord.path === location.pathname + location.search && Number(resumeRecord.page) > 1) {
            READ_RESUME.busy = true;
            let touched = false;
            const cancelResume = () => { touched = true; READ_RESUME.busy = false; };
            document.addEventListener('pointerdown', cancelResume, { once: true, capture: true });
            document.addEventListener('keydown', cancelResume, { once: true, capture: true });
            setTimeout(async () => {
                try {
                    if (!touched) {
                        const st = await new Promise(resolve => {
                            const t0 = Date.now();
                            const poll = () => { const v = readState(); const n = v.p != null ? v.p : v.pg; if (n != null || Date.now() - t0 > 7000) return resolve(v); setTimeout(poll, 100); };
                            poll();
                        });
                        const currentPage = st.p != null ? st.p : st.pg;
                        if (!touched && currentPage != null && currentPage < Number(resumeRecord.page)) await Prep.resumeToPage(resumeRecord.page);
                        else if (!touched) setStatus('↩ Você parou em: ' + (resumeRecord.label || `página ${resumeRecord.page}`));
                    }
                } finally {
                    READ_RESUME.busy = false;
                    document.removeEventListener('pointerdown', cancelResume, true);
                    document.removeEventListener('keydown', cancelResume, true);
                }
            }, 1700);
        } else if (resumeRecord) {
            if (resumeRecord.label) setTimeout(() => setStatus('↩ Você parou em: ' + resumeRecord.label), 1800);
        }
        // novidades: na 1ª instalação só marca como vista; depois de atualizar, abre sozinho uma vez
        if (!cfg.seenVer) { cfg.seenVer = VERSION; saveCfg(); }
        else if (cfg.seenVer !== VERSION) setTimeout(() => { if (!$('ink-news')) openNews(); }, 2500);
        newsDot();
        setTimeout(() => checkUpdate(false), 4000);
        setInterval(() => checkUpdate(false), 6 * 3600 * 1000);
        // o site é SPA: reavalia a barra de capítulos, o filtro de olho, a obra atual e o "continuar" ao navegar
        setInterval(() => { try { workTick(); eyeAutoTick(); if (document.hidden) return; siteTick(); OrderBar.build(); applyEye(); contPaint(); } catch (e) { } }, 1500);
        // grava onde você está lendo (mais espaçado no modo leve)
        setInterval(() => { try { trackRead(); } catch (e) { } }, isPerf() ? 4000 : 2500);
        eyeAutoTick();
        PrepQueue.resumeOnOpen();
    }
    const safeInit = guard('init', init);
    const boot = async () => {
        // Aguarda a recuperação (limitada a 1,2 s na abertura do banco) antes
        // de montar a interface, evitando aplicar configurações restauradas tarde demais.
        try { await restoreCfgFromIndexedDB(); }
        catch (e) {
            if (!/IndexedDB indisponível/i.test(String(e && (e.message || e) || e))) logErr('config-restore', e);
        }
        safeInit();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();

    console.info(`[Ink] v${VERSION} carregado`);
})();
/*INK_EOF*/
