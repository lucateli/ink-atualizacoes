// ==UserScript==
// @name         Ink Leitor
// @namespace    ink-leitor
// @version      5.0.0
// @description  Leitor automático, OCR, TTS, música, ordenador de bolhas (HQ/Marvel/BR/TMJ), preparo de capítulo, timer de sono e estatísticas — sem IA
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
 *  4. Manter a declaração de versão no formato constante, com três componentes numéricos.
 *  5. NÃO apagar nem mover a ÚLTIMA linha do arquivo: o comentário de uma linha só com
 *     a palavra INK_EOF entre barra-asterisco e asterisco-barra, como já está no final.
 *     (o painel recusa atualizar se o arquivo do GitHub vier cortado, sem esse marcador).
 * ==================================================================== */
(() => {
    'use strict';
    if (window.__ink) return;
    window.__ink = true;

    /* ---- Isolamento de erros do script para não afetar o site ---- */
    const ERRS = [];
    const logErr = (onde, e) => {
        try {
            ERRS.push({ onde, msg: String((e && (e.stack || e.message)) || e).slice(0, 300), t: Date.now() });
            if (ERRS.length > 20) ERRS.shift();
            console.warn('[Ink] erro em ' + onde, e);
        } catch (x) { }
    };
    window.__inkErrs = ERRS;
    // Estado central simples para painel, diagnóstico e integrações futuras.
    window.__inkState = window.__inkState || { version: '4.30.0', status: '', running: false, page: '', method: '', lastAction: '', lastRecovery: 0, methodHistory: [] };
    window.__inkState.version = '5.0.0';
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

    /* Estado resiliente do modo seguro: memória + sessionStorage + espelho localStorage.
       Se um armazenamento falhar, o contador continua persistente no próximo disponível. */
    const SAFE_STATE = (() => {
        const mem = Object.create(null);
        const key = k => 'ink_guard_' + k;
        const read = k => {
            if (Object.prototype.hasOwnProperty.call(mem, k)) return mem[k];
            try { const v = sessionStorage.getItem(key(k)); if (v !== null) { mem[k] = v; return v; } } catch (e) { }
            try { const v = localStorage.getItem(key(k)); if (v !== null) { mem[k] = v; return v; } } catch (e) { }
            return null;
        };
        const write = (k, v) => {
            v = String(v); mem[k] = v;
            let ok = false;
            try { sessionStorage.setItem(key(k), v); ok = true; } catch (e) { }
            try { localStorage.setItem(key(k), v); ok = true; } catch (e) { }
            return ok;
        };
        const remove = k => {
            delete mem[k];
            try { sessionStorage.removeItem(key(k)); } catch (e) { }
            try { localStorage.removeItem(key(k)); } catch (e) { }
        };
        return { read, write, remove };
    })();

    /* Estado resiliente: cópias versionadas em memória, sessionStorage e localStorage.
       A leitura escolhe a cópia válida mais recente; falhas isoladas não interrompem o leitor. */
    const RESILIENT_STATE = (() => {
        const memory = Object.create(null);
        const prefix = 'ink_resilient_v1:';
        const validPayload = raw => {
            try { const value = JSON.parse(raw); return !!value && typeof value === 'object' && !Array.isArray(value); }
            catch (e) { return false; }
        };
        const decode = raw => {
            if (typeof raw !== 'string' || !raw) return null;
            try {
                const item = JSON.parse(raw);
                if (item && item.__inkStateStore === 1 && typeof item.payload === 'string' &&
                    Number.isFinite(item.updatedAt) && validPayload(item.payload)) {
                    return { raw, payload: item.payload, updatedAt: item.updatedAt };
                }
                if (validPayload(raw)) return { raw, payload: raw, updatedAt: 0 };
            } catch (e) { }
            return null;
        };
        const read = key => {
            const candidates = [];
            const add = raw => { const item = decode(raw); if (item) candidates.push(item); };
            add(memory[key]);
            try { add(sessionStorage.getItem(prefix + key)); } catch (e) { }
            try { add(localStorage.getItem(prefix + key)); } catch (e) { }
            if (key === 'ink_cfg_v4') {
                try { add(localStorage.getItem(key)); } catch (e) { }
            }
            if (!candidates.length) return null;
            candidates.sort((a, b) => b.updatedAt - a.updatedAt);
            const best = candidates[0];
            memory[key] = best.raw;
            return best.payload;
        };
        const write = (key, payload) => {
            if (!validPayload(payload)) return { memory: false, session: false, local: false };
            const raw = JSON.stringify({ __inkStateStore: 1, updatedAt: Date.now(), payload });
            const result = { memory: true, session: false, local: false };
            memory[key] = raw;
            try { sessionStorage.setItem(prefix + key, raw); result.session = true; } catch (e) { }
            try { localStorage.setItem(prefix + key, raw); result.local = true; } catch (e) { }
            return result;
        };
        return { read, write };
    })();

    /* modo seguro: duração limitada; falha de storage nunca pode zerar o contador de tentativas */
    const SAFE = (() => {
        const stamp = Number(SAFE_STATE.read('safe')) || 0;
        if (!stamp || !Number.isFinite(stamp)) return false;
        const age = Date.now() - stamp;
        if (age < 0 || age >= 30 * 60000) { SAFE_STATE.remove('safe'); return false; }
        return true;
    })();
    if (SAFE) console.info('[Ink] modo seguro ativo');

    /* Recuperação limitada: no máximo 2 reloads por ciclo; cooldown e bloqueio em memória
       impedem loops mesmo se sessionStorage/localStorage estiverem indisponíveis. */
    (() => {
        const RX = /O Ink n[aã]o abriu neste aparelho/i;
        const startedAt = Date.now();
        let reloadRequested = false, badSince = 0;
        const tick = () => {
            if (reloadRequested || !document.body) return;
            const bodyText = document.body.textContent || '';
            const bad = bodyText.length < 4000 && RX.test(bodyText) && !document.querySelector('#ink-panel');
            if (!bad) {
                badSince = 0;
                // Uma página que permaneceu sem a mensagem de falha por 20s
                // confirma inicialização estável e limpa tentativas antigas.
                if (Date.now() - startedAt > 20000) {
                    SAFE_STATE.remove('retry');
                    SAFE_STATE.remove('safe');
                }
                if (Date.now() - startedAt > 60000) clearInterval(iv);
                return;
            }
            if (!badSince) badSince = Date.now();
            // Ignora mensagens transitórias durante a hidratação/carregamento do site.
            if (Date.now() - badSince < 4500) return;
            const raw = SAFE_STATE.read('retry');
            const n = Math.max(0, Math.min(2, Number(raw) || 0));
            if (n >= 2) {
                try { setStatus('⚠ O site não abriu após 2 tentativas confirmadas. Parei as recargas para evitar loop.'); } catch (e) { }
                clearInterval(iv);
                return;
            }
            const next = n + 1;
            SAFE_STATE.write('retry', next);
            if (next >= 2) SAFE_STATE.write('safe', Date.now());
            reloadRequested = true;
            clearInterval(iv);
            // Uma única recarga por execução, mesmo que o armazenamento esteja indisponível.
            location.reload();
        };
        const iv = setInterval(tick, 1500);
    })();
    /* O bloco legado foi removido: SAFE_STATE e a recuperação limitada acima são a única implementação. */

    const VERSION = '5.0.0';
    try { window.__inkState.version = VERSION; } catch (e) { }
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
    const rnd = (a, b) => a + Math.random() * (b - a);
    const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const txt = el => (el.textContent || '').replace(/\s+/g, ' ').trim();

    /* ================================================================== *
     *  2. CONFIG
     * ================================================================== */
    const CFG_KEY = 'ink_cfg_v4';
    const DEFAULTS = {
        speed: 1.5, auto: true, voice: false, vrate: 1, vname: '',
        dict: '', favs: [], prep: null,               // pronúncia, favoritos e preparo
        manga: false, vert: false, method: '', methodM: '',  // vert = webtoon/manhwa (rolagem vertical)
        girl: true, skin: 'gato',
        eye: false, eyeLvl: 0.25,
        perf: null, anx: 0, metaGoal: 10,
        pos: null, min: false, tab: 'read',
        musicUrl: '', musicKey: '', musicVol: 0.6,
        ytUrl: '', ytShow: true, duck: true, updSkip: '',
        // Preferências de continuidade e recursos adicionais
        last: null,                       // onde parou: { path, label, t }
        perWork: true, works: {}, tmjModes: {}, tmjLearned: {}, prepHistory: [], // preferências e histórico por obra
        prepAutoStart: true, tmjAutoStart: false, tmjOcrAssist: false, tmjFast: false, tmjReviewAmbiguous: true, hqReviewAmbiguous: true,
        sleepMin: 0, sleepCaps: 0,        // timer de sono (minutos / capítulos)
        eyeAuto: false, eyeFrom: 20, eyeTo: 7,
        media: true,                      // controles na tela de bloqueio
        skipJunk: true,                   // pular balões sem sentido no audiolivro
        ocrLang: 'por',
        stats: { days: {} },
        full: false,
        seenVer: '',                      // última versão cujas novidades você já viu
        skipIntro: true,                  // fecha sozinho avisos/novidades que o site abre ao entrar
        autoMin: false,                   // minimiza o painel ao iniciar a leitura
        hideStatus: false,                // esconde a linha de status quando minimizado
        // Opções de automação de leitura
        autoStart: false,                 // inicia a leitura sozinho ao abrir um capítulo
        dwellMul: 1,                      // multiplicador do tempo entre balões (0.5–2)
        pauseMs: 1800,                    // ms sem toque para retomar após pausa do usuário
        retryStuck: true,                 // ao travar, esquece o método e tenta de novo
        notifyEnabled: true, notifyErrors: true, notifyUpdates: true, notifyConnection: false, notifyDesktop: false,
    };
    const cfg = { ...DEFAULTS };
    try { Object.assign(cfg, JSON.parse(RESILIENT_STATE.read(CFG_KEY) || '{}')); } catch (e) { }
    if (!cfg.works || typeof cfg.works !== 'object' || Array.isArray(cfg.works)) cfg.works = {};
    if (!cfg.tmjModes || typeof cfg.tmjModes !== 'object' || Array.isArray(cfg.tmjModes)) cfg.tmjModes = {};
    if (!cfg.tmjLearned || typeof cfg.tmjLearned !== 'object' || Array.isArray(cfg.tmjLearned)) cfg.tmjLearned = {};
    if (!Array.isArray(cfg.prepHistory)) cfg.prepHistory = [];
    // Auto-preparar fica ligado por padrão; migra a versão 4.24.0, que o introduziu desligado.
    if (cfg.seenVer === '4.24.0') cfg.prepAutoStart = true;
    cfg.prepAutoStart = cfg.prepAutoStart !== false;
    cfg.tmjAutoStart = !!cfg.tmjAutoStart;
    cfg.tmjOcrAssist = !!cfg.tmjOcrAssist;
    cfg.tmjFast = !!cfg.tmjFast;
    cfg.tmjReviewAmbiguous = cfg.tmjReviewAmbiguous !== false;
    if (!cfg.stats || typeof cfg.stats !== 'object' || !cfg.stats.days) cfg.stats = { days: {} };

    let _saveT;
    const saveCfg = () => { clearTimeout(_saveT); _saveT = setTimeout(() => { try { RESILIENT_STATE.write(CFG_KEY, JSON.stringify(cfg)); } catch (e) { logErr('saveCfg-resilient', e); } }, 150); };
    if (cfg.seenVer === '4.24.0') saveCfg();
    const isPerf = () => cfg.perf == null ? IS_MOBILE : !!cfg.perf;

    const SKINS = [
        { id: 'gato', nome: 'Gatinha', emo: '🐱' },
        { id: 'lobo', nome: 'Lobo', emo: '🐺' },
    ];
    const curSkin = () => SKINS.find(s => s.id === cfg.skin) || SKINS[0];

    const OCR_LANGS = [
        { id: 'por', nome: 'Português', vl: 'pt' },
        { id: 'por+eng', nome: 'Português + Inglês', vl: 'pt' },
        { id: 'eng', nome: 'Inglês', vl: 'en' },
        { id: 'jpn', nome: 'Japonês', vl: 'ja' },
    ];
    const curLang = () => OCR_LANGS.find(l => l.id === cfg.ocrLang) || OCR_LANGS[0];

    /* Notificações locais: avisos visuais configuráveis, sem interromper a leitura. */
    const InkNotifications = (() => {
        let timer = 0;
        const defaults = () => {
            if (typeof cfg.notifyEnabled !== 'boolean') cfg.notifyEnabled = true;
            if (typeof cfg.notifyErrors !== 'boolean') cfg.notifyErrors = true;
            if (typeof cfg.notifyUpdates !== 'boolean') cfg.notifyUpdates = true;
            if (typeof cfg.notifyConnection !== 'boolean') cfg.notifyConnection = false;
            if (typeof cfg.notifyDesktop !== 'boolean') cfg.notifyDesktop = false;
        };
        const show = (title, message, type = 'info', category = 'event') => {
            defaults();
            if (!cfg.notifyEnabled) return;
            if (category === 'error' && !cfg.notifyErrors) return;
            if (category === 'update' && !cfg.notifyUpdates) return;
            if (category === 'connection' && !cfg.notifyConnection) return;
            try {
                let box = $('ink-notification');
                if (!box) {
                    box = document.createElement('div');
                    box.id = 'ink-notification';
                    box.setAttribute('role', 'status');
                    box.setAttribute('aria-live', 'polite');
                    (document.body || document.documentElement).appendChild(box);
                }
                box.dataset.type = type;
                box.textContent = '';
                const head = document.createElement('strong');
                head.textContent = String(title || 'Ink Leitor');
                const body = document.createElement('span');
                body.textContent = String(message || '');
                const close = document.createElement('button');
                close.type = 'button'; close.setAttribute('aria-label', 'Fechar notificação');
                close.textContent = '×';
                close.onclick = () => { clearTimeout(timer); box.remove(); };
                box.append(head, body, close);
                box.hidden = false;
                clearTimeout(timer);
                timer = setTimeout(() => { if (box.isConnected) box.remove(); }, 6500);
            } catch (e) { }
            if (cfg.notifyDesktop && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try { new Notification(String(title || 'Ink Leitor'), { body: String(message || ''), tag: 'ink-leitor-' + category }); } catch (e) { }
            }
        };
        const test = () => show('Notificações ativadas', 'Este é um aviso de teste do Ink Leitor.', 'success', 'event');
        defaults();
        return { show, test };
    })();

    const setStatus = msg => {
        const value = String(msg == null ? '' : msg);
        const el = $('ink-status'); if (el && el.textContent !== value) el.textContent = value;
        try { window.__inkState.status = value; window.__inkState.statusAt = Date.now(); } catch (e) { }
    };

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
        cfg.works[k] = { speed: cfg.speed, manga: !!cfg.manga, vert: !!cfg.vert, t: Date.now() };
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
            setInterval(schedule, 3000);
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
        const RX_TXT = /^(fechar|close|dismiss|pular|skip|pular\s+tudo|pular\s+tutorial|agora\s+n[aã]o|n[aã]o\s+agora|depois|mais\s+tarde|talvez\s+depois|n[aã]o,?\s+obrigad[oa]|cancelar|entendi|ok|beleza|continuar\s+lendo|ir\s+para\s+a\s+leitura|x|×|✕|✖|╳)$/i;
        const RX_ATTR = /(fechar|close|dismiss|pular|skip|dismiss|hide)/i;
        const RX_NOT = /(compartilh|share|curti|like|play|voltar|back|menu|search|busca|ver\s+agora|aceitar|confirmar|quero)/i;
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
     *  3c. FECHAR AVISO DE INSTALAÇÃO NO MOBILE
     *  Fecha somente o cartão "Instale o Ink" usando o botão "Entendi".
     *  Não fecha outros diálogos nem interfere no leitor.
     * ================================================================== */
    const MobileInstallNotice = (() => {
        if (!IS_MOBILE) return { start() {} };
        let queued = false;
        const attempted = new WeakMap();
        const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const visible = el => {
            if (!el || !el.isConnected) return false;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return false;
            const cs = getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05;
        };
        function findNotice() {
            const all = $$('body *').filter(el => el.children.length === 0 && norm(el.textContent).includes('instale o ink') && visible(el));
            for (const heading of all) {
                let box = heading;
                for (let i = 0; i < 8 && box && box !== document.body; i++, box = box.parentElement) {
                    const content = norm(box.textContent);
                    if (content.includes('instale o ink') && content.includes('entendi') && content.length < 1800) return box;
                }
            }
            return null;
        }
        function closeNotice() {
            const box = findNotice();
            if (!box) return;
            const n = attempted.get(box) || 0;
            if (n >= 5) return;
            const buttons = $$('button,[role="button"],a,[tabindex]', box);
            const btn = buttons.find(el => visible(el) && norm(el.textContent) === 'entendi');
            if (!btn) return;
            attempted.set(box, n + 1);
            try { btn.click(); } catch (e) { logErr('mobile-install-dismiss', e); }
        }
        function schedule() {
            if (queued) return;
            queued = true;
            setTimeout(() => { queued = false; try { closeNotice(); } catch (e) { logErr('mobile-install-dismiss', e); } }, 250);
        }
        function start() {
            if (SAFE) return;
            schedule();
            new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'aria-hidden'] });
            setInterval(schedule, 1800);
        }
        return { start };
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

    const visible = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 120 && r.width < 320; };
    const sane = {
        ctr: m => +m[1] >= 1 && +m[1] <= +m[2] && +m[3] >= 1 && +m[3] <= +m[4],
        pg: m => +m[2] > 1 && +m[1] >= 1 && +m[1] <= +m[2],
        pct: m => +m[1] >= 0 && +m[1] <= 100
    };

    const scanState = () => {
        const mine = $('ink-panel');
        let c = null, g = null, p = null;
        for (const n of $$('div,span,p,button')) {
            if (n.childElementCount > 3 || (mine && mine.contains(n)) || _bad.has(n) || !visible(n)) continue;
            const t = n.textContent;
            if (!t || t.length > 30) continue;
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
        o.cam = camSig();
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
        let e = document.elementFromPoint(innerWidth / 2, innerHeight * 0.45);
        while (e && e !== document.body) {
            const r = e.getBoundingClientRect();
            if (r.width > 300 && r.width < innerWidth * 0.9 && r.height > 300) return r;
            e = e.parentElement;
        }
        return { left: innerWidth * .05, width: innerWidth * .9, top: innerHeight * .2, height: innerHeight * .5 };
    };

    const clickAt = (x, y) => {
        const t = document.elementFromPoint(x, y) || document.body;
        const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(tp => {
            t.dispatchEvent(tp.startsWith('pointer') ? new PointerEvent(tp, { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(tp, o));
        });
        return true;
    };

    const swipe = dir => {
        const r = stageRect(), y = r.top + r.height * 0.5;
        const x0 = r.left + r.width * (dir < 0 ? 0.75 : 0.25);
        const t = document.elementFromPoint(x0, y) || document.body;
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
            const r = stageRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) || document.body;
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
     *   - plano B: quando a miniatura NÃO é um recorte (size="auto"),
     *     lê a posição pelas caixas numeradas desenhadas sobre a página
     *   - ordenação com limiares adaptativos à altura média
     *     das bolhas e lógica de fileiras + colunas empilhadas alinhada à leitura
     *     real de HQs brasileiras (E→D, C→B; empilhados de cima para baixo).
     * ================================================================== */
    const BubbleSorter = (() => {
        let isOpen = false;
        let lastAnalysis = { mode: '', confidence: 0, stability: 0, count: 0, learned: false, ocr: null, reason: 'ainda não analisado' };
        const TILE = '.bz-order__tile';

        function findModal() {
            const m = document.querySelector('.bz-order');
            if (m) return m;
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
            const scope = modal || document;
            let t = $$(TILE, scope);
            if (!t.length) {
                const track = scope.querySelector('.bz-order__track');
                if (track) t = [...track.children];
            }

            // O Ink pode montar a miniatura como <img> ou background em um
            // descendente, antes de aplicar .bz-order__thumb. Não confundir o
            // botão "+" de adicionar com uma bolha real.
            const hasVisual = el => {
                if (!el) return false;
                if (el.querySelector('.bz-order__thumb,img,canvas,svg image')) return true;
                const nodes = [el, ...el.querySelectorAll('*')].slice(0, 30);
                return nodes.some(node => {
                    try {
                        const bg = getComputedStyle(node).backgroundImage;
                        return !!bg && bg !== 'none' && /url\(/i.test(bg);
                    } catch (e) { return false; }
                });
            };
            const real = t.filter(el => {
                if (!el || el.matches('button,[role="button"]')) return false;
                const label = [el.getAttribute('aria-label'), el.getAttribute('title'),
                    el.getAttribute('data-testid'), el.className].join(' ');
                if (/adicionar|add|\+/i.test(label) && !hasVisual(el)) return false;
                // Aceita visual, rótulo de bolha, ou balões numerados típicos do organizador.
                return hasVisual(el) || /bolha|bal[aã]o|bubble/i.test(label) || /\b(?:bal[aã]o|bolha)?\s*#?\d{1,2}\b/i.test(label);
            });
            if (real.length) return real;

            // Último fallback: somente itens explicitamente identificados como
            // bolhas; evita contar controles e o espaço de adicionar.
            return t.filter(el => /bolha|bal[aã]o|bubble/i.test([
                el.getAttribute('aria-label'), el.getAttribute('title'),
                el.getAttribute('data-testid'), el.className
            ].join(' ')));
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

        // Identifica a obra pelo endereço e pelo título real do capítulo.
        // Não varre/clona o body inteiro: isso evita custo e falsos positivos em "Próximas leituras".
        const RX_TMJ = /\bturma\s+da\s+monica\s+jovem\b/i;
        let tmjCacheKey = '', tmjCacheAt = 0, tmjCacheValue = false;
        function normTitle(value) {
            let v = String(value || '');
            try { v = decodeURIComponent(v); } catch (e) { }
            return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[-_./]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
        }
        function tmjMode() {
            const key = workKey() || location.pathname || '_current';
            const value = cfg.tmjModes && cfg.tmjModes[key];
            return value === 'on' || value === 'off' ? value : 'auto';
        }
        function cycleTMJMode() {
            const key = workKey() || location.pathname || '_current';
            const current = tmjMode();
            const next = current === 'auto' ? 'on' : current === 'on' ? 'off' : 'auto';
            if (!cfg.tmjModes || typeof cfg.tmjModes !== 'object') cfg.tmjModes = {};
            if (next === 'auto') delete cfg.tmjModes[key];
            else cfg.tmjModes[key] = next;
            const keys = Object.keys(cfg.tmjModes);
            if (keys.length > 200) keys.slice(0, keys.length - 200).forEach(k => delete cfg.tmjModes[k]);
            tmjCacheKey = '';
            saveCfg();
            return next;
        }
        function isTMJWork() {
            const path = location.pathname;
            if (!path.startsWith('/ler/')) return false;

            const override = tmjMode();
            if (override === 'on') return true;
            if (override === 'off') return false;

            let savedTitle = '';
            try { savedTitle = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
            const headings = [];
            // Títulos principais do leitor. Evita h3/cartões de "Próximas leituras".
            for (const el of $$('h1,h2,[data-title]')) {
                if (!el || el.closest('#ink-panel,#ink-news,#ink-eye-el,#ink-order,#ink-dbg,#ink-auto-row,nav,footer,aside,[class*="next" i],[class*="related" i],[class*="recommend" i],[aria-label*="próximas" i]')) continue;
                let related = false, parent = el;
                for (let depth = 0; depth < 4 && parent && parent !== document.body; depth++, parent = parent.parentElement) {
                    const parentText = normTitle(txt(parent));
                    if (parentText.length <= 220 && /pr[oó]ximas leituras|leituras recomendadas|recomendados para voc[eê]/i.test(parentText)) { related = true; break; }
                }
                if (related) continue;
                let r; try { r = el.getBoundingClientRect(); } catch (e) { continue; }
                if (r.width < 2 || r.height < 2) continue;
                const t = txt(el);
                if (t && t.length <= 120) headings.push(t);
                if (headings.length >= 8) break;
            }
            const signature = [path, document.title || '', savedTitle, ...headings].join('|');
            const now = Date.now();
            if (signature === tmjCacheKey && now - tmjCacheAt < 900) return tmjCacheValue;
            tmjCacheKey = signature;
            tmjCacheAt = now;

            const candidates = [path, document.title || '', savedTitle, ...headings];
            return (tmjCacheValue = candidates.some(v => RX_TMJ.test(normTitle(v))));
        }

        // Marvel: HQ ocidental (E→D, C→B). Nunca usa ordem de mangá.
        function isMarvelWork() {
            try { return !!(typeof MarvelDB !== 'undefined' && MarvelDB.isMarvel && MarvelDB.isMarvel()); }
            catch (e) { return false; }
        }
        function marvelInfo() {
            try { return (typeof MarvelDB !== 'undefined' && MarvelDB.match) ? MarvelDB.match() : null; }
            catch (e) { return null; }
        }
        function isBrasilWork() {
            // TMJ tem prioridade; Marvel também não mistura com BR genérica.
            if (isTMJWork() || isMarvelWork()) return false;
            try { return !!(typeof BrasilDB !== 'undefined' && BrasilDB.isBrasil && BrasilDB.isBrasil()); }
            catch (e) { return false; }
        }
        function brasilInfo() {
            try { return (typeof BrasilDB !== 'undefined' && BrasilDB.match) ? BrasilDB.match() : null; }
            catch (e) { return null; }
        }
        // Prioridade: TMJ > Marvel > HQ brasileira > preferência do usuário
        function preferredBubbleMode() {
            if (isTMJWork()) return 'tmj';
            if (isMarvelWork()) return 'marvel';
            if (isBrasilWork()) return 'brasil';
            return cfg.manga ? 'manga' : 'hq';
        }

        function tileIdentity(el) {
            for (const attr of ['data-bubble-id', 'data-id', 'data-key', 'id']) {
                const value = (el.getAttribute(attr) || '').trim();
                if (value && !/^(?:bal[aã]o|bolha)?\s*#?\d+$/i.test(value)) return attr + ':' + value.replace(/\s+/g, ' ').slice(0, 100);
            }
            return '';
        }
        function currentPageKey(tiles) {
            let st = {};
            try { st = readState(); } catch (e) { }
            const page = st.p != null ? 'p' + st.p + '-' + (st.pt || '') :
                st.pg != null ? 'p' + st.pg + '-' + (st.pgt || '') : '';
            return page ? location.pathname + '|' + page + '|' + tiles.length : '';
        }        function learnedOrder(tiles) {
            const key = currentPageKey(tiles);
            if (!key || !Array.isArray(cfg.tmjLearned[key])) return null;
            const ids = tiles.map(tileIdentity);
            if (ids.some(x => !x) || new Set(ids).size !== ids.length) return null;
            const byId = new Map(tiles.map((el, i) => [ids[i], el]));
            const saved = cfg.tmjLearned[key];
            if (saved.length !== tiles.length || saved.some(x => !byId.has(x))) return null;
            return saved.map(x => byId.get(x));
        }
        function rememberCurrentOrder() {
            const tiles = curOrder();
            const key = currentPageKey(tiles);
            const ids = tiles.map(tileIdentity);
            if (!key || tiles.length < 2 || ids.some(x => !x) || new Set(ids).size !== ids.length) return false;
            cfg.tmjLearned[key] = ids;
            const keys = Object.keys(cfg.tmjLearned);
            if (keys.length > 250) keys.slice(0, keys.length - 250).forEach(k => delete cfg.tmjLearned[k]);
            saveCfg();
            lastAnalysis = { mode: 'tmj', confidence: 1, stability: 1, count: tiles.length, learned: true, ocr: null, reason: 'ordem manual memorizada para esta página' };
            return true;
        }

        // TMJ: leitura ocidental (esquerda→direita, cima→baixo).
        // Aceita alturas diferentes na mesma faixa, mas mantém balões empilhados
        // na mesma coluna em ordem vertical.
        function orderTMJBoxes(pts, tuning = 1, direction = 1) {
            if (pts.length <= 1) return pts.map(p => p.el);
            const EPS = 1e-6;
            const heights = pts.map(p => Math.max(EPS, p.bx.b - p.bx.t)).sort((a, b) => a - b);
            const medianH = heights[Math.floor(heights.length / 2)] || EPS;
            const centerY = p => (p.bx.t + p.bx.b) / 2;
            const height = p => Math.max(EPS, p.bx.b - p.bx.t);
            const width = p => Math.max(EPS, p.bx.r - p.bx.l);
            const verticalOverlap = (a, b) => Math.max(0, Math.min(a.bx.b, b.bx.b) - Math.max(a.bx.t, b.bx.t));
            const horizontalOverlap = (a, b) => Math.max(0, Math.min(a.bx.r, b.bx.r) - Math.max(a.bx.l, b.bx.l));
            const byTop = pts.slice().sort((a, b) => a.bx.t - b.bx.t || a.bx.l - b.bx.l);
            const rows = [];

            for (const it of byTop) {
                const cy = centerY(it);
                let best = null, bestScore = Infinity;
                for (const row of rows) {
                    let strongestOverlap = 0, stacked = false;
                    for (const other of row.items) {
                        const vRatio = verticalOverlap(other, it) / Math.min(height(other), height(it));
                        const xRatio = horizontalOverlap(other, it) / Math.min(width(other), width(it));
                        const centerGap = Math.abs(centerY(other) - cy);
                        strongestOverlap = Math.max(strongestOverlap, vRatio);
                        // Mesmo eixo horizontal e centros afastados: são balões empilhados.
                        // Empilhados: forte sobreposição horizontal + centros verticalmente separados.
                        // Limiar um pouco mais sensível em páginas com muitos balões altos.
                        const stackGap = Math.max(medianH * 0.42 * tuning, Math.min(height(other), height(it)) * 0.30 * tuning);
                        if (xRatio >= 0.52 && centerGap > stackGap) {
                            stacked = true;
                        }
                    }
                    const centerGap = Math.abs(cy - row.cy);
                    const sameBand = strongestOverlap >= 0.28 || centerGap <= medianH * 0.58 * tuning;
                    if (stacked || !sameBand) continue;
                    const score = centerGap / medianH + (1 - Math.min(1, strongestOverlap)) * 0.15;
                    if (score < bestScore) { best = row; bestScore = score; }
                }
                if (best) {
                    const n = best.items.length;
                    best.items.push(it);
                    best.cy = (best.cy * n + cy) / (n + 1);
                    best.t = Math.min(best.t, it.bx.t);
                    best.b = Math.max(best.b, it.bx.b);
                } else {
                    rows.push({ cy, t: it.bx.t, b: it.bx.b, items: [it] });
                }
            }

            rows.sort((a, b) => a.t - b.t || a.cy - b.cy);
            return rows.flatMap(row => row.items.slice().sort((a, b) =>
                direction * (((a.bx.l + a.bx.r) / 2) - ((b.bx.l + b.bx.r) / 2)) || a.bx.t - b.bx.t
            )).map(p => p.el);
        }

        function orderHQPanel(pts, tuning = 1) {
            if (pts.length <= 1) return pts.slice();
            const eps = 1e-6;
            const h = p => Math.max(eps, p.bx.b - p.bx.t), w = p => Math.max(eps, p.bx.r - p.bx.l);
            const cx = p => (p.bx.l + p.bx.r) / 2, cy = p => (p.bx.t + p.bx.b) / 2;
            const rows = [];
            // Cada faixa é comparada só com o balão mais alto dela (âncora), sem encadear
            // alturas "quase iguais" até juntar balões que estão claramente um abaixo do outro.
            for (const item of pts.slice().sort((a, b) => cy(a) - cy(b) || cx(a) - cx(b))) {
                const row = rows.find(r => {
                    const o = r[0], minH = Math.min(h(item), h(o));
                    const dy = Math.abs(cy(item) - cy(o));
                    // mesmo eixo horizontal e algum desnível: empilhados, vale a ordem vertical
                    const stacked = Math.abs(cx(item) - cx(o)) < 0.5 * Math.min(w(item), w(o)) && dy > 0.2 * minH;
                    return !stacked && dy <= 0.35 * minH * tuning;
                });
                if (row) row.push(item); else rows.push([item]);
            }
            return rows.flatMap(row => row.sort((a, b) => cx(a) - cx(b) || cy(a) - cy(b)));
        }

        // HQ: separa primeiro as faixas horizontais (corredor vazio entre caixas) e depois,
        // dentro de cada faixa, as colunas/quadros pela distância entre os CENTROS dos balões.
        // Usar centros permite caixas que se sobrepõem ou invadem o quadro vizinho.
        function orderHQBoxes(pts, tuning = 1, info = null) {
            if (pts.length <= 1) return pts.map(p => p.el);
            const median = values => {
                const a = values.slice().sort((x, y) => x - y);
                return a[Math.floor(a.length / 2)] || 1e-6;
            };
            const cx = p => (p.bx.l + p.bx.r) / 2;
            // Plano A usa frações da página; plano B usa pixels da tela.
            const fraction = pts.every(p => Math.abs(p.bx.l) <= 2 && Math.abs(p.bx.r) <= 2);
            const xs = pts.map(cx);
            const widths = pts.map(p => p.bx.r - p.bx.l);
            const spanX = Math.max(...xs) - Math.min(...xs);
            // Gap mínimo entre centros: fração da página ou proporção da largura mediana dos balões.
            // Em páginas com muitos balões estreitos, exige um pouco mais de separação horizontal.
            const medW = median(widths);
            const columnGap = (fraction
                ? Math.max(0.16, Math.min(0.24, 0.14 + 0.02 * Math.min(8, pts.length)))
                : Math.max(0.22 * spanX, 0.75 * medW, 12)) * tuning;

            const rowCut = items => {
                const minGap = 0.9 * median(items.map(p => p.bx.b - p.bx.t)) * tuning;
                const sorted = items.slice().sort((a, b) => a.bx.t - b.bx.t);
                let edge = sorted[0].bx.b, best = null;
                for (let i = 1; i < sorted.length; i++) {
                    const gap = sorted[i].bx.t - edge;
                    if (gap > minGap && (!best || gap > best.gap)) best = { gap, before: sorted.slice(0, i), after: sorted.slice(i) };
                    edge = Math.max(edge, sorted[i].bx.b);
                }
                return best;
            };
            const columnCut = items => {
                const sorted = items.slice().sort((a, b) => cx(a) - cx(b));
                let best = null;
                // ao menos 2 balões de cada lado, para uma resposta isolada não virar quadro
                for (let i = 2; i <= sorted.length - 2; i++) {
                    const gap = cx(sorted[i]) - cx(sorted[i - 1]);
                    if (gap < columnGap || (best && gap <= best.gap)) continue;
                    const before = sorted.slice(0, i), after = sorted.slice(i);
                    // colunas só existem se os dois lados estiverem lado a lado
                    const top = Math.max(Math.min(...before.map(p => p.bx.t)), Math.min(...after.map(p => p.bx.t)));
                    const bottom = Math.min(Math.max(...before.map(p => p.bx.b)), Math.max(...after.map(p => p.bx.b)));
                    if (bottom > top) best = { gap, before, after };
                }
                return best;
            };
            const split = (items, depth = 0) => {
                if (items.length < 2 || depth >= 8) return items;
                const column = columnCut(items);
                if (column && info) info.columns = true;
                const cut = rowCut(items) || column;
                if (!cut) return orderHQPanel(items, tuning);
                return [...split(cut.before, depth + 1), ...split(cut.after, depth + 1)];
            };
            return split(pts).map(p => p.el);
        }

        // OCR auxiliar: mede cobertura de texto por balão; nunca decide a ordem sozinho.
        // Se Tesseract/captura não estiverem disponíveis, a ordenação geométrica continua.
        async function ocrHints(pts) {
            if (!cfg.tmjOcrAssist || typeof Tesseract === 'undefined') return { available: false, reason: 'OCR desativado ou indisponível' };
            const modal = findModal(), panel = $('ink-panel');
            const oldModal = modal ? modal.style.visibility : '';
            const oldPanel = panel ? panel.style.visibility : '';
            try {
                if (modal) modal.style.visibility = 'hidden';
                if (panel) panel.style.visibility = 'hidden';
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const pageRect = stageRect();
                const shot = await captureRetry();
                const img = new Image(); img.src = shot; await img.decode();
                const worker = await ocrWorker();
                const result = await worker.recognize(img, {}, { blocks: true, text: true });
                const lines = (result.data.lines || []).map(line => cleanLine(line, true)).filter(Boolean);
                const kx = img.naturalWidth / Math.max(1, innerWidth), ky = img.naturalHeight / Math.max(1, innerHeight);
                const boxes = pts.map(p => {
                    const b = p.bx;
                    const pixel = Math.max(Math.abs(b.l), Math.abs(b.t), Math.abs(b.r), Math.abs(b.b)) > 2;
                    return pixel ? {
                        l: (b.l - pageRect.left) / Math.max(1, pageRect.width),
                        t: (b.t - pageRect.top) / Math.max(1, pageRect.height),
                        r: (b.r - pageRect.left) / Math.max(1, pageRect.width),
                        b: (b.b - pageRect.top) / Math.max(1, pageRect.height)
                    } : b;
                });
                const hits = new Set();
                for (const line of lines) {
                    const cx = (((line.bbox.x0 + line.bbox.x1) / 2) / kx - pageRect.left) / Math.max(1, pageRect.width);
                    const cy = (((line.bbox.y0 + line.bbox.y1) / 2) / ky - pageRect.top) / Math.max(1, pageRect.height);
                    const at = boxes.findIndex(b => cx >= b.l - 0.06 && cx <= b.r + 0.06 && cy >= b.t - 0.06 && cy <= b.b + 0.06);
                    if (at >= 0) hits.add(at);
                }
                return { available: true, recognized: hits.size, total: pts.length, coverage: pts.length ? hits.size / pts.length : 0, lines: lines.length };
            } catch (e) {
                logErr('tmj-ocr-hints', e);
                return { available: false, reason: String(e && e.message || e).slice(0, 120) };
            } finally {
                if (modal) modal.style.visibility = oldModal;
                if (panel) panel.style.visibility = oldPanel;
            }
        }

        // TMJ e mangá usam agrupamento por faixas com teste de estabilidade.
        // Mangá tradicional inverte o eixo horizontal (direita→esquerda).
        function orderMangaBoxes(pts, tuning = 1) {
            return orderTMJBoxes(pts, tuning, -1);
        }

        // Marvel / HQ americana: leitura ocidental estrita.
        // 1) Faixas de cima para baixo (corredor horizontal vazio ou centros alinhados).
        // 2) Dentro da faixa: esquerda → direita.
        // 3) Balões empilhados no mesmo eixo vertical (mesma coluna): cima → baixo.
        // 4) Grids densos (muitos balões pequenos) usam corte por coluna mais cedo.
        function orderMarvelBoxes(pts, tuning = 1, info = null) {
            if (pts.length <= 1) return pts.map(p => p.el);
            const eps = 1e-6;
            const median = values => {
                const a = values.slice().sort((x, y) => x - y);
                return a[Math.floor(a.length / 2)] || eps;
            };
            const h = p => Math.max(eps, p.bx.b - p.bx.t);
            const w = p => Math.max(eps, p.bx.r - p.bx.l);
            const cx = p => (p.bx.l + p.bx.r) / 2;
            const cy = p => (p.bx.t + p.bx.b) / 2;
            const vOverlap = (a, b) => Math.max(0, Math.min(a.bx.b, b.bx.b) - Math.max(a.bx.t, b.bx.t));
            const xOverlap = (a, b) => Math.max(0, Math.min(a.bx.r, b.bx.r) - Math.max(a.bx.l, b.bx.l));
            const fraction = pts.every(p => Math.abs(p.bx.l) <= 2 && Math.abs(p.bx.r) <= 2);
            const medH = median(pts.map(h));
            const medW = median(pts.map(w));
            const dense = pts.length >= 8;

            // Empilhados na mesma coluna: forte alinhamento horizontal + centros separados na vertical.
            const isStacked = (a, b) => {
                const xRatio = xOverlap(a, b) / Math.min(w(a), w(b));
                const centerGap = Math.abs(cy(a) - cy(b));
                const sameColumn = Math.abs(cx(a) - cx(b)) <= Math.max(medW * 0.45 * tuning, Math.min(w(a), w(b)) * 0.55);
                return (xRatio >= 0.45 || sameColumn) && centerGap > Math.max(medH * 0.28 * tuning, Math.min(h(a), h(b)) * 0.22);
            };

            // Agrupa em faixas de leitura (rows), respeitando empilhados.
            const byTop = pts.slice().sort((a, b) => a.bx.t - b.bx.t || a.bx.l - b.bx.l);
            const rows = [];
            for (const it of byTop) {
                let best = null, bestScore = Infinity;
                for (const row of rows) {
                    let stacked = false, strongest = 0;
                    for (const other of row.items) {
                        if (isStacked(other, it)) { stacked = true; break; }
                        strongest = Math.max(strongest, vOverlap(other, it) / Math.min(h(other), h(it)));
                    }
                    if (stacked) continue;
                    const centerGap = Math.abs(cy(it) - row.cy);
                    const sameBand = strongest >= 0.22 || centerGap <= medH * (dense ? 0.48 : 0.55) * tuning;
                    if (!sameBand) continue;
                    const score = centerGap / medH + (1 - Math.min(1, strongest)) * 0.12;
                    if (score < bestScore) { best = row; bestScore = score; }
                }
                if (best) {
                    const n = best.items.length;
                    best.items.push(it);
                    best.cy = (best.cy * n + cy(it)) / (n + 1);
                    best.t = Math.min(best.t, it.bx.t);
                    best.b = Math.max(best.b, it.bx.b);
                } else {
                    rows.push({ cy: cy(it), t: it.bx.t, b: it.bx.b, items: [it] });
                }
            }
            rows.sort((a, b) => a.t - b.t || a.cy - b.cy);

            // Dentro de cada faixa: E→D; empilhados na mesma coluna sobem na ordem vertical.
            const sortRow = items => {
                // Primeiro identifica colunas empilhadas.
                const cols = [];
                const ordered = items.slice().sort((a, b) => cx(a) - cx(b) || a.bx.t - b.bx.t);
                for (const it of ordered) {
                    let col = cols.find(c => c.some(o => isStacked(o, it) || Math.abs(cx(o) - cx(it)) <= Math.max(medW * 0.4, Math.min(w(o), w(it)) * 0.5)));
                    if (col) col.push(it); else cols.push([it]);
                }
                if (cols.some(c => c.length > 1) && info) info.columns = true;
                cols.sort((a, b) => cx(a[0]) - cx(b[0]));
                return cols.flatMap(col => col.slice().sort((a, b) => a.bx.t - b.bx.t || cx(a) - cx(b)));
            };

            // Em páginas densas, se uma faixa misturar dois blocos lado a lado bem separados, divide.
            const refined = [];
            for (const row of rows) {
                if (row.items.length < 4 || !dense) {
                    refined.push(row.items);
                    continue;
                }
                const sorted = row.items.slice().sort((a, b) => cx(a) - cx(b));
                let bestCut = null;
                const minGap = (fraction ? 0.18 : Math.max(medW * 0.85, 0.2 * (Math.max(...sorted.map(cx)) - Math.min(...sorted.map(cx))))) * tuning;
                for (let i = 2; i <= sorted.length - 2; i++) {
                    const gap = cx(sorted[i]) - cx(sorted[i - 1]);
                    if (gap < minGap || (bestCut && gap <= bestCut.gap)) continue;
                    const left = sorted.slice(0, i), right = sorted.slice(i);
                    const top = Math.max(Math.min(...left.map(p => p.bx.t)), Math.min(...right.map(p => p.bx.t)));
                    const bottom = Math.min(Math.max(...left.map(p => p.bx.b)), Math.max(...right.map(p => p.bx.b)));
                    if (bottom > top) bestCut = { gap, left, right };
                }
                if (bestCut) {
                    if (info) info.columns = true;
                    refined.push(bestCut.left, bestCut.right);
                } else refined.push(row.items);
            }

            return refined.flatMap(sortRow).map(p => p.el);
        }

        // HQ brasileira (Turma da Mônica clássica, gibis): ocidental E→D / C→B.
        // Mais tolerante a balões irregulares e sobrepostos típicos de Mauricio/MSP.
        function orderBrasilBoxes(pts, tuning = 1, info = null) {
            if (pts.length <= 1) return pts.map(p => p.el);
            const eps = 1e-6;
            const median = values => {
                const a = values.slice().sort((x, y) => x - y);
                return a[Math.floor(a.length / 2)] || eps;
            };
            const h = p => Math.max(eps, p.bx.b - p.bx.t);
            const w = p => Math.max(eps, p.bx.r - p.bx.l);
            const cx = p => (p.bx.l + p.bx.r) / 2;
            const cy = p => (p.bx.t + p.bx.b) / 2;
            const vOverlap = (a, b) => Math.max(0, Math.min(a.bx.b, b.bx.b) - Math.max(a.bx.t, b.bx.t));
            const xOverlap = (a, b) => Math.max(0, Math.min(a.bx.r, b.bx.r) - Math.max(a.bx.l, b.bx.l));
            const medH = median(pts.map(h));
            const medW = median(pts.map(w));

            const isStacked = (a, b) => {
                const xRatio = xOverlap(a, b) / Math.min(w(a), w(b));
                const centerGap = Math.abs(cy(a) - cy(b));
                const sameColumn = Math.abs(cx(a) - cx(b)) <= Math.max(medW * 0.5 * tuning, Math.min(w(a), w(b)) * 0.6);
                return (xRatio >= 0.40 || sameColumn) && centerGap > Math.max(medH * 0.26 * tuning, Math.min(h(a), h(b)) * 0.20);
            };

            const byTop = pts.slice().sort((a, b) => a.bx.t - b.bx.t || a.bx.l - b.bx.l);
            const rows = [];
            for (const it of byTop) {
                let best = null, bestScore = Infinity;
                for (const row of rows) {
                    let stacked = false, strongest = 0;
                    for (const other of row.items) {
                        if (isStacked(other, it)) { stacked = true; break; }
                        strongest = Math.max(strongest, vOverlap(other, it) / Math.min(h(other), h(it)));
                    }
                    if (stacked) continue;
                    const centerGap = Math.abs(cy(it) - row.cy);
                    // Faixas um pouco mais generosas que Marvel (layouts MSP variam mais).
                    const sameBand = strongest >= 0.18 || centerGap <= medH * 0.62 * tuning;
                    if (!sameBand) continue;
                    const score = centerGap / medH + (1 - Math.min(1, strongest)) * 0.1;
                    if (score < bestScore) { best = row; bestScore = score; }
                }
                if (best) {
                    const n = best.items.length;
                    best.items.push(it);
                    best.cy = (best.cy * n + cy(it)) / (n + 1);
                    best.t = Math.min(best.t, it.bx.t);
                    best.b = Math.max(best.b, it.bx.b);
                } else {
                    rows.push({ cy: cy(it), t: it.bx.t, b: it.bx.b, items: [it] });
                }
            }
            rows.sort((a, b) => a.t - b.t || a.cy - b.cy);

            const sortRow = items => {
                const cols = [];
                const ordered = items.slice().sort((a, b) => cx(a) - cx(b) || a.bx.t - b.bx.t);
                for (const it of ordered) {
                    let col = cols.find(c => c.some(o => isStacked(o, it) || Math.abs(cx(o) - cx(it)) <= Math.max(medW * 0.45, Math.min(w(o), w(it)) * 0.55)));
                    if (col) col.push(it); else cols.push([it]);
                }
                if (cols.some(c => c.length > 1) && info) info.columns = true;
                cols.sort((a, b) => cx(a[0]) - cx(b[0]));
                return cols.flatMap(col => col.slice().sort((a, b) => a.bx.t - b.bx.t || cx(a) - cx(b)));
            };

            return rows.flatMap(r => sortRow(r.items)).map(p => p.el);
        }

        function orderBoxes(pts, mode) {
            if (mode === 'tmj') return orderTMJBoxes(pts, 1, 1);
            if (mode === 'manga') return orderMangaBoxes(pts, 1);
            if (mode === 'marvel' || (mode === 'hq' && isMarvelWork())) return orderMarvelBoxes(pts, 1);
            if (mode === 'brasil' || (mode === 'hq' && isBrasilWork())) return orderBrasilBoxes(pts, 1);
            return orderHQBoxes(pts, 1);
        }

        const curOrder = () => getTiles().slice().sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

        const pev = (type, x, y) => new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, view: window,
            clientX: x, clientY: y, screenX: x, screenY: y,
            pointerId: 1, pointerType: 'mouse', isPrimary: true,
            button: type === 'pointermove' ? -1 : 0,
            buttons: type === 'pointerup' ? 0 : 1
        });

        async function dragBy(el, dx, retry = false) {
            const r = el.getBoundingClientRect();
            // Preferir a miniatura (thumb) quando existir — o site escuta o ponteiro nela.
            const thumb = el.querySelector('.bz-order__thumb,img,canvas') || el;
            let x0 = r.left + r.width / 2, y = r.top + r.height / 2;
            try {
                const tr = thumb.getBoundingClientRect();
                if (tr.width > 4 && tr.height > 4) {
                    x0 = tr.left + tr.width / 2;
                    y = tr.top + tr.height / 2;
                }
            } catch (e) { }
            const hit = document.elementFromPoint(x0, y);
            const t = hit && el.contains(hit) ? hit : (el.contains(thumb) ? thumb : el);
            // Distância maior → mais passos; retry → ainda mais lento e com sobressinal leve.
            const dist = Math.abs(dx);
            const steps = retry ? Math.min(28, Math.max(16, Math.round(dist / 8))) : Math.min(18, Math.max(10, Math.round(dist / 12)));
            const settle = retry ? 260 : (cfg.tmjFast ? 90 : 140);
            const hold = retry ? 200 : (cfg.tmjFast ? 45 : 65);
            const stepMs = retry ? 16 : (cfg.tmjFast ? 8 : 11);
            // Micro-jitter vertical evita o site ignorar arrastes “perfeitos” no eixo.
            t.dispatchEvent(pev('pointerdown', x0, y));
            await sleep(hold);
            for (let i = 1; i <= steps; i++) {
                const p = i / steps;
                // Ease-out suave no final do movimento.
                const ease = 1 - Math.pow(1 - p, 1.35);
                const yy = y + (retry ? 0 : (Math.random() - 0.5) * 1.2);
                t.dispatchEvent(pev('pointermove', x0 + dx * ease, yy));
                await sleep(stepMs);
            }
            await sleep(retry ? 90 : 40);
            t.dispatchEvent(pev('pointerup', x0 + dx, y));
            // Aguarda o site processar a troca antes de conferir a posição.
            await sleep(settle);
        }

        // troca a bolha com a vizinha da esquerda; tenta de novo com sobressinal se falhar.
        async function stepLeft(el) {
            const initialIndex = curOrder().indexOf(el);
            for (let tryN = 0; tryN < 4; tryN++) {
                if (stopAsked) return false;
                const from = curOrder().indexOf(el);
                if (from <= 0) return true;
                try { el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }); } catch (e) { }
                await sleep(tryN ? (cfg.tmjFast ? 50 : 80) : (cfg.tmjFast ? 25 : 40));
                const current = curOrder();
                const prev = current[from - 1];
                if (!prev) return false;
                const target = prev.getBoundingClientRect(), me = el.getBoundingClientRect();
                // Sobressinal progressivo: ajuda quando o site exige arraste além do centro.
                const overshoot = tryN === 0 ? 4 : tryN === 1 ? 14 : tryN === 2 ? 28 : 42;
                const dx = (target.left + target.width / 2) - (me.left + me.width / 2) - overshoot;
                await dragBy(el, dx, tryN > 0);
                const now = curOrder().indexOf(el);
                if (now === from - 1) return true;
                // Às vezes o arraste pula 2 posições; aceita se avançou na direção certa e corrige depois.
                if (now >= 0 && now < from) {
                    console.info('[Ink] arraste avançou para', now + 1, '(alvo era', from, ')');
                    return true;
                }
                if (now !== from) {
                    console.warn('[Ink] arraste foi pra posição', now + 1, 'em vez de', from);
                    // Se recuou ou foi para o lado errado, tenta de novo.
                }
            }
            console.warn('[Ink] a bolha na posição', initialIndex + 1, 'não se mexeu');
            return false;
        }

        let stopAsked = false, working = false, undoOrder = null;
        let previewReflow = null;
        const clearPreview = () => {
            if (previewReflow) {
                removeEventListener('resize', previewReflow);
                removeEventListener('scroll', previewReflow, true);
                previewReflow = null;
            }
            $$('.ink-prev, .ink-hq-diagnostic').forEach(e => e.remove());
        };

        async function reorder(sorted, onStep) {
            // pointer capture com ponteiro sintético dá erro; engole só durante o arraste
            const oSet = Element.prototype.setPointerCapture, oRel = Element.prototype.releasePointerCapture;
            Element.prototype.setPointerCapture = function (id) { try { return oSet.call(this, id); } catch (e) { } };
            Element.prototype.releasePointerCapture = function (id) { try { return oRel.call(this, id); } catch (e) { } };
            try {
                // Conta quantas já estão certas no prefixo para feedback mais útil.
                let done = 0;
                for (let i = 0; i < sorted.length; i++) {
                    const el = sorted[i];
                    if (stopAsked) return false;
                    let pos = curOrder().indexOf(el);
                    if (pos === i) { done++; continue; }
                    if (onStep) onStep(i + 1, sorted.length);
                    // Limite de tentativas por posição evita loop infinito se o DOM oscilar.
                    let guards = 0;
                    while ((pos = curOrder().indexOf(el)) > i) {
                        if (stopAsked || !await stepLeft(el) || ++guards > sorted.length + 4) return false;
                    }
                    // Se stepLeft pulou além do alvo, empurra de volta com swaps à esquerda do vizinho.
                    guards = 0;
                    while ((pos = curOrder().indexOf(el)) < i && pos >= 0) {
                        if (stopAsked) return false;
                        // Move o que está em `i` para a esquerda até abrir espaço — na prática
                        // reprocessa o prefixo na próxima iteração; aqui só tenta uma correção local.
                        const blocker = curOrder()[pos + 1];
                        if (!blocker || blocker === el) break;
                        if (!await stepLeft(blocker) || ++guards > 6) break;
                    }
                    done++;
                }
                const final = curOrder();
                if (final.length !== sorted.length) return false;
                return final.every((e, i) => e === sorted[i]);
            } finally {
                Element.prototype.setPointerCapture = oSet;
                Element.prototype.releasePointerCapture = oRel;
            }
        }

        // Memória específica da Cltizinha para decisões do Auto HQ.
        // Só resultados efetivamente confirmados contam como aprendizado positivo.
        const HQOrderLearning = (() => {
            const KEY = 'ink_clt_hq_order_learning_v1', MAX = 100;
            const load = () => {
                try {
                    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
                    return v && v.v === 1 && Array.isArray(v.examples) ? v : { v: 1, examples: [] };
                } catch (e) { return { v: 1, examples: [] }; }
            };
            let data = load();
            const summary = () => {
                const e = data.examples;
                return { total: e.length, confirmed: e.filter(x => x.verified).length,
                    alreadyCorrect: e.filter(x => x.outcome === 'already_correct').length,
                    reordered: e.filter(x => x.outcome === 'reordered_success').length,
                    ambiguous: e.filter(x => x.outcome === 'ambiguous').length,
                    failed: e.filter(x => x.outcome === 'reorder_failed').length };
            };
            const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { } };
            const record = (outcome, details = {}) => {
                if (!['already_correct', 'reordered_success', 'reorder_failed', 'ambiguous'].includes(outcome)) return;
                data.examples.push({ at: Date.now(), outcome, count: Math.max(0, Math.min(300, Number(details.count) || 0)),
                    verified: outcome === 'already_correct' || outcome === 'reordered_success' });
                if (data.examples.length > MAX) data.examples.splice(0, data.examples.length - MAX);
                save();
                window.__inkCltHQOrderLearning = summary();
            };
            window.__inkCltHQOrderLearning = summary();
            return { record, summary };
        })();

        let pendingConfirm = null; // ordem ambígua aguardando o toque em "Aplicar esta ordem"

        function hqDiagnostic(pts, sorted) {
            // "atual" é o número visível na fileira (que pode diferir da ordem do DOM).
            const cur = curOrder();
            return pts.map(p => ({
                atual: cur.indexOf(p.el) + 1,
                esquerda: +p.bx.l.toFixed(4),
                topo: +p.bx.t.toFixed(4),
                direita: +p.bx.r.toFixed(4),
                base: +p.bx.b.toFixed(4),
                destino: sorted.indexOf(p.el) + 1
            })).sort((x, y) => x.atual - y.atual);
        }

        async function run(mode, say, preview, opts = {}) {
            pendingConfirm = null;
            // Marvel / HQ BR nunca usam ordem de mangá.
            if ((mode === 'manga' || mode === 'hq') && isMarvelWork()) {
                if (mode === 'manga' && !preview) say('🦸 HQ Marvel detectada — usando ordem ocidental (esquerda→direita)');
                mode = 'marvel';
            } else if ((mode === 'manga' || mode === 'hq') && isBrasilWork()) {
                if (mode === 'manga' && !preview) say('🇧🇷 HQ brasileira detectada — usando ordem ocidental (esquerda→direita)');
                mode = 'brasil';
            }
            if (mode === 'marvel' && !opts._marvelNoted && !preview) {
                const info = marvelInfo();
                say(info ? ('🦸 Arrumando ' + info.label + ' com lógica Marvel (E→D, C→B)') : '🦸 Arrumando com lógica Marvel (E→D, C→B)');
                opts = { ...opts, _marvelNoted: true };
            }
            if (mode === 'brasil' && !opts._brasilNoted && !preview) {
                const info = brasilInfo();
                say(info ? ('🇧🇷 Arrumando ' + info.label + ' com lógica de HQ brasileira (E→D, C→B)') : '🇧🇷 Arrumando com lógica de HQ brasileira (E→D, C→B)');
                opts = { ...opts, _brasilNoted: true };
            }
            lastAnalysis = { mode, confidence: 0, stability: 0, count: 0, learned: false, ocr: null, reason: 'análise ainda não concluída', marvel: mode === 'marvel', brasil: mode === 'brasil' };
            if (mode === 'tmj' && !isTMJWork()) {
                say('⚠ O modo Turma da Mônica Jovem só funciona dentro dessa obra');
                return false;
            }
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
            if (mode === 'tmj') {
                const manual = learnedOrder(tiles);
                if (manual) {
                    sorted.splice(0, sorted.length, ...manual);
                    lastAnalysis = { mode, confidence: 1, stability: 1, count: tiles.length, learned: true, ocr: null, reason: 'correção manual desta página' };
                } else {
                    const valid = pts.every(p => p.bx && [p.bx.l, p.bx.t, p.bx.r, p.bx.b].every(Number.isFinite) && p.bx.r > p.bx.l && p.bx.b > p.bx.t);
                    const tight = orderTMJBoxes(pts, 0.90), loose = orderTMJBoxes(pts, 1.10);
                    const match = other => other.reduce((n, el, i) => n + (sorted[i] === el ? 1 : 0), 0) / Math.max(1, sorted.length);
                    const stability = (match(tight) + match(loose)) / 2;
                    lastAnalysis = { mode, confidence: valid ? stability : 0, stability, count: tiles.length, learned: false, ocr: null,
                        reason: !valid ? 'caixas geométricas inválidas' : stability < 0.82 ? 'ordem geométrica ambígua' : 'ordem geométrica estável' };
                    if ((!valid || stability < 0.82) && !preview && cfg.tmjReviewAmbiguous !== false) {
                        say('⚠ A posição dos balões gerou mais de uma ordem possível. Não salvei; confira manualmente ou ajuste e use “Aprender ordem”.');
                        return false;
                    }
                }
                if (!preview && cfg.tmjOcrAssist && !lastAnalysis.learned) lastAnalysis.ocr = await ocrHints(pts);
            } else if (mode === 'manga') {
                const valid = pts.every(p => p.bx && [p.bx.l, p.bx.t, p.bx.r, p.bx.b].every(Number.isFinite) && p.bx.r > p.bx.l && p.bx.b > p.bx.t);
                const tight = orderMangaBoxes(pts, 0.90), loose = orderMangaBoxes(pts, 1.10);
                const match = other => other.reduce((n, el, i) => n + (sorted[i] === el ? 1 : 0), 0) / Math.max(1, sorted.length);
                const stability = (match(tight) + match(loose)) / 2;
                lastAnalysis = { mode, confidence: valid ? stability : 0, stability, count: tiles.length, learned: false, ocr: null,
                    reason: !valid ? 'caixas geométricas inválidas' : stability < 0.82 ? 'ordem geométrica ambígua' : 'ordem geométrica estável' };
                if ((!valid || stability < 0.82) && !preview && cfg.mangaReviewAmbiguous !== false) {
                    say('⚠ A página de mangá permite mais de uma ordem geométrica. Não movi os balões; confira a prévia ou ajuste manualmente antes de salvar.');
                    return false;
                }
            } else if (mode === 'marvel') {
                const valid = pts.every(p => p.bx && [p.bx.l, p.bx.t, p.bx.r, p.bx.b].every(Number.isFinite) && p.bx.r > p.bx.l && p.bx.b > p.bx.t);
                const current = curOrder();
                const alreadyCorrect = valid && current.length === sorted.length && current.every((el, i) => el === sorted[i]);
                const tight = orderMarvelBoxes(pts, 0.88), loose = orderMarvelBoxes(pts, 1.12);
                const match = other => other.reduce((n, el, i) => n + (sorted[i] === el ? 1 : 0), 0) / Math.max(1, sorted.length);
                const stability = (match(tight) + match(loose)) / 2;
                lastAnalysis = { mode: 'marvel', confidence: valid ? stability : 0, stability, count: tiles.length, learned: false, ocr: null, marvel: true,
                    reason: !valid ? 'caixas geométricas inválidas' : stability < 0.80 ? 'ordem Marvel ambígua' : 'ordem Marvel estável' };
                const confirmed = opts.confirmed && opts.confirmed.length === sorted.length &&
                    opts.confirmed.every((el, i) => el === sorted[i]);
                if ((!valid || stability < 0.80) && !preview && !confirmed && cfg.hqReviewAmbiguous !== false) {
                    HQOrderLearning.record('ambiguous', { count: tiles.length });
                    if (valid && opts.manual) {
                        pendingConfirm = sorted.slice();
                        showPreview(sorted, say, hqDiagnostic(pts, sorted));
                        say('⚠ Ordem Marvel ambígua — nada foi movido. Confira a prévia; se estiver certa, toque em “Aplicar esta ordem”.');
                    } else say('⚠ Ordem dos balões Marvel ambígua. Não salvei automaticamente; use Prévia e ajuste se precisar.');
                    return false;
                }
                if (alreadyCorrect && !preview) {
                    HQOrderLearning.record('already_correct', { count: tiles.length });
                    const confPct = Math.round((lastAnalysis.stability || 0) * 100);
                    const m = marvelInfo();
                    say('✓ Já estava na ordem Marvel' + (m ? ' (' + m.label + ')' : '') + (confPct ? ' · confiança ' + confPct + '%' : '') + '. Confira antes de salvar.');
                    return true;
                }
            } else if (mode === 'brasil') {
                const valid = pts.every(p => p.bx && [p.bx.l, p.bx.t, p.bx.r, p.bx.b].every(Number.isFinite) && p.bx.r > p.bx.l && p.bx.b > p.bx.t);
                const current = curOrder();
                const alreadyCorrect = valid && current.length === sorted.length && current.every((el, i) => el === sorted[i]);
                const tight = orderBrasilBoxes(pts, 0.88), loose = orderBrasilBoxes(pts, 1.14);
                const match = other => other.reduce((n, el, i) => n + (sorted[i] === el ? 1 : 0), 0) / Math.max(1, sorted.length);
                const stability = (match(tight) + match(loose)) / 2;
                lastAnalysis = { mode: 'brasil', confidence: valid ? stability : 0, stability, count: tiles.length, learned: false, ocr: null, brasil: true,
                    reason: !valid ? 'caixas geométricas inválidas' : stability < 0.80 ? 'ordem BR ambígua' : 'ordem HQ brasileira estável' };
                const confirmed = opts.confirmed && opts.confirmed.length === sorted.length &&
                    opts.confirmed.every((el, i) => el === sorted[i]);
                if ((!valid || stability < 0.80) && !preview && !confirmed && cfg.hqReviewAmbiguous !== false) {
                    HQOrderLearning.record('ambiguous', { count: tiles.length });
                    if (valid && opts.manual) {
                        pendingConfirm = sorted.slice();
                        showPreview(sorted, say, hqDiagnostic(pts, sorted));
                        say('⚠ Ordem de HQ brasileira ambígua — nada foi movido. Confira a prévia; se estiver certa, toque em “Aplicar esta ordem”.');
                    } else say('⚠ Ordem dos balões (HQ BR) ambígua. Não salvei automaticamente; use Prévia e ajuste se precisar.');
                    return false;
                }
                if (alreadyCorrect && !preview) {
                    HQOrderLearning.record('already_correct', { count: tiles.length });
                    const confPct = Math.round((lastAnalysis.stability || 0) * 100);
                    const b = brasilInfo();
                    say('✓ Já estava na ordem de HQ brasileira' + (b ? ' (' + b.label + ')' : '') + (confPct ? ' · confiança ' + confPct + '%' : '') + '. Confira antes de salvar.');
                    return true;
                }
            } else {
                const valid = pts.every(p => p.bx && [p.bx.l, p.bx.t, p.bx.r, p.bx.b].every(Number.isFinite) && p.bx.r > p.bx.l && p.bx.b > p.bx.t);
                // Coincidir com a ordem atual não prova que a leitura está certa: primeiro vem a proteção.
                const current = curOrder();
                const alreadyCorrect = valid && current.length === sorted.length && current.every((el, i) => el === sorted[i]);
                const tight = orderHQBoxes(pts, 0.85), loose = orderHQBoxes(pts, 1.15);
                const match = other => other.reduce((n, el, i) => n + (sorted[i] === el ? 1 : 0), 0) / Math.max(1, sorted.length);
                const stability = (match(tight) + match(loose)) / 2;
                lastAnalysis = { mode, confidence: valid ? stability : 0, stability, count: tiles.length, learned: false, ocr: null,
                    reason: !valid ? 'caixas geométricas inválidas' : stability < 0.82 ? 'ordem dos balões ambígua' : 'ordem geométrica estável' };
                // o toque em "Aplicar" só vale para exatamente a mesma ordem que foi mostrada
                const confirmed = opts.confirmed && opts.confirmed.length === sorted.length &&
                    opts.confirmed.every((el, i) => el === sorted[i]);
                if ((!valid || stability < 0.82) && !preview && !confirmed && cfg.hqReviewAmbiguous !== false) {
                    HQOrderLearning.record('ambiguous', { count: tiles.length });
                    if (valid && opts.manual) {
                        pendingConfirm = sorted.slice();
                        showPreview(sorted, say, hqDiagnostic(pts, sorted));
                        say('⚠ A ordem ficou ambígua e nada foi movido. Confira a prévia; se estiver certa, toque em “Aplicar esta ordem”.');
                    } else say('⚠ A ordem dos balões desta HQ ficou ambígua. Não salvei automaticamente; confira a prévia e ajuste manualmente antes de salvar.');
                    return false;
                }
                // Preparo/reparo automático salva sozinho: se a ordem depende de deduzir quadros, deixa para revisão.
                const info = {};
                orderHQBoxes(pts, 1, info);
                const rowsOnly = orderHQPanel(pts).map(p => p.el);
                if (!preview && !opts.manual && cfg.hqReviewAmbiguous !== false &&
                    info.columns && rowsOnly.some((el, i) => el !== sorted[i])) {
                    lastAnalysis.reason = 'ordem depende de deduzir quadros';
                    say('⚠ A ordem desta HQ depende de deduzir os quadros. Deixei para revisão: abra a página, toque em Prévia e depois em Auto HQ.');
                    return false;
                }
                if (alreadyCorrect && !preview) {
                    HQOrderLearning.record('already_correct', { count: tiles.length });
                    const confPct = Math.round((lastAnalysis.stability || 0) * 100);
                    say(`✓ Já estava na ordem calculada (HQ)${confPct ? ' · confiança ' + confPct + '%' : ''}. Confira antes de salvar.`);
                    return true;
                }
            }
            const modeLabel = mode === 'manga' ? 'mangá' : mode === 'tmj' ? 'Turma da Mônica Jovem' : mode === 'marvel' ? 'Marvel' : mode === 'brasil' ? 'HQ brasileira' : 'HQ';
            let diagnostic = null;
            if (preview) {
                // Diagnóstico temporário: coordenadas reais usadas pelo Auto HQ e ordem calculada.
                if (mode === 'hq') {
                    const cur = curOrder();
                    diagnostic = hqDiagnostic(pts, sorted);
                    console.group('[Ink Auto HQ] diagnóstico da prévia');
                    console.table(diagnostic);
                    console.info('Sequência calculada:', sorted.map(el => cur.indexOf(el) + 1).join(' → '));
                    console.groupEnd();
                }
                showPreview(sorted, say, mode === 'hq' ? diagnostic : null);
                return;
            }
            const lbl = e => (e.getAttribute('aria-label') || '?').replace(/\D+/g, '');
            console.info('[Ink] ordem atual:', curOrder().map(lbl).join(','), '→ alvo:', sorted.map(lbl).join(','));
            if (curOrder().every((e, i) => e === sorted[i])) { say(`✓ Já estava na ordem certa (${modeLabel})`); return true; }
            say('⏳ Arrumando…');
            undoOrder = curOrder();
            const ok = await reorder(sorted, (n, t) => say(`⏳ Posição ${n} de ${t}…`));
            if (mode === 'hq' && !stopAsked) HQOrderLearning.record(ok ? 'reordered_success' : 'reorder_failed', { count: tiles.length });
            if (stopAsked) say('⏹ Parado. Toque em Desfazer para voltar à ordem anterior.');
            else if (ok) {
                const extra = mode === 'tmj' && lastAnalysis.ocr && lastAnalysis.ocr.available ? ` · OCR reconheceu texto em ${lastAnalysis.ocr.recognized}/${lastAnalysis.ocr.total} balões` : '';
                const conf = lastAnalysis && Number.isFinite(lastAnalysis.stability)
                    ? ` · confiança ${Math.round(lastAnalysis.stability * 100)}%` : '';
                say(`✓ ${tiles.length} balões arrumados (${modeLabel})${conf}${extra}. Confira e toque em Salvar.`);
            }
            else say('⚠ Não consegui arrastar tudo. Confira os números antes de Salvar.');
            return ok && !stopAsked;
        }

        // posiciona os números azuis perto de cada bolha, sem um cobrir o outro
        function placePreview(labels) {
            const placed = [];
            const hits = r => placed.some(p => r.x < p.x + p.w + 2 && r.x + r.w + 2 > p.x && r.y < p.y + p.h + 2 && r.y + r.h + 2 > p.y);
            for (const { d, b } of labels) {
                const w = d.offsetWidth, h = d.offsetHeight, cx = (b.l + b.r - w) / 2;
                const fit = (x, y) => ({ x: Math.max(2, Math.min(x, innerWidth - w - 2)), y: Math.max(2, Math.min(y, innerHeight - h - 2)), w, h });
                let spot = fit(cx, b.t - h - 2);
                search: for (let k = 0; k < 8 && hits(spot); k++) {
                    const tries = [[cx, b.t - h - 2 - k * (h + 2)], [cx, b.t + k * (h + 2)], [b.l - w - 2 - k * (w + 2), b.t], [b.r + 2 + k * (w + 2), b.t]];
                    for (const [x, y] of tries) {
                        const r = fit(x, y);
                        if (!hits(r)) { spot = r; break search; }
                    }
                }
                placed.push(spot);
                d.style.left = spot.x + 'px';
                d.style.top = spot.y + 'px';
            }
        }

        function showDiagnostic(diagnostic, sequence, warning) {
            const panel = document.createElement('details');
            panel.className = 'ink-hq-diagnostic';
            panel.open = innerWidth >= 900; // em tela pequena começa recolhido para não cobrir a página
            panel.style.cssText = 'position:fixed;left:10px;top:10px;z-index:2147483647;box-sizing:border-box;max-width:min(360px,calc(100vw - 20px));max-height:42vh;overflow:auto;background:#171923;color:#fff;border:1px solid #ff69b4;border-radius:10px;padding:8px 10px;font:11px/1.45 monospace;text-align:left;box-shadow:0 4px 24px #0009;pointer-events:auto;';
            const title = document.createElement('summary');
            title.textContent = 'DIAGNÓSTICO AUTO HQ (' + diagnostic.length + ' balões)';
            title.style.cssText = 'cursor:pointer;font-weight:700;';
            const body = document.createElement('pre');
            body.style.cssText = 'margin:6px 0 0;font:inherit;color:inherit;white-space:pre-wrap;overflow-wrap:anywhere;';
            body.textContent = (warning ? '⚠ Números azuis indisponíveis: ' + warning + '\n\n' : '') +
                'Nova ordem (números atuais):\n' + sequence.join(' → ') +
                '\n\nAtual → novo | posição na página\n' +
                diagnostic.map(r => `#${r.atual} → ${r.destino} | x:${r.esquerda}-${r.direita} y:${r.topo}-${r.base}`).join('\n');
            panel.append(title, body);
            // tocar no diagnóstico não pode contar como "toque fora" e fechar a tela das bolhas
            ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach(t => panel.addEventListener(t, e => e.stopPropagation()));
            document.body.appendChild(panel);
        }

        // mostra, junto de cada bolha, "número atual → número novo" (não move nada)
        function showPreview(sorted, say, diagnostic = null) {
            clearPreview();
            const cur = curOrder(), ov = overlayBoxes(cur.length);
            const hasDiag = !!(diagnostic && diagnostic.length);
            if (hasDiag) showDiagnostic(diagnostic, sorted.map(el => cur.indexOf(el) + 1), ov ? '' : lastWhy);
            if (!ov) {
                say('⚠ Não achei os números na página para mostrar a prévia' + (hasDiag ? '. A nova ordem está no diagnóstico.' : ''));
                return;
            }
            const labels = cur.map((el, i) => {
                const d = document.createElement('div');
                d.className = 'ink-prev';
                d.textContent = (i + 1) + '→' + (sorted.indexOf(el) + 1);
                d.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;box-sizing:border-box;white-space:nowrap;background:#1565c0;color:#fff;border:1px solid #fff;border-radius:8px;padding:0 4px;font:700 11px/15px sans-serif;';
                document.body.appendChild(d);
                return { d, b: ov[i + 1] };
            });
            placePreview(labels);
            let queued = false;
            previewReflow = () => {
                if (queued) return;
                queued = true;
                requestAnimationFrame(() => {
                    queued = false;
                    if (!labels[0].d.isConnected) return;
                    const now = curOrder();
                    if (now.length !== cur.length || now.some((el, i) => el !== cur[i])) { clearPreview(); return; }
                    const fresh = overlayBoxes(cur.length);
                    labels.forEach((l, i) => { l.d.style.display = fresh ? '' : 'none'; if (fresh) l.b = fresh[i + 1]; });
                    if (fresh) placePreview(labels);
                });
            };
            addEventListener('resize', previewReflow);
            addEventListener('scroll', previewReflow, true);
            say('👁 Prévia em azul: atual→novo (nada foi movido). Toque em Prévia de novo para esconder.');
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

        function injectUI() {
            const modal = findModal();
            if (!modal) return;
            const showTMJ = isTMJWork();
            const existingRow = modal.querySelector('#ink-auto-row');
            if (existingRow) {
                const hasTMJButton = !!existingRow.querySelector('#ink-tmj-auto');
                if (hasTMJButton === showTMJ) return;
                // Se o título da obra for reconhecido depois que o modal abriu,
                // reconstrói só a barra para incluir/remover o botão TMJ.
                existingRow.remove();
            }
            const row = document.createElement('div');
            row.id = 'ink-auto-row';
            row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;align-items:center;';
            const css = 'color:#fff;border:none;border-radius:10px;padding:9px 14px;font-weight:700;cursor:pointer;font-size:13px;font-family:inherit;';
            const btn = document.createElement('button');
            const tmjBtn = showTMJ ? document.createElement('button') : null;
            const tog = document.createElement('button');
            const msg = document.createElement('div');
            btn.type = tog.type = 'button';
            if (tmjBtn) { tmjBtn.type = 'button'; tmjBtn.id = 'ink-tmj-auto'; }
            btn.style.cssText = css + 'flex:1;';
            if (tmjBtn) {
                tmjBtn.style.cssText = css + 'flex:1;background:#168c73;';
                tmjBtn.textContent = '↔ Auto Turma da Mônica Jovem';
                tmjBtn.title = 'Modo exclusivo da Turma da Mônica Jovem: esquerda → direita e cima → baixo';
            }
            tog.style.cssText = css + 'background:rgba(255,255,255,.14);';
            msg.style.cssText = 'flex:1 1 100%;font-size:12.5px;line-height:1.35;color:#a9d2ff;min-height:0;';
            tog.textContent = '⇄';
            tog.title = 'Trocar entre HQ (← →) e Mangá (→ ←)';
            const say = t => { msg.textContent = t; setStatus(t); };
            const paint = () => {
                if (isMarvelWork()) {
                    const info = marvelInfo();
                    btn.textContent = '↔ Auto Marvel (← →)' + (info ? ' · ' + info.label : '');
                    btn.style.background = '#e23636';
                    btn.title = 'HQ Marvel: ordem ocidental esquerda→direita, cima→baixo';
                } else if (isBrasilWork()) {
                    const info = brasilInfo();
                    btn.textContent = '↔ Auto HQ BR (← →)' + (info ? ' · ' + info.label : '');
                    btn.style.background = '#009c3b';
                    btn.title = 'HQ brasileira: ordem ocidental esquerda→direita, cima→baixo';
                } else {
                    btn.textContent = cfg.manga ? '↔ Auto Mangá (→ ←)' : '↔ Auto HQ (← →)';
                    btn.style.background = cfg.manga ? '#e8573f' : '#ff69b4';
                    btn.title = cfg.manga ? 'Mangá: direita→esquerda' : 'HQ: esquerda→direita';
                }
            };
            paint();
            tog.onclick = e => {
                e.preventDefault();
                if (isMarvelWork()) {
                    cfg.manga = false; cfg.vert = false; lastMode = 'marvel';
                    saveCfg(); workSave(); paint(); refreshPanel();
                    say('🦸 Marvel permanece em ordem ocidental (esquerda→direita)');
                    return;
                }
                if (isBrasilWork()) {
                    cfg.manga = false; cfg.vert = false; lastMode = 'brasil';
                    saveCfg(); workSave(); paint(); refreshPanel();
                    say('🇧🇷 HQ brasileira permanece em ordem ocidental (esquerda→direita)');
                    return;
                }
                cfg.manga = !cfg.manga; lastMode = cfg.manga ? 'manga' : 'hq'; saveCfg(); workSave(); paint(); refreshPanel();
            };
            const mk = (label, title) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.style.cssText = css + 'flex:1;background:rgba(255,255,255,.14);'; return b; };
            const prev = mk('👁 Prévia', 'Mostra a nova ordem sem mover nada');
            const und = mk('↶ Desfazer', 'Volta à ordem de antes do último Auto');
            const learn = tmjBtn ? mk('📚 Aprender ordem', 'Memoriza a ordem manual desta página usando IDs estáveis') : null;
            const halt = mk('⏹ Parar', 'Interrompe o arraste');
            halt.hidden = true;
            const apply = mk('✓ Aplicar esta ordem', 'Move as bolhas para a ordem mostrada na prévia (não salva)');
            apply.id = 'ink-hq-apply';
            apply.style.background = '#168c73';
            apply.style.flexBasis = '100%';
            apply.hidden = true;
            // só uma operação por vez
            const job = async fn => {
                if (working) return;
                working = true; stopAsked = false; clearPreview();
                apply.hidden = true;
                const controls = [btn, tog, prev, und];
                if (tmjBtn) controls.push(tmjBtn);
                if (learn) controls.push(learn);
                controls.forEach(b => b.disabled = true);
                halt.hidden = false;
                try { await fn(); } catch (err) { say('⚠ ' + (err.message || err)); }
                working = false; stopAsked = false;
                controls.forEach(b => b.disabled = false);
                halt.hidden = true;
                apply.hidden = !pendingConfirm;
                paint();
                if (tmjBtn) tmjBtn.textContent = '↔ Auto Turma da Mônica Jovem';
            };
            const mode = () => preferredBubbleMode() === 'tmj' ? (cfg.manga ? 'manga' : 'hq') : preferredBubbleMode();
            let lastMode = mode();
            btn.onclick = e => {
                e.preventDefault();
                if (isMarvelWork()) lastMode = 'marvel';
                else if (isBrasilWork()) lastMode = 'brasil';
                else lastMode = cfg.manga ? 'manga' : 'hq';
                job(() => {
                    btn.textContent = isMarvelWork() ? '⏳ Arrumando Marvel…' : isBrasilWork() ? '⏳ Arrumando HQ BR…' : '⏳ Arrumando…';
                    return run(lastMode, say, false, { manual: true });
                });
            };
            if (tmjBtn) tmjBtn.onclick = e => {
                e.preventDefault();
                lastMode = 'tmj';
                job(() => { tmjBtn.textContent = '⏳ Arrumando TMJ…'; return run('tmj', say); });
            };
            prev.onclick = e => {
                e.preventDefault();
                if (working) { say('⏳ Aguarde: o Ink ainda está arrumando as bolhas.'); return; }
                if ($$('.ink-prev, .ink-hq-diagnostic').length) { clearPreview(); apply.hidden = true; pendingConfirm = null; say(''); return; }
                // HQ/Mangá pode ter mudado fora desta barra; a prévia TMJ continua como antes.
                if (lastMode !== 'tmj') lastMode = isMarvelWork() ? 'marvel' : isBrasilWork() ? 'brasil' : mode();
                job(() => run(lastMode, say, true));
            };
            apply.onclick = e => {
                e.preventDefault();
                const confirmed = pendingConfirm;
                if (!confirmed) { apply.hidden = true; return; }
                job(() => run(isMarvelWork() ? 'marvel' : isBrasilWork() ? 'brasil' : 'hq', say, false, { manual: true, confirmed }));
            };
            und.onclick = e => { e.preventDefault(); job(() => undo(say)); };
            if (learn) learn.onclick = e => { e.preventDefault(); const ok = rememberCurrentOrder(); say(ok ? '📚 Ordem memorizada para esta página. Agora você pode salvar.' : '⚠ Não há identificadores estáveis dos balões; a ordem não foi memorizada.'); };
            halt.onclick = e => { e.preventDefault(); stopAsked = true; say('⏹ Parando…'); };
            tog.addEventListener('click', () => { clearPreview(); apply.hidden = true; pendingConfirm = null; });
            const extra = document.createElement('div');
            extra.style.cssText = 'display:flex;gap:8px;flex:1 1 100%;';
            extra.append(prev, und, halt);
            row.append(btn);
            if (tmjBtn) row.append(tmjBtn);
            if (learn) row.append(learn);
            row.append(tog, apply, extra, msg);
            const hint = $$('p,div,span', modal).find(e => e.childElementCount === 0 && /arraste pra mudar/i.test(e.textContent || ''));
            const re = $$('button', modal).find(b => /^reescanear$/i.test(txt(b)));
            if (hint) hint.insertAdjacentElement('afterend', row);
            else if (re && re.parentElement) re.parentElement.insertAdjacentElement('afterend', row);
            else modal.prepend(row);
        }

        function start() {
            if (SAFE) return;
            setInterval(() => {
                isOpen = !!findModal();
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

        return { start, findModal, getTiles, arrange, isTMJWork, isMarvelWork, marvelInfo, isBrasilWork, brasilInfo, preferredBubbleMode, tmjMode, cycleTMJMode, rememberCurrentOrder, lastAnalysis: () => ({ ...lastAnalysis }), halt, get isOpen() { return isOpen; } };
    })();

    /* ================================================================== *
     *  6b. PREPARAR CAPÍTULO: arruma e salva as bolhas página por página
     * ================================================================== */
    const Prep = (() => {
        let on = false;
        let repairing = false;
        const RX = /^(?:(\d+)\s*\/\s*(\d+)\s*[·•|-]\s*)?(\d+)\s*\/\s*(\d+)$/;
        const STOP = Object.assign(new Error('parado'), { name: 'AbortError' });
        let allowHiddenWait = false;
        const check = () => { if (!on && !repairing) throw STOP; };
        const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const mine = e => e.closest('#ink-panel,#ink-news,#ink-auto-row');

        // contador do site, lido na hora: "4/24" ou "1/6 · 4/24"
        let ctrEl = null, lastCounterScan = 0;
        function counter() {
            const read = e => { const m = e && e.isConnected && RX.exec(txt(e)); return m && +m[3] >= 1 && +m[3] <= +m[4] ? { b: m[1] ? +m[1] : null, bt: m[2] ? +m[2] : null, p: +m[3], pt: +m[4] } : null; };
            const c = read(ctrEl);
            if (c && visible(ctrEl)) return c;
            // Evita varrer todo o DOM a cada tentativa (waitFor consulta o contador a cada 120 ms).
            if (Date.now() - lastCounterScan < 750) return null;
            lastCounterScan = Date.now();
            ctrEl = null;
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
            let e;
            while ((e = walker.nextNode())) {
                if (e.childElementCount > 3 || mine(e) || !visible(e)) continue;
                const found = read(e);
                if (found) { ctrEl = e; return found; }
            }
            return null;
        }
        async function waitFor(fn, ms) {
            const t0 = Date.now();
            for (;;) {
                check();
                while (document.hidden && !allowHiddenWait) { await sleep(500); check(); }
                const v = fn();
                if (v) return v;
                if (Date.now() - t0 >= ms) return null;
                await sleep(120);
            }
        }

        // O Ink alterna o rótulo do Bubble Zoom entre "Ligar" e "Desligar".
        // Alguns layouts colocam o rótulo no texto, outros em title/aria-label/data-tooltip.
        const zoomLabel = b => [b && b.textContent, b && b.getAttribute('aria-label'), b && b.title,
            b && b.getAttribute('data-tooltip'), b && b.getAttribute('data-tip')].filter(Boolean).join(' ');
        // Localiza o controle Bubble Zoom em diferentes versões do leitor.
        // Alguns layouts mostram apenas "Zoom", um ícone ou usam data-state.
        const zoomBtn = () => {
            const buttons = $$('button,[role=button],[role=switch]').filter(b =>
                !mine(b) && visible(b) && /zoom/i.test(zoomLabel(b) + ' ' +
                    (b.getAttribute('data-testid') || '') + ' ' + (b.getAttribute('data-state') || '')));
            const exact = buttons.find(b => /bubble\s*zoom|zoom\s*(?:de\s*)?bal[aã]o/i.test(zoomLabel(b)));
            if (exact) return exact;
            return buttons.find(b => {
                const r = b.getBoundingClientRect();
                return r.width <= 100 && r.height <= 100;
            }) || buttons[0] || null;
        };
        function zoomState(b) {
            if (!b) return null;
            const label = zoomLabel(b);
            if (/(desligar|desativar|disable|turn off)/i.test(label)) return true;
            if (/(ligar|ativar|enable|turn on)/i.test(label)) return false;
            for (const a of ['aria-pressed', 'aria-checked', 'aria-selected']) {
                const v = b.getAttribute(a);
                if (v === 'true') return true;
                if (v === 'false') return false;
            }
            const state = [b.getAttribute('class'), b.getAttribute('data-state'),
                b.getAttribute('data-active')].filter(Boolean).join(' ');
            if (/(^|\s|--|__)(is-)?(active|on|selected|ativo|checked)(\s|$)/i.test(state)) return true;
            if (/(^|\s|--|__)(inactive|off|disabled|unchecked)(\s|$)/i.test(state)) return false;
            return null;
        }
        const zoomIsOn = () => zoomState(zoomBtn()) === true;
        async function setZoom(want) {
            const b = zoomBtn();
            if (!b) return false;
            const state = zoomState(b);
            if (state === want) return true;
            // Quando o site não expõe o estado, tenta um clique no controle
            // identificado pelo rótulo Zoom e confirma a mudança no próprio DOM.
            b.click();
            const changed = await waitFor(() => {
                const current = zoomBtn();
                if (!current) return null;
                const next = zoomState(current);
                if (next === want) return true;
                if (state != null && next != null && next !== state) return next === want;
                return null;
            }, 3500);
            return changed === true;
        }

        // A engrenagem fica à direita do controle de ampliação (ex.: − 4× + ⚙).
        // A versão anterior aceitava o primeiro grupo com 3–4 botões, o que podia
        // selecionar um controle vizinho quando o site montava barras aninhadas.
        function gearBtn() {
            const named = $$('button,[role=button]').find(b => !mine(b) && visible(b) &&
                /arrumar.*bolha|ajustar.*bolha|editar.*bolha|ordem.*bolha/i.test(zoomLabel(b)));
            if (named) return named;

            const candidates = [];
            for (const z of $$('span,div,p').filter(e => !e.childElementCount && !mine(e) && visible(e) &&
                /^\d+(?:[.,]\d+)?\s*[×x]$/i.test(txt(e)))) {
                const zr = z.getBoundingClientRect();
                let box = z.parentElement;
                for (let depth = 0; depth < 5 && box && box !== document.body; depth++, box = box.parentElement) {
                    if (mine(box)) break;
                    const br = box.getBoundingClientRect();
                    if (br.width > innerWidth * 0.85 || br.height > 150) continue;
                    const bs = $$('button,[role=button]', box).filter(b => !mine(b) && visible(b));
                    if (bs.length < 3 || bs.length > 5) continue;
                    const right = bs.map(b => ({ b, r: b.getBoundingClientRect() }))
                        .filter(x => x.r.left >= zr.left + zr.width * 0.35)
                        .sort((a, b) => a.r.right - b.r.right);
                    if (right.length >= 2) candidates.push({ button: right[right.length - 1].b, depth, width: br.width });
                }
            }
            candidates.sort((a, b) => a.depth - b.depth || a.width - b.width);
            if (candidates.length) return candidates[0].button;

            // Último fallback: botão compacto com ícone de engrenagem na barra do leitor.
            const iconButtons = $$('button,[role=button]').filter(b => {
                if (mine(b) || !visible(b)) return false;
                const r = b.getBoundingClientRect();
                if (r.width > 64 || r.height > 64 || r.width < 18 || r.height < 18) return false;
                const label = zoomLabel(b);
                return /gear|settings|configura|ajustes|engrenagem/i.test(label) ||
                    !!b.querySelector('svg[class*="gear"],svg[class*="setting"],[data-lucide*="settings"],[data-icon*="gear"]');
            });
            return iconButtons[0] || null;
        }

        async function openArrangeModal(say) {
            let modal = BubbleSorter.findModal();
            if (modal) return modal;
            if (say) say('🔎 Abrindo o modo de zoom das bolhas…');
            // Tenta ativar o Bubble Zoom, mas não bloqueia a abertura da engrenagem
            // quando o Ink usa um layout sem rótulo/estado acessível para esse botão.
            await setZoom(true);
            await sleep(180);
            let gear = await waitFor(gearBtn, 4000);
            if (!gear) throw new Error('não achei a engrenagem ao lado do zoom (mostre os controles da leitura)');
            gear.click();
            modal = await waitFor(() => BubbleSorter.findModal(), 4500);
            if (!modal) {
                // O primeiro botão pode ser um controle irmão em barras aninhadas;
                // refaz a busca após a atualização do DOM e tenta mais uma vez.
                await sleep(250);
                const retry = gearBtn();
                if (retry && retry !== gear) {
                    retry.click();
                    modal = await waitFor(() => BubbleSorter.findModal(), 3000);
                }
            }
            if (!modal) throw new Error('cliquei na engrenagem, mas o Ink não abriu “Arrumar as bolhas”');
            return modal;
        }

        // anda UMA página (dir = 1 próxima, -1 anterior), com o zoom desligado
        let learned = {};
        async function step(dir) {
            await setZoom(false);
            const from = await waitFor(counter, 4000);
            if (!from) throw new Error('não li o número da página');
            const fwd = cfg.manga ? MANGA : WEST, bwd = cfg.manga ? WEST : MANGA;
            // No modo vertical, prioriza PageDown / roda
            const list = cfg.vert && dir > 0
                ? ['PageDown', 'wheel', 'ArrowDown', 'Space', ...fwd, 'botao']
                : [...(dir > 0 ? fwd : bwd), 'PageDown', 'botao'].filter(n => dir > 0 || (n !== 'PageDown' && n !== 'botao'));
            if (learned[dir]) list.unshift(learned[dir]);
            for (const name of list) {
                check();
                try { if (!METHODS[name]()) continue; } catch (e) { continue; }
                const now = await waitFor(() => { const c = counter(); return c && c.p !== from.p ? c : null; }, 1200);
                if (!now) continue;
                if (now.p === from.p + dir) { learned[dir] = name; await sleep(350); return; }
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

        // devolve 'ok', 'vazia' (sem balões) ou 'falhou'
        async function doPage(page, say, tmjForChapter) {
            const beforeZoom = await waitFor(() => { const x = counter(); return x && x.p === page ? x : null; }, 7000);
            if (!beforeZoom) throw new Error('não consegui confirmar a página ' + page);
            await openArrangeModal(m => say('Página ' + page + ': ' + m));
            const stableTiles = async (timeout = 12000) => {
                let last = -1, since = Date.now();
                return waitFor(() => {
                    const n = BubbleSorter.getTiles().length;
                    if (n !== last) { last = n; since = Date.now(); }
                    return n > 0 && Date.now() - since >= 950 ? n : null;
                }, timeout);
            };
            let loaded = await stableTiles();
            if (!loaded) {
                const modal = BubbleSorter.findModal(), rescan = modal && modalBtn(modal, /^reescanear$/i);
                if (rescan) {
                    say('Página ' + page + ': miniaturas não carregaram; reescaneando uma vez…');
                    rescan.click(); await sleep(500); loaded = await stableTiles(9000);
                }
            }
            if (!loaded) {
                const afterZoom = counter(), modal = BubbleSorter.findModal();
                const emptyMessage = modal && /nenhum(?:a)?\s+bal[aã]o|sem\s+bal[aã]o|n[aã]o\s+h[aá]\s+bal[aã]o/i.test(txt(modal));
                if ((afterZoom && afterZoom.p === page && afterZoom.b == null) || emptyMessage) {
                    const cancel = modalBtn(modal, /^(cancelar|fechar|voltar)$/i) || modalBtn(modal, /^salvar$/i);
                    if (!cancel) throw new Error('página ' + page + ' parece vazia, mas não achei como fechar o organizador');
                    cancel.click();
                    if (!await waitFor(() => !BubbleSorter.findModal(), 6000)) throw new Error('não consegui fechar o organizador da página ' + page);
                    return 'vazia';
                }
                throw new Error('o Zoom abriu, mas os balões da página ' + page + ' não carregaram mesmo após reescaneamento; não avancei');
            }
            check();
            const marvelChapter = !tmjForChapter && (typeof MarvelDB !== 'undefined' && MarvelDB.isMarvel && MarvelDB.isMarvel());
            const brasilChapter = !tmjForChapter && !marvelChapter && (typeof BrasilDB !== 'undefined' && BrasilDB.isBrasil && BrasilDB.isBrasil());
            const orderMode = tmjForChapter ? 'tmj' : marvelChapter ? 'marvel' : brasilChapter ? 'brasil' : (cfg.manga ? 'manga' : 'hq');
            if ((marvelChapter || brasilChapter) && cfg.manga) { cfg.manga = false; cfg.vert = false; try { saveCfg(); workSave(); } catch (e) { } }
            let ok = await BubbleSorter.arrange(orderMode, m => say('Pág ' + page + ': ' + m));
            let analysis = BubbleSorter.lastAnalysis();
            if (!ok && orderMode === 'tmj' && !['ordem geométrica ambígua', 'caixas geométricas inválidas'].includes(analysis.reason)) {
                const modal = BubbleSorter.findModal(), rescan = modal && modalBtn(modal, /^reescanear$/i);
                if (rescan) {
                    say('Página ' + page + ': tentando reordenar após novo escaneamento…');
                    rescan.click(); await sleep(450);
                    if (await stableTiles(7000)) {
                        ok = await BubbleSorter.arrange(orderMode, m => say('Pág ' + page + ' (2ª tentativa): ' + m));
                        analysis = BubbleSorter.lastAnalysis();
                    }
                }
            }
            check();
            if (!ok) { await closeModal(/^cancelar$/i); return 'falhou'; }
            if (tmjForChapter && cfg.tmjReviewAmbiguous !== false && analysis.confidence < 0.82 && !analysis.learned) {
                await closeModal(/^cancelar$/i); return 'falhou';
            }
            await closeModal(/^salvar$/i);
            const savedState = await waitFor(() => {
                const c = counter();
                return !BubbleSorter.findModal() && location.pathname.startsWith('/ler/') && c && c.p === page ? c : null;
            }, 6500);
            if (!savedState) throw new Error('não consegui confirmar o fechamento após salvar a página ' + page);
            await sleep(cfg.tmjFast && !isPerf() ? 420 : 700);
            return 'ok';
        }

        // progresso salvo deste capítulo (continua valendo mesmo recarregando a página)
        const pending = () => cfg.prep && cfg.prep.path === location.pathname ? cfg.prep : null;
        let confirmUntil = 0, liveProgress = null;
        const uniquePages = a => [...new Set((Array.isArray(a) ? a : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
        function updateProgress(page, total, saved, empty, failed) {
            const savedN = Array.isArray(saved) ? saved.length : (saved | 0);
            const emptyN = Array.isArray(empty) ? empty.length : (empty | 0);
            const failedArr = Array.isArray(failed) ? uniquePages(failed) : [];
            liveProgress = { page, total, saved: savedN, empty: emptyN, failed: failedArr.length };
            const el = $('ink-prep-progress');
            if (el) {
                const done = savedN + emptyN;
                const pct = total ? Math.min(100, Math.round(done / total * 100)) : 0;
                el.hidden = !on && !cfg.prep && !cfg.prepHistory.length;
                let text = 'Página ' + (page || total || 0) + '/' + (total || 0) + ' · ' + pct + '% · ' +
                    savedN + ' salvas · ' + emptyN + ' sem balões · ' + failedArr.length + ' pendentes';
                if (failedArr.length) {
                    const show = failedArr.slice(0, 8).join(', ') + (failedArr.length > 8 ? '…' : '');
                    text += '\nRevisar: ' + show;
                }
                if (el.textContent !== text) el.textContent = text;
            }
        }
        function saveHistory(path, total, saved, empty, failed, status, tmj) {
            const entry = { path, total, saved: uniquePages(saved), empty: uniquePages(empty), failed: uniquePages(failed),
                status, tmj: !!tmj, version: VERSION, finishedAt: new Date().toISOString() };
            cfg.prepHistory.unshift(entry); cfg.prepHistory = cfg.prepHistory.slice(0, 40); saveCfg();
            const el = $('ink-prep-progress');
            if (el) {
                el.hidden = false;
                let text = 'Último preparo: ' + entry.saved.length + '/' + entry.total + ' salvas · ' + entry.failed.length + ' para revisar';
                if (entry.failed.length) {
                    const show = entry.failed.slice(0, 10).join(', ') + (entry.failed.length > 10 ? '…' : '');
                    text += '\nPáginas pendentes: ' + show;
                }
                el.textContent = text;
            }
        }
        function exportReport() {
            const data = { generatedAt: new Date().toISOString(), version: VERSION, history: cfg.prepHistory, current: pending() };
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob), a = document.createElement('a');
            a.href = url; a.download = 'ink-relatorio-preparo.json';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            report('📄 Relatório do preparo exportado');
        }
        function paint() {
            const b = $('ink-prep'), r = $('ink-prep-go');
            const s = on ? null : pending();
            const label = on ? '⏹ Parar preparo' : (s ? (Date.now() < confirmUntil ? '⚠ Toque de novo pra recomeçar' : '↺ Recomeçar do zero') : '🧰 Preparar capítulo');
            if (b && b.textContent !== label) b.textContent = label;
            const tmjButton = $('ink-tmj-sort');
            const tmjLabel = on ? '⏹ Parar preparo TMJ' : (s ? '▶ Continuar TMJ automático' : '⚡ TMJ automático · capítulo inteiro');
            if (tmjButton && tmjButton.textContent !== tmjLabel) tmjButton.textContent = tmjLabel;
            const marvelButton = $('ink-marvel-sort');
            const marvelLabel = on ? '⏹ Parar preparo Marvel' : (s ? '▶ Continuar Auto Marvel' : '🦸 Auto Marvel · capítulo inteiro');
            if (marvelButton && marvelButton.textContent !== marvelLabel) marvelButton.textContent = marvelLabel;
            const brasilButton = $('ink-brasil-sort');
            const brasilLabel = on ? '⏹ Parar preparo HQ BR' : (s ? '▶ Continuar Auto HQ BR' : '🇧🇷 Auto HQ BR · capítulo inteiro');
            if (brasilButton && brasilButton.textContent !== brasilLabel) brasilButton.textContent = brasilLabel;
            updateProgress(liveProgress ? liveProgress.page : 0, liveProgress ? liveProgress.total : (s && s.total || 0), s ? s.saved || [] : [], s ? s.empty || [] : [], s ? s.failed || [] : []);
            if (!r) return;
            if (r.parentElement.hidden !== !s) r.parentElement.hidden = !s;
            if (!s) return;
            const failedN = Array.isArray(s.failed) ? s.failed.length : 0;
            let go;
            if (s.next > s.total) {
                go = failedN ? `▶ Revisar ${failedN} pendente${failedN === 1 ? '' : 's'} e voltar à pág. 1` : '▶ Terminar: voltar à página 1';
            } else if (failedN) {
                go = `▶ Continuar · ${failedN} pendente${failedN === 1 ? '' : 's'} · pág. ${s.next}/${s.total}`;
            } else {
                go = `▶ Continuar da página ${s.next} de ${s.total}`;
            }
            if (r.textContent !== go) r.textContent = go;
        }
        function report(t) {
            setStatus(t);
            const e = $('ink-prep-st'); if (e) e.textContent = t;
        }
        async function start(resume, forceTMJ) {
            if (repairing) { report('⚠ Aguarde o reparo automático terminar antes de iniciar o preparo.'); return 'busy'; }
            if (on) { on = false; BubbleSorter.halt(); report('⏹ Parando…'); return; }
            if (!location.pathname.startsWith('/ler/')) { report('⚠ Abra um capítulo primeiro'); return; }
            if (BubbleSorter.findModal()) { report('⚠ Feche Arrumar as bolhas antes de começar'); return; }
            const from = resume ? pending() : null;
            if (resume && !from) { paint(); return; }
            const tmjForChapter = from && typeof from.tmj === 'boolean' ? from.tmj : (!!forceTMJ || BubbleSorter.isTMJWork());
            if (!resume && pending()) {
                const wait = confirmUntil - Date.now();
                if (wait <= 0) { confirmUntil = Date.now() + 4000; paint(); setTimeout(paint, 4100); return; }
                if (wait > 3400) return;
            }
            confirmUntil = 0;
            if (!from) cfg.prep = null;
            if (running) stop('Leitura parada para preparar o capítulo');
            on = true; learned = {}; ctrEl = null; paint();
            const path = location.pathname;
            const saved = uniquePages(from && from.saved), empty = uniquePages(from && from.empty), failed = uniquePages(from && from.failed);
            let manga = from ? !!from.manga : !!cfg.manga;
            let total = 0, page = 0, end = '';
            const keep = next => {
                cfg.prep = { path, next, total, manga, tmj: tmjForChapter, saved: uniquePages(saved), empty: uniquePages(empty), failed: uniquePages(failed), updatedAt: Date.now() };
                saveCfg(); paint();
            };
            const mark = (n, type) => {
                for (const a of [saved, empty, failed]) { const i = a.indexOf(n); if (i >= 0) a.splice(i, 1); }
                if (type === 'ok') saved.push(n); else if (type === 'vazia') empty.push(n); else failed.push(n);
                saved.sort((a,b)=>a-b); empty.sort((a,b)=>a-b); failed.sort((a,b)=>a-b);
            };
            try {
                if (!await waitFor(counter, 5000)) throw new Error('não achei o contador de páginas (mostre os controles da leitura)');
                await setZoom(false);
                const found = await waitFor(siteMode, 2000);
                if (from && found && (found === 'manga') !== from.manga) throw new Error('o site está em ' +
                    (found === 'manga' ? 'mangá' : 'HQ') + ', mas o preparo salvo usou ' + (from.manga ? 'mangá' : 'HQ') + '; use Recomeçar do zero');
                if (!from && found) manga = found === 'manga';
                setMode(manga ? 'manga' : 'hq');
                const current = counter(); total = current.pt;
                if (from && from.total !== total) { cfg.prep = null; throw new Error('o total de páginas mudou; comece de novo'); }
                const failedFirst = failed.length ? Math.min(...failed) : Infinity;
                const first = from ? Math.min(Number(from.next) || total + 1, failedFirst) : 1;
                if (first <= total) await goTo(first, report);
                keep(first);                for (page = first; page <= total; page++) {
                    if (location.pathname !== path) throw new Error('o capítulo mudou');
                    if (saved.includes(page) || empty.includes(page)) {
                        updateProgress(page, total, saved, empty, failed); keep(page + 1);
                        if (page < total) await step(1);
                        continue;
                    }
                    report('🧰 Página ' + page + ' de ' + total + ' (' + Math.round((page - 1) / total * 100) + '%) · ' +
                        (tmjForChapter ? 'Turma da Mônica Jovem' : (manga ? 'mangá' : 'HQ')));
                    const result = await doPage(page, report, tmjForChapter);
                    mark(page, result); updateProgress(page, total, saved, empty, failed); keep(page + 1);
                    if (page < total) await step(1);
                }
                await setZoom(false); await goTo(1, report); await setZoom(true);
                if (failed.length) {
                    keep(Math.min(...failed));
                    end = '⚠ Preparo chegou ao fim com páginas pendentes; use Continuar para tentar somente as pendências';
                } else { cfg.prep = null; saveCfg(); end = '✓ Preparo terminou'; }
            } catch (e) {
                if (e !== STOP && page > 0) keep(page);
                end = e === STOP ? '⏹ Parado na página ' + (page || '?') : '⚠ Parei' + (page ? ' na página ' + page : '') + ': ' + (e.message || e);
                if (e !== STOP) console.warn('[Ink] preparo:', e);
            }
            const m = BubbleSorter.findModal();
            if (m) { const c = modalBtn(m, /^cancelar$/i); if (c) c.click(); }
            on = false; paint(); saveHistory(path, total, saved, empty, failed, end, tmjForChapter);
            report(end + '. Salvas: ' + saved.length + (total ? ' de ' + total : '') +
                (empty.length ? ' · sem balões: ' + empty.join(', ') : '') + (failed.length ? ' · revisar: ' + failed.join(', ') : ''));
        }
        // Atalho TMJ: inicia o capítulo inteiro e continua automaticamente de onde parou.
        function startTMJ() {
            const saved = pending();
            if (!BubbleSorter.isTMJWork() && !(saved && saved.tmj === true)) {
                report('⚠ Abra um capítulo de Turma da Mônica Jovem ou marque TMJ: Sim em Mais atalhos');
                return;
            }
            return start(!!saved, true);
        }
        function startMarvel() {
            const saved = pending();
            const isMarvel = (typeof MarvelDB !== 'undefined' && MarvelDB.isMarvel && MarvelDB.isMarvel())
                || (BubbleSorter.isMarvelWork && BubbleSorter.isMarvelWork());
            if (!isMarvel && !(saved && saved.tmj !== true && saved.manga === false)) {
                if (!(saved && saved.manga === false && saved.tmj !== true)) {
                    report('⚠ Abra um capítulo de HQ Marvel reconhecido (ex.: Guerras Secretas, Homem-Aranha)');
                    return;
                }
            }
            cfg.manga = false; cfg.vert = false;
            try { saveCfg(); workSave(); } catch (e) { }
            const info = (typeof MarvelDB !== 'undefined' && MarvelDB.match) ? MarvelDB.match() : null;
            report(info ? ('🦸 Preparando ' + info.label + ' em ordem Marvel (E→D)…') : '🦸 Preparando HQ Marvel (esquerda→direita)…');
            return start(!!saved, false);
        }
        function startBrasil() {
            const saved = pending();
            const isBr = (typeof BrasilDB !== 'undefined' && BrasilDB.isBrasil && BrasilDB.isBrasil())
                || (BubbleSorter.isBrasilWork && BubbleSorter.isBrasilWork());
            if (!isBr && !(saved && saved.manga === false && saved.tmj !== true)) {
                report('⚠ Abra um capítulo de HQ brasileira (ex.: Turma da Mônica)');
                return;
            }
            cfg.manga = false; cfg.vert = false;
            try { saveCfg(); workSave(); } catch (e) { }
            const info = (typeof BrasilDB !== 'undefined' && BrasilDB.match) ? BrasilDB.match() : null;
            report(info ? ('🇧🇷 Preparando ' + info.label + ' em ordem de HQ brasileira (E→D)…') : '🇧🇷 Preparando HQ brasileira (esquerda→direita)…');
            return start(!!saved, false);
        }

        // Repara somente a página atual no Bubble Zoom, preservando página e estado do zoom.
        async function repairCurrentPage() {
            if (on || repairing) { report('⚠ Já existe uma organização em andamento'); return 'busy'; }
            if (!location.pathname.startsWith('/ler/')) { report('📚 Abra um capítulo primeiro'); return 'unavailable'; }
            if (BubbleSorter.findModal()) { report('⚠ Feche “Arrumar as bolhas” antes de iniciar'); return 'busy'; }
            const previousHiddenMode = allowHiddenWait;
            allowHiddenWait = true;
            const zoomWasOn = zoomIsOn();
            let page = 0, result = 'failed';
            repairing = true; paint();
            try {
                const current = await waitFor(counter, 5000);
                if (!current) throw new Error('não consegui identificar a página atual');
                page = current.p;
                const found = await waitFor(siteMode, 1800);
                const manga = found ? found === 'manga' : !!cfg.manga;
                setMode(manga ? 'manga' : 'hq');
                report('🔎 Reparando os balões da página ' + page + ' no modo Zoom…');
                result = await doPage(page, report, BubbleSorter.isTMJWork());
                const after = await waitFor(() => {
                    const c = counter();
                    return c && c.p === page && !BubbleSorter.findModal() ? c : null;
                }, 5000);
                if (!after) throw new Error('não consegui confirmar a mesma página depois do reparo');
                if (result === 'ok') report('✓ Balões da página ' + page + ' reorganizados e salvos; página preservada.');
                else if (result === 'vazia') report('✓ Página ' + page + ' verificada: não há balões para organizar.');
                else report('⚠ Não foi possível confirmar uma ordem segura na página ' + page + '; não salvei a alteração.');
                return result;
            } catch (e) {
                if (e !== STOP) logErr('reparo-zoom-pagina', e);
                report('⚠ Reparo no Zoom interrompido' + (page ? ' na página ' + page : '') + ': ' + (e.message || e));
                return 'failed';
            } finally {
                const modal = BubbleSorter.findModal();
                if (modal) { const cancel = modalBtn(modal, /^(cancelar|fechar|voltar)$/i); if (cancel) cancel.click(); }
                if (!zoomWasOn) {
                    const restored = await setZoom(false);
                    if (!restored) report('⚠ Reparo encerrado, mas não consegui restaurar o Zoom desligado.');
                }
                repairing = false; paint();
                allowHiddenWait = previousHiddenMode;
            }
        }

        // Esc também para o preparo
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (on) { on = false; BubbleSorter.halt(); }
            else if (repairing) { repairing = false; BubbleSorter.halt(); }
        }, true);

        return { start, startTMJ, startMarvel, startBrasil, restartFromZero: () => { if (on) return Promise.resolve('busy'); cfg.prep = null; saveCfg(); return start(false, false); }, paint, exportReport, isZoomOn: zoomIsOn, enableZoom: async () => { const prev = allowHiddenWait; allowHiddenWait = true; try { return await setZoom(true); } finally { allowHiddenWait = prev; } }, currentPageKey: () => { const c = counter(); return c ? location.pathname + ':' + c.p + '/' + c.pt : ''; }, currentPageProgress: () => { const c = counter(); return c ? { p: c.p, pt: c.pt } : null; }, repairCurrentPage, get on() { return on || repairing; } };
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

        function build() {
            if (SAFE || $('ink-order')) return;
            // NÃO monta na tela de leitura: lá os links /ler/ são o carrossel "Próximas leituras"
            if (location.pathname.startsWith('/ler/')) return;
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

    const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6];
    const prog = s => s.b != null ? s.p * 100000 + s.b : (s.pg != null ? s.pg : (s.pct != null ? s.pct : null));

    // Compara progresso usando a mesma fonte antes/depois; nunca aceita regressão como avanço.
    function confirmedProgress(before, after) {
        if (Number.isFinite(before.p) && Number.isFinite(before.b) &&
            Number.isFinite(after.p) && Number.isFinite(after.b)) {
            return after.p > before.p || (after.p === before.p && after.b > before.b);
        }
        if (Number.isFinite(before.pg) && Number.isFinite(after.pg)) return after.pg > before.pg;
        if (Number.isFinite(before.pct) && Number.isFinite(after.pct)) return after.pct > before.pct + 0.05;
        return false;
    }

    // Identidade do conteúdo visível: ignora transformações/animações CSS e carregamento da mesma URL.
    function pageVisualSnapshot() {
        const r = stageRect();
        const inside = e => {
            const b = e.getBoundingClientRect();
            return b.width > 40 && b.height > 40 && b.right > r.left && b.left < r.left + r.width &&
                b.bottom > r.top && b.top < r.top + r.height;
        };
        const media = [];
        try {
            for (const img of document.images) {
                if (!img.isConnected || !inside(img)) continue;
                const src = img.currentSrc || img.src;
                if (src) media.push(src);
                if (media.length >= 12) break;
            }
        } catch (e) { }
        const markers = [];
        try {
            const els = document.querySelectorAll('[data-page-number],[data-page],[aria-label]');
            for (const el of els) {
                if (!el.isConnected || !inside(el)) continue;
                const v = el.getAttribute('data-page-number') || el.getAttribute('data-page') || el.getAttribute('aria-label');
                if (v && /(?:page|p[aá]gina)?\s*\d+/i.test(v)) markers.push(v.trim().slice(0, 40));
                if (markers.length >= 8) break;
            }
        } catch (e) { }
        const scroll = [];
        try {
            const root = document.scrollingElement;
            if (root) scroll.push('window:' + Math.round(root.scrollTop));
            let el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            let n = 0;
            while (el && el !== document.body && n++ < 8) {
                if (el.scrollHeight > el.clientHeight + 80) scroll.push(Math.round(el.scrollTop));
                el = el.parentElement;
            }
        } catch (e) { }
        return { media: media.join('|'), markers: markers.join('|'), scroll: scroll.join('|') };
    }

    function visualPageChanged(before, after) {
        const mediaChanged = !!(before.media || before.markers || after.media || after.markers) &&
            (before.media !== after.media || before.markers !== after.markers);
        if (mediaChanged) return true;
        const a = (before.scroll || '').split('|').map(x => Number(x.replace(/^window:/, ''))).filter(Number.isFinite);
        const b = (after.scroll || '').split('|').map(x => Number(x.replace(/^window:/, ''))).filter(Number.isFinite);
        return a.length > 0 && a.length === b.length && a.some((v, i) => Math.abs(b[i] - v) >= 120);
    }

    async function waitChange(before, id, maxMs) {
        const t0 = performance.now();
        const hasNumeric = (Number.isFinite(before.p) && Number.isFinite(before.b)) ||
            Number.isFinite(before.pg) || Number.isFinite(before.pct);
        const visual0 = pageVisualSnapshot();
        let candidate = '', stable = 0;
        while (performance.now() - t0 < maxMs) {
            await sleep(isPerf() ? 100 : 70);
            if (!alive(id)) return false;
            const current = readState();
            if (hasNumeric) {
                // Se havia contador, só o avanço explícito desse contador confirma a página/balão.
                if (confirmedProgress(before, current)) { _frozen = 0; return true; }
                continue;
            }
            const visual = pageVisualSnapshot();
            if (visualPageChanged(visual0, visual)) {
                const key = visual.media + '#' + visual.markers + '#' + visual.scroll;
                if (key === candidate) stable++; else { candidate = key; stable = 1; }
                // Exige conteúdo/rolagem alterados e estáveis por várias leituras após a animação.
                if (stable >= 3 && performance.now() - t0 >= 500) { _frozen = 0; return true; }
            } else {
                candidate = ''; stable = 0;
            }
        }
        return false;
    }

    function forgetMethod() {
        const k = cfg.manga ? 'methodM' : 'method';
        if (cfg[k]) { cfg[k] = ''; saveCfg(); }
        smoothOff = false;
        try {
            if (!Array.isArray(window.__inkState.methodHistory)) window.__inkState.methodHistory = [];
        } catch (e) { }
    }

    function rememberMethod(name) {
        try {
            if (!name) return;
            if (!Array.isArray(window.__inkState.methodHistory)) window.__inkState.methodHistory = [];
            const h = window.__inkState.methodHistory.filter(x => x !== name);
            h.unshift(name);
            window.__inkState.methodHistory = h.slice(0, 5);
        } catch (e) { }
    }

    async function advancePage(before, onlyLearned, id) {
        // No modo vertical, prioriza rolagem (webtoon/manhwa)
        let names;
        if (cfg.vert) {
            names = ['wheel', 'PageDown', 'ArrowDown', 'Space', 'botao', ...(cfg.manga ? MANGA : WEST)];
        } else {
            names = Object.keys(METHODS).filter(n => cfg.manga ? !WEST.includes(n) : !MANGA.includes(n));
        }
        const learned = cfg.manga ? cfg.methodM : cfg.method;
        const has = learned && names.includes(learned);
        // Histórico de métodos que já funcionaram nesta sessão (ajuda na recuperação)
        let history = [];
        try { history = (window.__inkState.methodHistory || []).filter(n => names.includes(n) && n !== learned); } catch (e) { }
        let list;
        if (onlyLearned && has) {
            list = [learned];
        } else if (has) {
            list = [learned, ...history, ...names.filter(n => n !== learned && !history.includes(n))];
        } else {
            list = [...history, ...names.filter(n => !history.includes(n))];
        }
        for (const name of list) {
            if (!alive(id)) return false;
            try { if (!METHODS[name]()) continue; } catch (e) { continue; }
            // Espera um pouco mais no método aprendido (site lento / animação)
            const waitMs = has && name === learned ? (isPerf() ? 1400 : 1200) : (isPerf() ? 800 : 650);
            const ok = await waitChange(before, id, waitMs);
            if (ok) {
                const k = cfg.manga ? 'methodM' : 'method';
                if (cfg[k] !== name) { cfg[k] = name; saveCfg(); }
                rememberMethod(name);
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

    function dwellFor(st) {
        const sp = cfg.speed || 1;
        const mul = Math.min(2, Math.max(0.5, cfg.dwellMul || 1));
        let ms = 2000 * Math.exp(gauss() * 0.22);
        if (st.b === 1) ms += rnd(500, 1200);
        if (st.b && st.b === st.bt) ms += rnd(100, 400);
        if (Math.random() < 0.04) ms += rnd(1500, 3500);
        // Um pouco mais de tempo perto do fim (evita pular o último balão)
        if (nearEnd(st)) ms += rnd(200, 600);
        return Math.min(12000, Math.max(280, (ms / sp) * mul));
    }
    const userIdle = () => Date.now() - lastUser > Math.max(800, cfg.pauseMs | 0 || 1800);
    const paused = () => document.hidden || BubbleSorter.isOpen || !!document.querySelector('.bz-order') || Prep.on || !userIdle();

    async function humanWait(ms, st, id) {
        let left = ms, last = performance.now(), ui = 0, chk = 0;
        const uiEvery = isPerf() ? 600 : 250;
        const chkEvery = isPerf() ? 500 : 300;
        while (alive(id) && left > 0) {
            await sleep(Math.min(isPerf() ? 160 : 120, Math.max(20, left)));
            const now = performance.now(), dt = now - last; last = now;
            if (paused()) { setStatus('⏸ Em pausa…'); continue; }
            if (cfg.auto && now - chk > chkEvery) { chk = now; if (findEndBtn()) return; }
            left -= dt;
            if (now - ui > uiEvery) { ui = now; setStatus(`📖 ${stateLabel(st)} · próximo em ${Math.max(0, left / 1000).toFixed(1)}s`); }
        }
    }

    const visited = new Set();
    const pathOf = h => { try { return new URL(h, location.href).pathname; } catch (e) { return ''; } };
    const RX_END_BTN = /^pr[oó]xima\s+em\s+\d+\s*s$|^pr[oó]ximo\s+cap[ií]tulo$|^pr[oó]xima\s+edi[cç][aã]o$|^continuar\s+lendo$/i;

    function findEndBtn() {
        const mine = $('ink-panel');
        for (const el of $$('button,a,[role=button]')) {
            if (mine && mine.contains(el)) continue;
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (t.length < 40 && RX_END_BTN.test(t) && el.getBoundingClientRect().width > 0) return el;
        }
        return null;
    }

    function findNextEl() {
        const eb = findEndBtn();
        if (eb) return eb;
        const mine = $('ink-panel');
        const ok = el => el && !(mine && mine.contains(el)) && el.getBoundingClientRect().width > 0;
        const usable = a => { const p = pathOf(a.getAttribute('href') || ''); return p !== location.pathname && !visited.has(p); };
        for (const el of $$('a,button,[role=button]')) {
            if (!ok(el)) continue;
            const t = (el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.title || '');
            if (t.length < 90 && /pr[oó]xim[oa]\s+(cap|edi)|next\s+chapter/i.test(t)) return el;
        }
        let head = null;
        for (const n of $$('div,span,p,h1,h2,h3,h4,section')) {
            if (n.childElementCount > 2) continue;
            if (/^\s*pr[oó]ximas?\s+leituras?\s*$/i.test(n.textContent || '')) { head = n; break; }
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

    async function nextChapter(id, pre) {
        const from = location.pathname;
        visited.add(from);
        await sleep(700);
        const el = pre || findNextEl();
        if (!el) { console.info('[Ink] próximo capítulo não encontrado'); return false; }
        try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { }
        const changed = async ms => {
            const t0 = performance.now();
            while (alive(id) && performance.now() - t0 < ms) { await sleep(150); if (location.pathname !== from) return true; }
            return false;
        };
        el.click();
        if (!(await changed(2000)) && alive(id)) {
            const r = el.getBoundingClientRect();
            clickAt(r.left + r.width / 2, r.top + r.height / 2);
            await changed(6000);
        }
        if (!alive(id) || location.pathname === from || !location.pathname.startsWith('/ler/')) return false;
        if (visited.has(location.pathname)) return false;
        const t1 = performance.now();
        while (alive(id) && performance.now() - t1 < 8000) {
            await sleep(200);
            const st = readState();
            if (st.b != null || st.pg != null || st.pct != null) break;
        }
        await sleep(600);
        sleepChapter();
        try { Cltizinha.ev('chap'); } catch (e) { }
        return true;
    }

    let smoothOff = false;
    function scrollerEl() {
        let e = document.elementFromPoint(innerWidth / 2, innerHeight * 0.45);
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
        const t = document.elementFromPoint(x, y) || document.body;
        t.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window }));
    }

    const anx = { until: 0, mul: 1, phase: 'calm', phaseUntil: 0, t0: 0, lvl: 0 };
    function anxMul(now) {
        const lvl = cfg.anx | 0;
        if (!lvl) { anx.until = 0; anx.t0 = 0; anx.lvl = 0; return 1; }
        if (anx.lvl !== lvl || !anx.t0) { anx.lvl = lvl; anx.t0 = now; anx.until = 0; anx.phase = 'calm'; anx.phaseUntil = now + rnd(8000, 18000); }
        if (lvl === 1) {
            if (now > anx.phaseUntil) {
                if (anx.phase === 'calm') { anx.phase = 'tense'; anx.phaseUntil = now + rnd(6000, 14000); }
                else { anx.phase = 'calm'; anx.phaseUntil = now + rnd(20000, 45000); }
                anx.until = 0;
            }
            if (now > anx.until) {
                if (anx.phase === 'calm') { anx.mul = rnd(0.92, 1.08); anx.until = now + rnd(1500, 3000); }
                else {
                    const r = Math.random();
                    if (r < 0.5) { anx.mul = rnd(1.4, 1.9); anx.until = now + rnd(800, 2000); }
                    else if (r < 0.8) { anx.mul = rnd(0.3, 0.6); anx.until = now + rnd(400, 900); }
                    else { anx.mul = -rnd(0.6, 1.0); anx.until = now + rnd(250, 450); }
                }
            }
            return anx.mul;
        }
        if (now > anx.until) {
            const r = Math.random();
            if (r < 0.30) { anx.mul = rnd(1.5, 2.3); anx.until = now + rnd(700, 2200); }
            else if (r < 0.58) { anx.mul = rnd(0, 0.12); anx.until = now + rnd(600, 1800); }
            else if (r < 0.78) { anx.mul = -rnd(0.8, 1.6); anx.until = now + rnd(300, 700); }
            else { anx.mul = rnd(0.55, 1.25); anx.until = now + rnd(300, 800); }
        }
        const fadiga = 1 - Math.min(0.3, (now - anx.t0) / 600000);
        return anx.mul * (anx.mul > 0 ? fadiga : 1);
    }
    const ANX_LBL = ['Ansiedade', 'Ans. normal', 'Ans. crônica'];

    async function smoothRun(id) {
        if (readState().b != null) return 'none';
        let el = scrollerEl(), mode = el ? 'scroll' : 'wheel';
        let pos = el ? el.scrollTop : 0, last = performance.now(), ramp = 0, lastUi = 0, bottomSince = 0, lastH = el ? el.scrollHeight : 0;
        let wacc = 0, t0 = performance.now(), sig0 = moveSig(), lastMove = performance.now(), triedWheel = !el;
        while (alive(id)) {
            await new Promise(r => requestAnimationFrame(r));
            const now = performance.now(), dt = Math.min(100, now - last); last = now;
            if (paused()) {
                ramp = 0; if (el && mode === 'scroll') pos = el.scrollTop; lastMove = now; t0 = now; sig0 = moveSig();
                if (now - lastUi > 400) { lastUi = now; setStatus('⏸ Em pausa…'); }
                continue;
            }
            if (cfg.auto && findEndBtn()) return 'cont';
            ramp = Math.min(1, ramp + dt / 700);
            const pxs = innerHeight * 0.15 * (cfg.speed || 1) * (0.25 + 0.75 * ramp);
            const step = pxs * anxMul(now) * dt / 1000;
            if (mode === 'scroll') {
                if (!el.isConnected) { el = scrollerEl(); if (!el) { mode = 'wheel'; continue; } pos = el.scrollTop; }
                if (Math.abs(el.scrollTop - pos) > 3) pos = el.scrollTop;
                pos = Math.max(0, pos + step); el.scrollTop = pos;
                if (el.scrollTop < pos - 2) pos = el.scrollTop;
            } else {
                wacc += step;
                if (Math.abs(wacc) >= 3) { wheelAt(wacc); wacc = 0; }
            }
            const sg = moveSig();
            if (sg !== sig0) { sig0 = sg; lastMove = now; }
            if (now - lastMove > 1600) {
                const s = readState();
                if (nearEnd(s) || (mode === 'scroll' && atBottom(el))) {
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                    continue;
                }
                if (mode === 'scroll' && !triedWheel) { triedWheel = true; mode = 'wheel'; lastMove = now; wacc = 0; continue; }
                smoothOff = true; return 'none';
            } else bottomSince = 0;
            if (mode === 'scroll') {
                if (atBottom(el)) {
                    if (el.scrollHeight !== lastH) { lastH = el.scrollHeight; bottomSince = 0; continue; }
                    if (!bottomSince) bottomSince = now;
                    if (now - bottomSince > 1500) return 'end';
                } else bottomSince = 0;
                lastH = el.scrollHeight;
            }
            if (now - lastUi > 500) { lastUi = now; setStatus(`${cfg.anx === 2 ? '😰' : cfg.anx === 1 ? '😬' : '📖'} ${stateLabel(readState())} · rolando (${mode})`); }
        }
        return 'cont';
    }

    // Reparo conservador: revalida o leitor e limpa apenas caches transitórios, sem recarregar a página.
    async function repairReaderState(id) {
        if (!alive(id) || !location.pathname.startsWith('/ler/')) return false;
        window.__inkState.lastRecovery = Date.now();
        window.__inkState.lastAction = 'reparo local (revalidar leitor)';
        setStatus('🛠️ Verificando o leitor e recuperando o estado…');
        try {
            const stage = stageRect();
            if (!stage || stage.width < 20 || stage.height < 20) await sleep(700);
            if (!alive(id)) return false;
            try { _cache.ctr = _cache.pg = _cache.pct = null; _cache.t = 0; } catch (e) { }
            await sleep(500);
            if (!alive(id)) return false;
            const fresh = readState();
            if (fresh.b == null && fresh.pg == null && fresh.pct == null) {
                setStatus('⚠️ O leitor ainda não forneceu um estado válido; não alterei a página.');
                return false;
            }
            const ok = await advancePage(fresh, nearEnd(fresh), id);
            if (ok && alive(id)) {
                window.__inkState.lastRecovery = Date.now();
                window.__inkState.lastAction = 'reparo local concluído';
                try { Cltizinha.ev('rec'); Cltizinha.ev('page'); } catch (e) { }
                setStatus('✓ Leitor recuperado; avanço confirmado.');
                return true;
            }
        } catch (e) { logErr('repair-reader-state', e); }
        setStatus('⚠️ Reparo local não confirmou a recuperação; parei sem recarregar o site.');
        return false;
    }

    async function mainLoop() {
        const id = ++runId;
        running = true;
        window.__inkState.running = true; window.__inkState.startedAt = Date.now(); window.__inkState.lastAction = 'início da leitura';
        refreshPanel(); diagPaint(); keepAwake(true); sleepArm(); kaStart();
        // Opcionalmente minimiza o painel ao começar a ler
        if (cfg.autoMin && !cfg.min) {
            cfg.min = true; saveCfg(); applyMin();
        }
        let stuck = 0;
        visited.clear();
        try { Cltizinha.begin(); } catch (e) { }
        try {
            while (alive(id)) {
                if (findEndBtn()) {
                    finish('✓ Fim do capítulo. Leitura pausada; aguardando você.');
                    return;
                }
                if (!cfg.voice && !smoothOff) {
                    const r = await smoothRun(id);
                    if (!alive(id)) break;
                    if (r === 'cont') continue;
                    if (r === 'end') {
                        for (let i = 0; i < 15 && alive(id) && !findEndBtn(); i++) await sleep(200);
                        if (!alive(id)) break;
                        finish('✓ Fim do capítulo. Leitura pausada; aguardando você.');
                        return;
                    }
                }
                const st = readState();
                window.__inkState.page = stateLabel(st);
                window.__inkState.method = cfg.manga ? (cfg.methodM || '') : (cfg.method || '');
                if (cfg.voice) await narrate(st, id);
                else await humanWait(dwellFor(st), st, id);
                if (!alive(id)) break;
                if (findEndBtn()) {
                    finish('✓ Fim do capítulo. Leitura pausada; aguardando você.');
                    return;
                }
                await settle(id);
                if (!alive(id)) break;
                await sleep(rnd(30, 140));
                const before = readState();
                const end = nearEnd(before);
                const ok = await advancePage(before, end, id);
                if (!alive(id)) break;
                if (ok) { try { Cltizinha.ev('page'); if (stuck > 0) Cltizinha.ev('rec'); } catch (e) { } stuck = 0; window.__inkState.lastAction = 'página avançada'; window.__inkState.page = stateLabel(readState()); continue; }
                if (end) {
                    await sleep(900);
                    if (alive(id) && await advancePage(readState(), true, id)) { try { Cltizinha.ev('page'); } catch (e) { } stuck = 0; continue; }
                    if (!alive(id)) break;
                    finish('✓ Fim do capítulo. Leitura pausada; aguardando você.');
                    return;
                }
                // Recuperação gradual ao travar
                stuck++;
                try { Cltizinha.ev('stuck'); } catch (e) { }
                if (cfg.retryStuck !== false) {
                    if (stuck === 2) {
                        // 1ª recuperação: tenta outros métodos do histórico sem esquecer o atual
                        window.__inkState.lastRecovery = Date.now(); window.__inkState.lastAction = 'recuperação (histórico)';
                        setStatus('🔄 Travou — tentando outro gesto…');
                        await sleep(350);
                        if (alive(id) && await advancePage(readState(), false, id)) { try { Cltizinha.ev('rec'); Cltizinha.ev('page'); } catch (e) { } stuck = 0; continue; }
                    } else if (stuck === 3) {
                        // 2ª recuperação: esquece o método aprendido e reaprende
                        window.__inkState.lastRecovery = Date.now(); window.__inkState.lastAction = 'recuperação (reaprender)';
                        setStatus('🔄 Ainda travado — reaprendendo o avanço…');
                        forgetMethod();
                        try { _cache.ctr = _cache.pg = _cache.pct = null; _cache.t = 0; } catch (e) { }
                        await sleep(450);
                        if (alive(id) && await advancePage(readState(), false, id)) { try { Cltizinha.ev('rec'); Cltizinha.ev('page'); } catch (e) { } stuck = 0; continue; }
                    } else if (stuck === 4) {
                        // 3ª recuperação: revalida DOM/contador e tenta uma vez, sem recarregar.
                        if (await repairReaderState(id)) { stuck = 0; continue; }
                    }
                }
                if (stuck >= 5) { finish('Não consegui avançar. Toque em Ler de novo ou mude HQ/Mangá/Vertical.'); return; }
            }
        } catch (e) {
            logErr('mainLoop', e);
            finish('⚠ Erro interno na leitura (veja o console: [Ink])');
        } finally {
            if (id === runId) { try { Cltizinha.end(''); } catch (e) { } running = false; window.__inkState.running = false; refreshPanel(); diagPaint(); keepAwake(false); kaStop(); }
        }
    }

    const finish = msg => { try { Cltizinha.end(msg); } catch (e) { } running = false; window.__inkState.running = false; window.__inkState.lastAction = 'fim da leitura'; runId++; cancelSpeech(); musDuck(false); setStatus(msg); refreshPanel(); diagPaint(); keepAwake(false); kaStop(); };
    const stop = msg => { if (!running) return; try { Cltizinha.end(''); } catch (e) { } running = false; window.__inkState.running = false; window.__inkState.lastAction = 'leitura parada'; runId++; cancelSpeech(); musDuck(false); setStatus(msg || 'Parado.'); refreshPanel(); diagPaint(); keepAwake(false); kaStop(); };

    let wakeLock = null;
    async function keepAwake(on) {
        try {
            if (on) {
                if (!wakeLock && navigator.wakeLock && !document.hidden) {
                    wakeLock = await navigator.wakeLock.request('screen');
                    wakeLock.addEventListener('release', () => { wakeLock = null; });
                }
            } else if (wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
        } catch (e) { wakeLock = null; }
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
        lastSpoken = text;
        for (const p of chunk(applyDict(text))) {
            if (!alive(id)) break;
            await new Promise(res => {
                let done = false, wd = 0;
                const fin = () => { if (done) return; done = true; clearTimeout(wd); res(); };
                const u = mkUtt(p);
                u.onend = fin; u.onerror = fin;
                wd = setTimeout(fin, 3500 + p.length * 140 / (cfg.vrate || 1));
                try { TTS.speak(u); } catch (e) { fin(); }
            });
        }
    }
    const cancelSpeech = () => { try { if (TTS) TTS.cancel(); } catch (e) { } };

    /* ================================================================== *
     * 10. OCR  (a captura de tela depende da extensão/app: window.postMessage inkCap)
     * ================================================================== */
    const OCR = { worker: null, promise: null, lang: '' };
    const ocrBase = () => {
        let b = window.__inkOcrBase || (document.documentElement.dataset && document.documentElement.dataset.inkOcr) || '';
        if (!b) { try { if (chrome && chrome.runtime && chrome.runtime.getURL) b = chrome.runtime.getURL('ocr'); } catch (e) { } }
        return b.replace(/\/$/, '');
    };
    function ocrWorker() {
        const lang = cfg.ocrLang || 'por';
        if (OCR.lang && OCR.lang !== lang) {          // trocou o idioma: descarta o worker antigo
            const old = OCR.worker; OCR.worker = null; OCR.promise = null;
            if (old) { try { old.terminate(); } catch (e) { } }
        }
        if (OCR.worker) return Promise.resolve(OCR.worker);
        if (OCR.promise) return OCR.promise;
        OCR.lang = lang;
        OCR.promise = (async () => {
            if (typeof Tesseract === 'undefined') throw new Error('Tesseract não carregou (precisa da extensão).');
            setStatus('⏳ Carregando OCR…');
            const base = ocrBase();
            const opts = { logger: () => { }, errorHandler: e => console.warn('[Ink-OCR]', e) };
            if (base) { opts.workerPath = base + '/worker.min.js'; opts.corePath = base; opts.langPath = base; opts.gzip = true; }
            const w = await Tesseract.createWorker(lang, 1, opts);
            await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1', user_defined_dpi: '300' });
            OCR.worker = w;
            return w;
        })();
        OCR.promise.catch(() => { OCR.promise = null; OCR.lang = ''; });
        return OCR.promise;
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
            if (/MAX_CAPTURE|quota|per second/i.test(e.message || '')) { await sleep(700); return capture(); }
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
        const img = new Image(); img.src = shot; await img.decode();
        const kx = img.naturalWidth / innerWidth, ky = img.naturalHeight / innerHeight;
        let x0 = 0, y0 = 0, x1 = innerWidth, y1 = innerHeight;
        if (pe) {
            const r = pe.getBoundingClientRect();
            x0 = Math.max(r.left, 0); y0 = Math.max(r.top, 0); x1 = Math.min(r.right, innerWidth); y1 = Math.min(r.bottom, innerHeight);
        }
        const sx = x0 * kx, sy = y0 * ky, sw = (x1 - x0) * kx, sh = (y1 - y0) * ky;
        const sc = Math.min(4, Math.max(2, 2000 / sw));
        const pad = 16;        const c = document.createElement('canvas');
        c.width = Math.round(sw * sc) + pad * 2; c.height = Math.round(sh * sc) + pad * 2;
        const g = c.getContext('2d');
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
        if (meta.on) { meta.on = false; try { Cltizinha.mission('stopped', { done: meta.done, goal: cfg.metaGoal, path: location.pathname }); } catch (e) { } metaPaint(); setStatus('Meta desligada'); return; }
        meta.on = true; meta.done = 0; meta.seen.clear();
        const k = metaKey(readState()); if (k) meta.seen.add(k);
        try { Cltizinha.mission('started', { done: meta.done, goal: cfg.metaGoal, path: location.pathname }); } catch (e) { }
        metaPaint();
        if (!running) mainLoop();
    }
    function metaTick() {
        if (!meta.on || !running) return;
        const k = metaKey(readState());
        if (!k || meta.seen.has(k)) return;
        meta.seen.add(k); meta.done++;
        const completed = meta.done >= cfg.metaGoal;
        try { Cltizinha.mission(completed ? 'completed' : 'progress', { done: meta.done, goal: cfg.metaGoal, path: location.pathname }); } catch (e) { }
        if (completed) { meta.on = false; finish(`✓ Meta cumprida: ${meta.done} págs`); }
        metaPaint();
    }
    setInterval(metaTick, 500);
    function metaPaint() {
        const l = $('ink-meta-lbl');
        if (l) l.textContent = meta.on ? `${meta.done}/${cfg.metaGoal}` : 'Ligar meta';
        const b = $('ink-meta-btn');
        if (b) b.classList.toggle('on', meta.on);
    }

    /* ================================================================== *
     * 12a. COMPARTILHAMENTO E CONTINUIDADE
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
    function trackRead() {
        if (document.hidden || !location.pathname.startsWith('/ler/')) return;
        const label = stateLabel(readState());
        const path = location.pathname + location.search;
        const sig = path + '|' + label;
        if (sig === _lastRec) return;
        _lastRec = sig;
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        cfg.last = { path, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${label}`, t: Date.now() };
        saveCfg(); contPaint();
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
        const page = stateLabel(readState());
        let wt = ''; try { wt = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
        const inp = $('ink-fav-note'), note = inp ? inp.value.trim().slice(0, 80) : '';
        const fav = { path, label: `${(wt || document.title || 'Ink').trim().slice(0, 40)} · ${page}`, note, t: Date.now() };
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

    /* ---- Atalhos de teclado (Alt+Shift+tecla) ---- */
    function hotkeys(e) {
        if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat) return;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
        const f = {
            KeyP: () => $('ink-go') && $('ink-go').click(),
            KeyV: () => toggleVoice(),
            KeyR: () => repeatLine(),
            KeyS: () => favAdd(),
            Period: () => setSpeed(1),
            Comma: () => setSpeed(-1)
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
    // 'manga', 'hq', 'vert' ou null (não dá pra saber agora, ex.: controles escondidos)
    function siteMode() {
        if (!location.pathname.startsWith('/ler/')) return null;
        const btns = $$('button,[role=button],[role=radio],[role=tab]').filter(siteShown);
        // botão de modo vertical / webtoon no site
        const vb = btns.find(b => {
            const t = txt(b), l = siteLabel(b);
            return /^(vertical|webtoon|manhwa)$/i.test(t) || /(modo|leitura)[^|]{0,20}(vertical|webtoon|manhwa)/i.test(l);
        });
        if (vb && siteBtnOn(vb) !== false) return 'vert';
        const mb = btns.find(b => /^[^\p{L}]*mang[aá][^\p{L}]*$/iu.test(txt(b)) || /(modo|leitura|dire[cç][aã]o)[^|]{0,20}mang[aá]/i.test(siteLabel(b)));
        if (mb) { const on = siteBtnOn(mb); return on === false ? 'hq' : 'manga'; }
        // sem botão MANGÁ: só conclui que é HQ se a barra de modos de página estiver na tela
        const zoom = btns.find(b => /ligar\s*bubble\s*zoom/i.test(siteLabel(b)) && !/desligar/i.test(siteLabel(b)));
        const group = zoom && zoom.parentElement, next = group && group.nextElementSibling;
        return next && $$('button', next).filter(siteShown).length >= 2 ? 'hq' : null;
    }
    function setMode(m) {
        const manga = m === 'manga' || m === 'vert';
        const vert = m === 'vert';
        if (cfg.manga === manga && cfg.vert === vert) return;
        cfg.manga = manga;
        cfg.vert = vert;
        saveCfg(); workSave();
        try { OrderBar.sync(); } catch (e) { }
        refreshPanel();
        setStatus(vert ? '↕ Vertical/webtoon ativado' : manga ? '📖 Mangá ativado automaticamente' : '📚 HQ ativado automaticamente');
    }
    // só age quando o site muda, para o botão do painel continuar valendo se você trocar na mão
    function siteTick() {
        if (Prep.on) return;
        const m = siteMode();
        if (!m) { SITE.noBtn = 0; return; }
        // a barra pode aparecer aos poucos: HQ só vale depois de confirmado duas vezes
        if (m === 'hq' && ++SITE.noBtn < 2) return;
        if (m === 'manga' || m === 'vert') SITE.noBtn = 0;
        const sig = location.pathname + '|' + m;
        if (sig === SITE.sig) return;
        SITE.sig = sig;
        setMode(m);
    }


    /* ================================================================== *
     *  BANCO LOCAL DE HQs DA MARVEL
     *  Detecta obras Marvel pelo título/caminho e sugere leitura ocidental
     *  (esquerda→direita). Não baixa nada da internet; só padrões locais.
     * ================================================================== */
    const MarvelDB = (() => {
        // aliases em PT-BR e EN (sem acento, minúsculas após normTitle)
        const SERIES = [
            { id: 'spider-man', label: 'Homem-Aranha', aliases: ['homem aranha', 'spider man', 'spiderman', 'amazing spider man', 'ultimate spider man', 'miles morales', 'spider gwen', 'ghost spider', 'venom', 'carnage', 'simbionte'] },
            { id: 'avengers', label: 'Vingadores', aliases: ['vingadores', 'avengers', 'os vingadores', 'new avengers', 'secret avengers', 'young avengers', 'dark avengers'] },
            { id: 'x-men', label: 'X-Men', aliases: ['x men', 'xmen', 'x force', 'x factor', 'new mutants', 'novos mutantes', 'wolverine', 'logan', 'jean grey', 'ciclope', 'storm', 'tempestade', 'magneto', 'deadpool', 'cable', 'gambit', 'rogue', 'vampira', 'nightcrawler'] },
            { id: 'iron-man', label: 'Homem de Ferro', aliases: ['homem de ferro', 'iron man', 'tony stark', 'war machine', 'maquina de combate'] },
            { id: 'captain-america', label: 'Capitão América', aliases: ['capitao america', 'captain america', 'steve rogers', 'sam wilson', 'falcao', 'falcon', 'winter soldier', 'soldado invernal', 'bucky barnes'] },
            { id: 'thor', label: 'Thor', aliases: ['thor', 'odinson', 'jane foster', 'asgard', 'loki'] },
            { id: 'hulk', label: 'Hulk', aliases: ['hulk', 'bruce banner', 'she hulk', 'mulher hulk', 'immortal hulk'] },
            { id: 'doctor-strange', label: 'Doutor Estranho', aliases: ['doutor estranho', 'doctor strange', 'dr strange', 'sorcerer supreme', 'feiticeiro supremo', 'wong'] },
            { id: 'black-panther', label: 'Pantera Negra', aliases: ['pantera negra', 'black panther', 'tchalla', 'wakanda', 'shuri'] },
            { id: 'guardians', label: 'Guardiões da Galáxia', aliases: ['guardioes da galaxia', 'guardians of the galaxy', 'star lord', 'senhor das estrelas', 'gamora', 'drax', 'rocket raccoon', 'groot', 'nebula'] },
            { id: 'daredevil', label: 'Demolidor', aliases: ['demolidor', 'daredevil', 'matt murdock', 'elektra', 'punisher', 'justiceiro', 'jessica jones', 'luke cage', 'iron fist', 'punho de ferro', 'defenders', 'defensores'] },
            { id: 'fantastic-four', label: 'Quarteto Fantástico', aliases: ['quarteto fantastico', 'fantastic four', 'reed richards', 'sue storm', 'johnny storm', 'ben grimm', 'coisa', 'the thing', 'sr fantastico', 'tocha humana', 'mulher invisivel'] },
            { id: 'captain-marvel', label: 'Capitã Marvel', aliases: ['capita marvel', 'captain marvel', 'carol danvers', 'ms marvel', 'kamala khan', 'monica rambeau'] },
            { id: 'ant-man', label: 'Homem-Formiga', aliases: ['homem formiga', 'ant man', 'scott lang', 'hank pym', 'vespa', 'wasp', 'hope van dyne'] },
            { id: 'scarlet-witch', label: 'Feiticeira Escarlate', aliases: ['feiticeira escarlate', 'scarlet witch', 'wanda maximoff', 'visao', 'vision', 'quicksilver', 'mercurio'] },
            { id: 'black-widow', label: 'Viúva Negra', aliases: ['viuva negra', 'black widow', 'natasha romanoff', 'yelena belova', 'hawkeye', 'gaviao arqueiro', 'clint barton', 'kate bishop'] },
            { id: 'moon-knight', label: 'Cavaleiro da Lua', aliases: ['cavaleiro da lua', 'moon knight', 'marc spector', 'steven grant'] },
            { id: 'blade', label: 'Blade', aliases: ['blade', 'cacador de vampiros', 'morbius'] },
            { id: 'ghost-rider', label: 'Motoqueiro Fantasma', aliases: ['motoqueiro fantasma', 'ghost rider', 'johnny blaze', 'robbie reyes'] },
            { id: 'silver-surfer', label: 'Surfista Prateado', aliases: ['surfista prateado', 'silver surfer', 'galactus', 'thanos', 'eternals', 'eternos'] },
            { id: 'secret-wars', label: 'Guerras Secretas', aliases: [
                'guerras secretas', 'guerra secreta', 'secret wars', 'secret war',
                'guerras secretas 2015', 'secret wars 2015', 'secret wars 1984', 'guerras secretas 1984',
                'battleworld', 'mundo de batalha', 'mundo batalha',
                'beyonder', 'doutor destroi', 'doctor doom', 'god emperor doom',
                'time runs out', 'o tempo esgota', 'incursion', 'incursoes',
                'house of m', 'casa de m', 'dinastia m',
                'civil war', 'guerra civil', 'guerra civil marvel',
                'infinity gauntlet', 'joias do infinito', 'manopla do infinito', 'infinity war', 'guerra infinita',
                'aniquilacao', 'annihilation', 'annihilation conquest',
                'age of apocalypse', 'era do apocalipse', 'dias de um futuro esquecido', 'days of future past',
                'dark phoenix', 'fenix negra', 'fenix sombria',
                'king in black', 'rei em preto', 'empyre', 'empire',
                'absolute carnage', 'carnificina absoluta', 'spider verse', 'aranhaverso', 'spidergeddon'
            ] },
            { id: 'marvel-geral', label: 'Marvel', aliases: ['marvel', 'marvel comics', 'universo marvel', 'terra 616', 'earth 616', 'mcu', 'what if'] }
        ];
        const compiled = SERIES.map(s => ({
            id: s.id,
            label: s.label,
            rx: new RegExp('\\b(?:' + s.aliases.map(a => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]+')).join('|') + ')\\b', 'i')
        }));

        function norm(value) {
            let v = String(value || '');
            try { v = decodeURIComponent(v); } catch (e) { }
            return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[-_./]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
        }

        function gatherText() {
            const parts = [location.pathname, document.title || ''];
            try { parts.push(sessionStorage.getItem('ink_work_title') || ''); } catch (e) { }
            try { parts.push(sessionStorage.getItem('ink_work') || ''); } catch (e) { }
            if (location.pathname.startsWith('/ler/')) {
                for (const el of $$('h1,h2,[data-title]').slice(0, 8)) {
                    if (!el || el.closest('#ink-panel,#ink-news,nav,footer,aside')) continue;
                    const t = txt(el);
                    if (t && t.length <= 120) parts.push(t);
                }
            }
            return norm(parts.join(' | '));
        }

        let cacheKey = '', cacheAt = 0, cacheHit = null;
        function match(force = false) {
            const blob = gatherText();
            const now = Date.now();
            if (!force && blob === cacheKey && now - cacheAt < 1200) return cacheHit;
            cacheKey = blob; cacheAt = now;
            // Ordem: séries específicas antes do "marvel" genérico
            for (const s of compiled) {
                if (s.rx.test(blob)) {
                    cacheHit = { id: s.id, label: s.label, publisher: 'Marvel' };
                    return cacheHit;
                }
            }
            cacheHit = null;
            return null;
        }

        function isMarvel() { return !!match(); }

        function info() {
            const m = match();
            if (!m) return 'Nenhuma HQ da Marvel reconhecida nesta página.';
            return 'HQ Marvel detectada: ' + m.label + ' (leitura ocidental sugerida: esquerda → direita).';
        }

        function list(q) {
            const n = norm(q || '');
            const rows = n
                ? SERIES.filter(s => norm(s.label + ' ' + s.aliases.join(' ')).includes(n) || s.id.includes(n))
                : SERIES.filter(s => s.id !== 'marvel-geral');
            return rows.slice(0, 40).map(s => s.label + ' — ' + s.aliases.slice(0, 4).join(', '));
        }

        return { match, isMarvel, info, list, SERIES };
    })();
    try { window.__inkMarvel = MarvelDB; } catch (e) { }

    /* ================================================================== *
     *  BANCO LOCAL DE HQs BRASILEIRAS
     *  Leitura ocidental (E→D, C→B). TMJ tem modo próprio e tem prioridade.
     * ================================================================== */
    const BrasilDB = (() => {
        const SERIES = [
            { id: 'turma-monica', label: 'Turma da Mônica', aliases: [
                'turma da monica', 'monica', 'cebolinha', 'cascao', 'magali', 'chico bento',
                'bidu', 'mingau', 'penadinho', 'louco', 'xaveco', 'dorinha', 'franjinha',
                'sansao', 'parque da monica', 'mauricio de sousa', 'msp'
            ] },
            { id: 'menino-maluquinho', label: 'Menino Maluquinho', aliases: ['menino maluquinho', 'maluquinho', 'ziraldo'] },
            { id: 'capitao-cueca', label: 'Capitão Cueca', aliases: ['capitao cueca', 'captain underpants'] },
            { id: 'piteco', label: 'Piteco', aliases: ['piteco', 'horacio', 'astronauta'] },
            { id: 'graphic-br', label: 'Graphic novel BR', aliases: [
                'quadrinhos brasileiros', 'hq brasileira', 'hq brasil', 'comics brasil',
                'panini brasil', 'editora abril', 'gibis', 'gibi'
            ] },
            { id: 'brasil-geral', label: 'HQ brasileira', aliases: ['hq nacional', 'quadrinho nacional', 'revista em quadrinhos'] }
        ];
        const compiled = SERIES.map(s => ({
            id: s.id,
            label: s.label,
            rx: new RegExp('\\b(?:' + s.aliases.map(a => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]+')).join('|') + ')\\b', 'i')
        }));
        function norm(value) {
            let v = String(value || '');
            try { v = decodeURIComponent(v); } catch (e) { }
            return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[-_./]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
        }
        function gatherText() {
            const parts = [location.pathname, document.title || ''];
            try { parts.push(sessionStorage.getItem('ink_work_title') || ''); } catch (e) { }
            try { parts.push(sessionStorage.getItem('ink_work') || ''); } catch (e) { }
            if (location.pathname.startsWith('/ler/')) {
                for (const el of $$('h1,h2,[data-title]').slice(0, 8)) {
                    if (!el || el.closest('#ink-panel,#ink-news,nav,footer,aside')) continue;
                    const t = txt(el);
                    if (t && t.length <= 120) parts.push(t);
                }
            }
            return norm(parts.join(' | '));
        }
        let cacheKey = '', cacheAt = 0, cacheHit = null;
        function match(force = false) {
            const blob = gatherText();
            const now = Date.now();
            if (!force && blob === cacheKey && now - cacheAt < 1200) return cacheHit;
            cacheKey = blob; cacheAt = now;
            for (const s of compiled) {
                if (s.rx.test(blob)) {
                    cacheHit = { id: s.id, label: s.label, publisher: 'Brasil' };
                    return cacheHit;
                }
            }
            cacheHit = null;
            return null;
        }
        function isBrasil() {
            // TMJ usa o modo exclusivo; não classifica como HQ BR genérica aqui.
            try { if (typeof BubbleSorter !== 'undefined' && BubbleSorter.isTMJWork && BubbleSorter.isTMJWork()) return false; } catch (e) { }
            return !!match();
        }
        function info() {
            const m = match();
            if (!m) return 'Nenhuma HQ brasileira reconhecida nesta página.';
            return 'HQ brasileira: ' + m.label + ' (ordem ocidental esquerda → direita).';
        }
        function list(q) {
            const n = norm(q || '');
            const rows = n
                ? SERIES.filter(s => norm(s.label + ' ' + s.aliases.join(' ')).includes(n) || s.id.includes(n))
                : SERIES.filter(s => s.id !== 'brasil-geral');
            return rows.slice(0, 40).map(s => s.label + ' — ' + s.aliases.slice(0, 4).join(', '));
        }
        return { match, isBrasil, info, list, SERIES };
    })();
    try { window.__inkBrasil = BrasilDB; } catch (e) { }


    /* ---- Por obra ---- */
    const WORK = { path: '', key: '' };
    function applyWork(k) {
        if (!cfg.perWork || !k) return;
        const w = cfg.works[k]; if (!w) return;
        if (w.speed) cfg.speed = w.speed;
        if (typeof w.manga === 'boolean' && w.manga !== cfg.manga) { cfg.manga = w.manga; try { OrderBar.sync(); } catch (e) { } }
        if (typeof w.vert === 'boolean') cfg.vert = !!w.vert;
        saveCfg(); refreshPanel();
    }
    // Detecta mangá / webtoon pelo caminho ou título da obra
    const RX_MANGA = /\b(mang[aá]|manhwa|manhua|webtoon|webtoons|seinen|shoujo|shounen|josei)\b/i;
    const RX_VERT = /\b(manhwa|manhua|webtoon|webtoons|vertical)\b/i;
    function detectWorkKind() {
        let blob = location.pathname + ' ';
        try { blob += (sessionStorage.getItem('ink_work_title') || '') + ' '; } catch (e) { }
        blob += (document.title || '');
        const marvel = MarvelDB.match();
        const brasil = (!marvel && typeof BrasilDB !== 'undefined') ? BrasilDB.match() : null;
        return {
            manga: !marvel && !brasil && RX_MANGA.test(blob),
            vert: !marvel && !brasil && RX_VERT.test(blob),
            marvel: marvel,
            brasil: brasil
        };
    }
    function workTick() {
        if (location.pathname === WORK.path) {
            const tmjRow = $('ink-tmj-row');
            if (tmjRow) tmjRow.hidden = !BubbleSorter.isTMJWork();
            const marvelRow = $('ink-marvel-row');
            if (marvelRow) marvelRow.hidden = !(BubbleSorter.isMarvelWork && BubbleSorter.isMarvelWork());
            const brasilRow = $('ink-brasil-row');
            if (brasilRow) brasilRow.hidden = !(BubbleSorter.isBrasilWork && BubbleSorter.isBrasilWork());
            return;
        }
        WORK.path = location.pathname;
        if (!location.pathname.startsWith('/ler/')) {
            const heading = document.querySelector('h1,h2');
            const candidate = ((heading && txt(heading)) || document.title || '').trim();
            const normalized = candidate.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-_]+/g, ' ').toLowerCase();
            const isTMJTitle = /turma\s+da\s+monica\s+jovem/.test(normalized) || /turma[-_]da[-_]monica[-_]jovem/i.test(location.pathname);
            if (RX_OBRA.test(location.pathname) || isTMJTitle) {
                try {
                    sessionStorage.setItem('ink_work', location.pathname);
                    sessionStorage.setItem('ink_work_title', candidate.slice(0, 100));
                } catch (e) { }
            }
        }
        refreshPanel();
        const k = workKey();
        if (k !== WORK.key) {
            WORK.key = k;
            applyWork(k);
            // se ainda não há preferência salva desta obra, tenta detectar
            if (cfg.perWork && k && !cfg.works[k]) {
                const d = detectWorkKind();
                if (d.marvel) {
                    cfg.manga = false; cfg.vert = false;
                    workSave(); refreshPanel();
                    setStatus('🦸 Marvel: ' + d.marvel.label + ' · HQ (esquerda→direita)');
                } else if (d.brasil) {
                    cfg.manga = false; cfg.vert = false;
                    workSave(); refreshPanel();
                    setStatus('🇧🇷 HQ BR: ' + d.brasil.label + ' · ordem esquerda→direita');
                } else if (d.vert) { cfg.vert = true; cfg.manga = true; workSave(); refreshPanel(); setStatus('↕ Webtoon/manhwa detectado'); }
                else if (d.manga) { cfg.manga = true; cfg.vert = false; workSave(); refreshPanel(); setStatus('📖 Mangá detectado'); }
            }
        }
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
            if (st) st.textContent = '😴 Apagando o som…';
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
        st.textContent = parts.length ? '😴 Restam ' + parts.join(' · ') : '';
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
        set('seekforward', () => setSpeed(1));
        set('seekbackward', () => setSpeed(-1));
    }

    /* ---- Estatísticas e sequência ---- */
    const STAT = { seen: new Set(), n: 0 };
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
        // Ontem
        const y = new Date(); y.setDate(y.getDate() - 1);
        const yest = D[dkey(y)] || { pages: 0, secs: 0 };
        // Últimos 7 dias
        let weekPages = 0, weekSecs = 0;
        for (let i = 0; i < 7; i++) {
            const d = new Date(); d.setDate(d.getDate() - i);
            const day = D[dkey(d)] || {};
            weekPages += day.pages || 0;
            weekSecs += day.secs || 0;
        }
        // Média por página (só se houver páginas)
        const avgToday = t.pages > 0 ? Math.round(t.secs / t.pages) : 0;
        const avgAll = tp > 0 ? Math.round(ts / tp) : 0;
        box.textContent = '';
        const add = s => { const d = document.createElement('div'); d.textContent = s; box.appendChild(d); };
        add(`Hoje: ${t.pages} págs · ${fmtT(t.secs)}${avgToday ? ' · ~' + avgToday + 's/pág' : ''}`);
        add(`Ontem: ${yest.pages} págs · ${fmtT(yest.secs)}`);
        add(`7 dias: ${weekPages} págs · ${fmtT(weekSecs)}`);
        add(`Total: ${tp} págs · ${fmtT(ts)}${avgAll ? ' · ~' + avgAll + 's/pág' : ''}`);
        add(`🔥 Sequência: ${sr} dia${sr === 1 ? '' : 's'}`);
        const vals = [];
        for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); vals.push((D[dkey(d)] || {}).secs || 0); }
        const mx = Math.max(60, ...vals);
        const bars = document.createElement('div'); bars.className = 'ia-bars';
        vals.forEach(v => { const s = document.createElement('span'); s.style.height = Math.max(6, Math.round(v / mx * 100)) + '%'; s.title = fmtT(v); bars.appendChild(s); });
        box.appendChild(bars);
    }
    function diagSnapshot() {
        let st = {};
        try { st = readState() || {}; } catch (e) { }
        const method = cfg.manga ? cfg.methodM : cfg.method;
        let history = [];
        try { history = (window.__inkState.methodHistory || []).slice(0, 4); } catch (e) { }
        return {
            version: VERSION,
            running: !!running,
            status: String(window.__inkState.status || '').slice(0, 180),
            page: stateLabel(st),
            path: location.pathname,
            mode: cfg.vert ? 'Vertical' : (cfg.manga ? 'Mangá' : 'HQ'),
            method: method || 'Ainda não aprendido',
            methodHistory: history,
            performance: isPerf() ? 'Leve' : 'Normal',
            safeMode: !!SAFE,
            hidden: !!document.hidden,
            minimized: !!cfg.min,
            errors: ERRS.length,
            lastError: ERRS.length ? ERRS[ERRS.length - 1].msg : 'Nenhum',
            lastErrorWhere: ERRS.length ? ERRS[ERRS.length - 1].onde : '',
            lastRecovery: window.__inkState.lastRecovery ? new Date(window.__inkState.lastRecovery).toLocaleTimeString() : 'Nenhuma',
            lastAction: window.__inkState.lastAction || 'Nenhuma',
            prepOn: !!(typeof Prep !== 'undefined' && Prep.on)
        };
    }
    function diagPaint() {
        const box = $('ink-diag'); if (!box) return;
        const d = diagSnapshot();
        const hist = d.methodHistory && d.methodHistory.length ? d.methodHistory.join(' → ') : '—';
        const lines = [
            `${d.running ? '▶ Leitura ativa' : '⏸ Leitura parada'} · ${d.mode}${d.prepOn ? ' · Preparo ativo' : ''}`,
            `Página: ${d.page}`,
            `Método atual: ${d.method}`,
            `Histórico de gestos: ${hist}`,
            `Desempenho: ${d.performance} · Minimizado: ${d.minimized ? 'sim' : 'não'} · Aba oculta: ${d.hidden ? 'sim' : 'não'}`,
            d.safeMode ? '⚠ Modo seguro ativo (30 min)' : '',
            `Erros registrados: ${d.errors}`,
            `Última ação: ${d.lastAction}`,
            `Última recuperação: ${d.lastRecovery}`,
            `Status: ${d.status || 'Sem mensagens'}`,
            d.errors ? `Último erro (${d.lastErrorWhere}): ${d.lastError}` : ''
        ].filter(Boolean);
        box.textContent = lines.join('\n');
        box.style.whiteSpace = 'pre-line';
    }
    async function copyDiagnostics() {
        const d = diagSnapshot();
        const payload = { app: 'Ink Leitor', ...d, userAgent: navigator.userAgent, errors: ERRS.slice(-10).map(e => ({ onde: e.onde, msg: e.msg, hora: new Date(e.t).toISOString() })) };
        const ok = await copyText(JSON.stringify(payload, null, 2));
        setStatus(ok ? '📋 Diagnóstico copiado. Envie para analisar o problema.' : '⚠ Não consegui copiar o diagnóstico');
    }
    function statTick() {
        STAT.n++;
        if (running && !paused()) {
            const t = dayOf(dkey()); t.secs++;
            const k = metaKey(readState());
            if (k && !STAT.seen.has(k)) { STAT.seen.add(k); if (STAT.seen.size > 1) t.pages++; }
            if (STAT.n % 5 === 0) mediaMeta();
        }
        if (running && STAT.n % 10 === 0) { pruneStats(); saveCfg(); }
        if (running && cfg.tab === 'more' && !cfg.min && !document.hidden && STAT.n % 3 === 0) statsPaint();
    }
    setInterval(statTick, 1000);

    /* ---- Backup das configurações ---- */
    async function backupExport() {
        const ta = $('ink-bk'); if (!ta) return;
        const text = JSON.stringify({ app: 'ink-leitor', v: VERSION, cfg, music: MUS.list });
        ta.value = text;
        const ok = await copyText(text);
        if (nativeApp()) { try { window.InkNative.share(text); } catch (e) { } }
        else if (!ok) {
            try {
                const u = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                const a = document.createElement('a'); a.href = u; a.download = 'ink-backup.json';
                document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
            } catch (e) { }
        }
        setStatus(ok ? '💾 Backup copiado! Cole em um lugar seguro.' : '💾 Backup gerado na caixa acima.');
    }
    function backupImport() {
        const ta = $('ink-bk'); if (!ta) return;
        try {
            const j = JSON.parse(ta.value.trim());
            if (!j || j.app !== 'ink-leitor' || !j.cfg || typeof j.cfg !== 'object') throw new Error('não parece um backup do Ink');
            Object.assign(cfg, DEFAULTS, j.cfg);
            if (!cfg.works || typeof cfg.works !== 'object') cfg.works = {};
            if (!cfg.stats || !cfg.stats.days) cfg.stats = { days: {} };
            if (Array.isArray(j.music)) { try { localStorage.setItem('ink_music_list', JSON.stringify(j.music)); } catch (e) { } }
            try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { }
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
    const UPD_META_URL = 'https://raw.githubusercontent.com/lucateli/ink-atualizacoes/main/version.json';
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
    let updDownloadUrl = '';
    function downloadNew() {
        const old = $('ink-update-download');
        if (old) old.remove();
        if (updDownloadUrl) { try { URL.revokeObjectURL(updDownloadUrl); } catch (_) { } }
        updDownloadUrl = URL.createObjectURL(new Blob([UPD.text], { type: 'text/javascript' }));
        const a = document.createElement('a');
        a.id = 'ink-update-download';
        a.className = 'ia-chip';
        a.href = updDownloadUrl;
        a.download = 'content.js';
        a.textContent = '⬇ Baixar content.js atualizado';
        a.setAttribute('aria-label', 'Baixar o arquivo atualizado do Ink Leitor');
        a.style.display = 'inline-flex';
        a.style.margin = '8px 0';
        a.style.textDecoration = 'none';
        a.addEventListener('click', () => {
            setStatus('⬇ Download solicitado. Depois, atualize o userscript no gerenciador e recarregue o Ink.');
            setTimeout(() => {
                if (a.isConnected) a.remove();
                if (updDownloadUrl) { try { URL.revokeObjectURL(updDownloadUrl); } catch (_) { } updDownloadUrl = ''; }
            }, 60000);
        }, { once: true });
        const status = $('ink-status');
        if (status && status.parentNode) status.insertAdjacentElement('afterend', a);
        else (document.body || document.documentElement).appendChild(a);
        setStatus('⚠ A extensão não confirmou a instalação automática. Use o botão de download abaixo; o navegador exige confirmação manual neste modo.');
        return { ok: false, downloadReady: true };
    }
    async function applyUpdate() {
        setStatus('⏳ Solicitando atualização à extensão…');
        const old = $('ink-update-download');
        if (old) old.remove();
        try {
            const r = await extSync();
            if (r && r.ok) {
                const message = r.src === 'app' ? '✓ Atualizado! Recarregando…' : `✓ Atualizado (${r.src}). Aperte F5 para aplicar.`;
                setStatus(message);
                return { ok: true, src: r.src || 'extensao' };
            }
            if (UPD.text && !window.InkNative) return downloadNew();
            const message = '⚠ A extensão respondeu, mas não confirmou a instalação. Verifique as permissões de scripts de usuário.';
            setStatus(message);
            return { ok: false, error: message };
        } catch (e) {
            if (UPD.text && !window.InkNative) return downloadNew();
            const message = '⚠ Não foi possível falar com a extensão: ' + (e.message || e);
            setStatus(message);
            return { ok: false, error: message };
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

            // Consulta primeiro um manifesto minúsculo. Só baixa os ~500 KB do
            // content.js quando existe uma versão realmente nova (ou no fallback).
            let remoteVersion = '';
            try {
                const meta = await fetch(UPD_META_URL + '?t=' + Date.now(), { cache: 'no-store' });
                if (meta.ok) {
                    const data = await meta.json();
                    if (data && /^\d+\.\d+\.\d+$/.test(String(data.version || ''))) {
                        remoteVersion = String(data.version);
                    }
                }
            } catch (_) { /* fallback seguro para o arquivo completo abaixo */ }

            if (remoteVersion && !vGt(remoteVersion, VERSION)) {
                UPD.ver = remoteVersion;
                UPD.text = '';
                UPD.log = null;
                hideUpd();
                newsDot();
                if ($('ink-news')) renderNews();
                if (manual) setStatus(`✓ Já está na versão mais recente (${VERSION})`);
                return;
            }

            const r = await fetch(UPD_URL + '?t=' + Date.now(), { cache: 'no-store' });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const t = await r.text();
            if (!validScript(t)) throw new Error('arquivo do GitHub incompleto/cortado, não vou atualizar');
            // Ancora a declaração real: evita capturar o exemplo const VERSION dentro do comentário inicial.
            const m = /^    const VERSION = '([\d.]+)';\s*$/m.exec(t);
            if (!m) throw new Error('versão não encontrada no arquivo');
            // O content.js completo e validado é a fonte definitiva. O manifesto pode chegar por cache em outro instante; não bloqueie a verificação por divergência temporária.
            UPD.text = t; UPD.ver = m[1]; UPD.log = parseCL(t);
            newsDot(); if ($('ink-news')) renderNews();
            if (vGt(m[1], VERSION)) {
                if (manual || cfg.updSkip !== m[1]) showUpd();
                if (cfg.notifyUpdates && cfg.notifyEnabled) InkNotifications.show('Atualização disponível', 'A versão ' + m[1] + ' está disponível.', 'info', 'update');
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
        { "v": "5.0.0", "d": "2026-12-10", "t": ["Versão sem IA/Cltizinha: painel e chat de IA removidos", "Mantém leitura automática, OCR, voz, música, ordenador de bolhas (HQ, Marvel, BR, TMJ), preparo e reparo", "Botão Reparar bolhas desta página sem depender da Cltizinha"] },
        { "v": "4.52.51", "d": "2026-12-10", "t": ["HQ brasileiras: banco local (Turma da Mônica, etc.) e função orderBrasilBoxes", "Botão Auto HQ BR no painel e no organizador de bolhas", "Preparo de capítulo e detecção automática em ordem ocidental E→D", "TMJ continua com prioridade sobre HQ BR genérica"] },
        { "v": "4.52.50", "d": "2026-12-10", "t": ["Função orderMarvelBoxes: lógica dedicada de quadrinhos Marvel (faixas C→B, balões E→D, empilhados na coluna)", "Modo 'marvel' no ordenador, preparo e prévia", "Teste de estabilidade próprio para páginas Marvel"] },
        { "v": "4.52.49", "d": "2026-12-10", "t": ["Botão visível no painel: Auto Marvel · capítulo inteiro (vermelho)", "Aparece na aba Ler quando a obra Marvel é reconhecida", "Prepara e salva todas as páginas em ordem ocidental"] },
        { "v": "4.52.48", "d": "2026-12-10", "t": ["Ordenador de bolhas aprende HQs da Marvel: força ordem ocidental (E→D)", "Botão Auto Marvel no organizador quando a obra é reconhecida", "Preparo de capítulo não usa ordem de mangá em páginas Marvel", "Grade de balões Marvel com agrupamento um pouco mais rígido"] },
        { "v": "4.52.47", "d": "2026-12-10", "t": ["Banco Marvel: Guerras Secretas / Secret Wars e eventos (Guerra Civil, Infinity, Aranhaverso, Casa de M, etc.)"] },
        { "v": "4.52.46", "d": "2026-12-10", "t": ["Banco local de HQs da Marvel (séries e aliases PT/EN)", "Detecta Marvel no título/caminho e sugere leitura ocidental (esquerda→direita)", "Comandos locais: marvel e lista marvel na Cltizinha"] },
        { "v": "4.52.45", "d": "2026-12-10", "t": ["Modo bolha: arraste mais confiável (mira na miniatura, sobressinal progressivo e mais tentativas)", "Reordenação evita trabalho desnecessário e recupera melhor quando um arraste pula posições", "Detecção de balões empilhados e de colunas de HQ um pouco mais sensível", "Feedback de confiança (%) ao concluir Auto HQ / Mangá / TMJ"] },
        { "v": "4.52.44", "d": "2026-12-10", "t": ["Auto HQ: nova separação de faixas e quadros pelo centro dos balões, tolerando balões sobrepostos ou em alturas próximas", "Restaura a proteção de ambiguidade e mostra o botão Aplicar esta ordem quando houver dúvida", "O preparo automático não salva sozinho páginas de HQ em que a ordem depende de deduzir quadros", "Corrige o chat da Cltizinha, que não exibia respostas nem os diagnósticos"] },
        { "v": "4.52.37", "d": "2026-12-10", "t": ["Verificação de atualização não trava quando o manifesto e o arquivo completo chegam com versões diferentes por cache; usa a versão do script íntegro como referência"] },
        { "v": "4.52.36", "d": "2026-12-10", "t": ["Prévia: números azuis no formato atual→novo, sem ficar um em cima do outro, acompanhando rolagem e tamanho da janela", "Diagnóstico do Auto HQ aparece mesmo quando os números da página não são encontrados e pode ser recolhido", "Prévia usa o modo HQ/Mangá atual e avisa quando outra arrumação está em andamento"] },
        { "v": "4.52.23", "d": "2026-12-09", "t": ["Tenta recarregar imagens com CORS anônimo antes do processamento no Canvas", "Explica quando o servidor da imagem bloqueia o acesso do Canvas"] },
        { "v": "4.52.20", "d": "2026-12-09", "t": ["Corrige o retorno do botão Atualizar: não informa sucesso sem confirmação da extensão", "Se a extensão não responder, apresenta um link de download clicável pelo usuário, sem clique automático bloqueável pelo Edge", "O relatório de diagnóstico inclui status recente e erros JavaScript locais", "Preserva a ordem de leitura de mangás/HQs, o progresso e a parada no fim do capítulo"] },
        { "v": "4.52.19", "d": "2026-12-09", "t": ["Remove exemplo antigo de versão que confundia verificadores desatualizados", "Mantém a comparação ancorada à declaração real no atualizador","Corrige a verificação de versão para ler a declaração real e não o exemplo no comentário inicial","Melhora a ordenação de balões no modo Mangá com agrupamento por faixas", "Compara variações geométricas e bloqueia movimentação quando a ordem é ambígua", "Mantém a leitura japonesa da direita para a esquerda e a HQ ocidental da esquerda para a direita"] },
        { "v": "4.52.15", "d": "2026-12-09", "t": ["Verificação de atualização consulta primeiro um manifesto JSON pequeno", "Só baixa o content.js completo quando há uma versão nova", "Fallback para o método antigo se o manifesto estiver indisponível; instalação continua manual"] },
        { "v": "4.52.14", "d": "2026-12-09", "t": ["Upscale aplica a imagem ampliada diretamente no leitor, no Bubble Zoom", "Remove o download de PNG e permite restaurar a imagem original", "Processamento local no navegador, com limites de resolução e aviso de CORS"] },
        { "v": "4.52.43", "d": "2026-12-10", "t": ["Adiciona diagnóstico da rede principal com métricas de previsões feitas antes das sessões", "Mostra matriz de acertos e erros, equilíbrio entre classes, Brier e comparação com a linha de base", "Preserva treinamento, memória local, Auto HQ, TMJ, Auto Mangá e leitura automática"] },
        { "v": "4.52.41", "d": "2026-12-10", "t": ["Adiciona botão para consultar o aprendizado de Auto HQ diretamente no chat da Cltizinha", "Mostra experiências observadas, confirmadas, ordem correta, reordenações, ambiguidades e falhas", "Consulta local sem alterar a ordenação nem enviar dados ao servidor"] },
        { "v": "4.52.40", "d": "2026-12-10", "t": ["Cltizinha registra experiências verificadas do Auto HQ", "Distingue ordem já correta, reorganização confirmada, ambiguidade e falha", "Comando local ordem HQ consulta o aprendizado; algoritmo de ordenação preservado"] },
        { "v": "4.52.12", "d": "2026-12-09", "t": ["Chat contextualiza respostas com objetivos ativos e planos anteriores", "Aprendizados são priorizados por relevância e evidências", "Memórias, objetivos e planos são tratados como contexto, não como instruções"] },
        { "v": "4.52.11", "d": "2026-12-09", "t": ["Corrige o escopo do modo código no chat da Cltizinha", "Expõe o estado do modo código por método interno seguro", "Mantém comandos CLT e recursos de leitura sem alterações"] },
        { "v": "4.52.10", "d": "2026-12-09", "t": ["Conversa por texto com histórico persistente da Cltizinha", "Mensagens em balões; Enter envia e Shift+Enter cria nova linha", "Recupera as últimas mensagens da sessão ao reabrir o painel"] },
        { "v": "4.52.9", "d": "2026-12-09", "t": ["Sistema de notificações visuais para atualizações, erros e eventos de conexão", "Preferências configuráveis no painel Mais, com teste de notificação", "Notificações do sistema opcionais, sem solicitar permissão automaticamente"] },
        { "v": "4.52.8", "d": "2026-12-09", "t": ["Estado resiliente com cópias em memória, sessionStorage e localStorage", "Recupera automaticamente a cópia válida mais recente quando um armazenamento falha", "Migração transparente das configurações antigas preservando as preferências"] },
        { "v": "4.52.7", "d": "2026-12-09", "t": ["Nova aba exclusiva Laboratório de Autocodificação", "Escolha entre content.js e Worker Cloudflare e acompanhe o Pull Request criado", "Confirmação antes de preparar; continua sem merge automático nem deploy"] },
        { "v": "4.52.4", "d": "2026-12-08", "t": ["Executor supervisionado da Cltizinha prepara alterações em branch e abre Pull Request em rascunho", "Publicação na main exige UPAR; deploy do Worker exige SS"] },
        { "v": "4.52.1", "d": "2026-12-08", "t": ["Aprovar um pensamento inicia o desenvolvimento de um plano", "Permite registrar resultado verificado como aprendizado permanente", "Publicação e implantação continuam exigindo autorização separada"] },
        { "v": "4.51.9", "d": "2026-12-08", "t": ["Aviso visível quando o modo seguro é ativado", "Botão no painel permite desativar o modo seguro manualmente e recarregar para restaurar os recursos"] },
        { "v": "4.51.8", "d": "2026-12-09", "t": ["Mostra o detalhe técnico seguro quando a geração de pensamentos falha", "Mascara padrões comuns de tokens e segredos no diagnóstico"] },
        { "v": "4.51.7", "d": "2026-12-08", "t": ["Corrige a troca para a aba Pensamentos usando referência local da função de carregamento", "Atualização de versão para que o atualizador reconheça e ofereça a correção publicada no GitHub"] },
        { "v": "4.48.0", "d": "2026-12-08", "t": ["Análise contextual do formato da obra e da provável direção de leitura", "Avalia proporções das imagens, páginas duplas, tiras verticais e formatos mistos", "Relatório explica evidências e níveis de confiança sem tratar suspeitas como defeitos"] },
        { "v": "4.47.0", "d": "2026-12-08", "t": ["Botão da Cltizinha percorre o capítulo página por página", "Reinicia do começo e retorna à primeira página ao terminar", "Mantém diagnóstico de imagens e reparo automático"] },
        { "v": "4.46.0", "d": "2026-12-08", "t": ["Deixa um único botão de reparo da Cltizinha no painel", "Remove os botões Preparar capítulo e Recuperar leitura da interface", "Mantém o preparo automático, o reparo automático e o Bubble Zoom"] },
        { "v": "4.45.0", "d": "2026-12-08", "t": ["Remove o botão manual antigo de reparo de mangás/HQs: o Bubble Zoom e o reparo automático já são executados pela Cltizinha"] },
        { "v": "4.44.0", "d": "2026-12-08", "t": ["Bubble Zoom é ativado automaticamente ao abrir um capítulo", "Reparo automático dos balões na página atual e a cada mudança de página, sem varrer o capítulo inteiro", "Coordenação entre guias: só executa quando há uma única guia do Ink aberta; pausa se outra guia aparecer e retoma quando restar uma", "A rotina continua elegível em segundo plano, respeitando a limitação de suspensão de abas do navegador"] },
        { "v": "4.43.0", "d": "2026-12-08", "t": ["Base de conhecimento sobre mangá, manhwa, manhua, webtoon, Turma da Mônica Jovem e HQ ocidental", "Orienta direção de leitura, quadros, balões, páginas duplas, rolagem vertical e onomatopeias sem tratar convenções como regras absolutas", "Inclui o conhecimento no diagnóstico manual e evita inferir páginas ausentes sem evidência"] },
        { "v": "4.42.0", "d": "2026-12-08", "t": ["Reorganização manual de páginas do capítulo quando há numeração explícita, única e uma lista isolada de imagens", "Mostra prévia e pede confirmação antes de mudar a ordem", "Não tenta adivinhar a sequência, não remove nem cria páginas; se a estrutura não for segura, apenas informa"] },
        { "v": "4.41.0", "d": "2026-12-08", "t": ["Detecção de avanço mais rigorosa: só confirma quando o contador de página/balão realmente aumenta", "Sem contador, exige mudança de conteúdo visível ou rolagem relevante estável por várias leituras", "Ignora animações CSS isoladas e não registra avanço quando não consegue confirmar"] },
        { "v": "4.40.0", "d": "2026-12-08", "t": ["Diagnóstico do leitor: conta imagens carregadas, quebradas e ainda carregando na região visível", "Aponta possíveis URLs duplicadas e lacunas somente quando há numeração explícita confiável", "Tenta recuperar imagens quebradas, mantém Bubble Zoom na página atual e não reordena nem remove páginas"] },
        { "v": "4.39.0", "d": "2026-12-08", "t": ["Reparo manual integrado ao Bubble Zoom: organiza e salva os balões da página atual", "Preserva a página atual e restaura o estado original do Zoom ao terminar", "Mantém a recuperação de imagens quebradas; não percorre o capítulo inteiro nem altera outras páginas"] },
        { "v": "4.38.0", "d": "2026-12-08", "t": ["Botão manual Reparar mangá / HQ na tela principal", "Verifica imagens quebradas do capítulo aberto e tenta recuperá-las sem alterar a ordem das páginas ou as configurações", "Mostra o resultado; não publica nem altera código do site"] },
        { "v": "4.37.0", "d": "2026-12-08", "t": ["Reparo automático em três etapas: histórico de gestos, reaprendizado e revalidação local do leitor", "A terceira etapa limpa somente caches transitórios e tenta um avanço confirmado, sem recarregar o site", "Limite de tentativas e mensagens claras; não altera configurações, capítulos ou código do site"] },
        { "v": "4.34.0", "d": "2026-12-08", "t": ["Nova camada visual do painel com navegação mais clara, cartões refinados e ajustes para telas pequenas", "Melhorias de foco por teclado, contraste e rolagem interna", "Alterações restritas ao CSS; lógica da leitura automática, OCR, voz e música preservada"] },
        { "v": "4.32.0", "d": "2026-12-08", "t": ["Nova aba visual Caixa de Pensamentos integrada ao painel da Cltizinha", "Sincronizar, guardar, gerar, classificar, concluir e excluir pensamentos pelo D1", "Leitura automática preservada; a caixa não altera nem publica código"] },
        { "v": "4.31.0", "d": "2026-12-07", "t": ["Reformulação visual geral do Ink Leitor: painel, navegação, controles, cartões e formulários", "Novo tema escuro elegante, hierarquia visual mais clara e melhor adaptação a PC e celular", "Leitor e automações preservados: nenhuma lógica da leitura automática foi alterada"] },
        { "v": "4.30.9", "d": "2026-12-07", "t": [
            "Prévia do Laboratório de Interface ajustada automaticamente à largura do iframe",
            "Redução de larguras mínimas, margens fixas e quebra excessiva de palavras no protótipo",
            "Prompt de geração reforça layout fluido e responsivo em telas estreitas"
        ] },
        { "v": "4.30.3", "d": "2026-12-07", "t": [
            "Histórico de novidades corrigido: agora mostra o que mudou nas versões 4.30.3, 4.30.2, 4.30.1 e 4.30.0"
        ] },
        { "v": "4.30.2", "d": "2026-12-07", "t": [
            "Verificação automática de atualizações a cada 15 minutos, em vez de 6 horas; instalar continua dependendo do seu clique"
        ] },
        { "v": "4.30.1", "d": "2026-12-07", "t": [
            "Contexto de diagnóstico da Cltizinha reduzido para evitar mensagens grandes demais para o Worker",
            "Trechos de código e erros recentes enviados com limites menores"
        ] },
        { "v": "4.30.8", "d": "2026-12-07", "t": [
            "Novo Laboratório de Interface na aba Cltizinha: descreva a interface que deseja criar",
            "A Cltizinha gera um protótipo HTML e mostra uma prévia isolada dentro do painel",
            "A prévia bloqueia scripts e conexões externas; nada é aplicado ao Ink nem publicado",
            "Regex do catálogo de funções corrigida para manter a análise de código válida"
        ] },
        { "v": "4.30.0", "d": "2026-12-07", "t": [
            "Cltizinha passou a buscar o content.js publicado para analisar o código em perguntas de diagnóstico",
            "Contexto inclui trechos relevantes do leitor, estado em execução e erros recentes",
            "Orientação para separar fatos de hipóteses e não afirmar testes que não foram executados"
        ] },

        { "v": "4.28.0", "d": "2026-12-07", "t": [
            "Cltizinha aprende sozinha com as leituras reais: páginas, travamentos, recuperações, toques e como a leitura terminou",
            "Rede neural maior (12 entradas) com memória de experiências, proteção contra dados ruins e limite diário de treino",
            "Precisão medida de forma honesta: previsão feita antes da leitura, comparada com o resultado e com um chute simples",
            "Laboratório de melhorias: detecta problemas, investiga causas, testa sem mexer na leitura e propõe ajustes",
            "Nenhuma melhoria é aplicada sem o botão Autorizar atualização; cada uma pode ser desfeita",
            "Aba 🧠 com estado do aprendizado, problemas, o que aprendeu, histórico e relatório para copiar"        ] },
        { "v": "4.25.1", "d": "2026-12-07", "t": [
            "Preparo: lista as páginas pendentes na barra de progresso e no resumo final",
            "Botão Continuar do preparo indica quantas páginas faltam revisar",
            "Estatísticas mais ricas: ontem, últimos 7 dias, tempo médio por página e sequência"
        ] },
        { "v": "4.25.0", "d": "2026-12-07", "t": [
            "Recuperação de leitura em dois estágios: primeiro tenta gestos do histórico, depois reaprende o método",
            "Histórico de gestos de avanço bem-sucedidos (até 5) usado na recuperação e no diagnóstico",
            "Diagnóstico mais completo: histórico de métodos, modo seguro, preparo ativo e origem do último erro",
            "Intervalos de fundo mais espaçados em modo leve ou painel minimizado (melhor bateria)",
            "Versão do estado interno sempre sincronizada com VERSION"
        ] },
        { "v": "4.24.1", "d": "2026-12-06", "t": ["Auto-preparar agora vem ativado por padrão e inicia ao abrir um capítulo", "Não depende mais do contador interno para detectar a abertura do capítulo", "Aguarda o leitor carregar e tenta iniciar o preparo automaticamente"] },
        { "v": "4.24.0", "d": "2026-12-06", "t": ["Novo Auto-preparar: inicia Preparar capítulo automaticamente ao abrir HQ ou mangá", "Funciona uma vez por capítulo, aguarda o leitor carregar e respeita o botão Parar", "O modo HQ, Mangá ou TMJ é detectado pelo próprio preparo"] },
        { "v": "4.23.0", "d": "2026-12-06", "t": [
            "Velocidade intermediária ao organizar as bolhas, com arraste mais suave",
            "Pausas maiores para o Ink registrar cada movimento antes da conferência",
            "Segunda tentativa mais lenta para casos em que o site demora a responder"
        ] },
        { "v": "4.22.0", "d": "2026-12-06", "t": [
            "Organização das bolhas mais rápida: arraste inicial otimizado com menos etapas e pausas menores",
            "Confirmação da posição após cada arraste e segunda tentativa mais lenta para preservar a confiabilidade",
            "Redução do tempo de espera ao rolar e localizar a próxima bolha"
        ] },
        { "v": "4.21.0", "d": "2026-12-06", "t": [
            "Painel de diagnóstico com estado da leitura, página, método aprendido e erros recentes",
            "Exportação de diagnóstico para facilitar suporte e correções",
            "Recuperação manual em um toque: pausa a leitura, limpa caches de avanço e reaprende o método",
            "Estado central da leitura compartilhado entre painel, motor e diagnóstico",
            "Atualização dos indicadores de diagnóstico somente quando a aba Mais está aberta",
            "Barra de progresso do capítulo na aba Ler, usando os contadores reais do leitor"
        ] },
        { "v": "4.20.0", "d": "2026-12-06", "t": [
            "Limpeza estrutural do código e remoção de anotações históricas obsoletas, sem retirar recursos",
            "Detecção e ativação do Bubble Zoom reforçadas no preparo de páginas"
        ] },
        { "v": "4.19.0", "d": "2026-12-06", "t": [
            "Validação de estabilidade geométrica: páginas com ordens concorrentes não são salvas automaticamente",
            "Reescaneamento e segunda tentativa controlada quando miniaturas ou arraste falham",
            "Retomada prioriza páginas pendentes e não repete páginas já confirmadas",
            "Histórico por capítulo com exportação JSON",
            "Aprendizado de correções manuais por página quando o Ink fornece identificadores estáveis",
            "OCR auxiliar opcional para medir cobertura de texto sem substituir a ordem de leitura",
            "Auto-início TMJ opcional, modo rápido configurável e revisão de páginas ambíguas no painel"
        ] },
        { "v": "4.18.4", "d": "2026-12-06", "t": [
            "Nome da obra reconhecido mesmo com hífens no endereço, sem confundir com Próximas leituras e sem clonar o body inteiro repetidamente",
            "Chip TMJ em Mais atalhos alterna entre Automático, Sim e Não somente nesta obra",
            "Ordenação TMJ melhorada para balões de alturas diferentes na mesma fileira e balões empilhados",
            "Preparo trava o modo TMJ no início e mantém a escolha ao continuar",
            "Preparo revalida a existência de balões com o Zoom ligado antes de marcar uma página como vazia"
        ] },
        { "v": "4.18.3", "d": "2026-12-06", "t": [
            "Preparo TMJ abre explicitamente o modo Zoom e a tela Arrumar as bolhas em cada página",
            "Detecção da engrenagem reforçada para diferentes barras e layouts do leitor",
            "A automação só organiza e avança depois que as miniaturas dos balões carregam"
        ] },
        { "v": "4.18.2", "d": "2026-12-06", "t": [
            "Atalho TMJ no painel prepara o capítulo inteiro automaticamente",
            "Cada página usa a ordem exclusiva da Turma da Mônica Jovem e é salva automaticamente após a ordenação bem-sucedida",
            "O botão retoma o preparo de onde parou"
        ] },
        { "v": "4.18.1", "d": "2026-12-06", "t": [
            "Botão Turma da Mônica Jovem adicionado ao painel lateral, visível somente nessa obra",
            "O botão abre o organizador, aplica a ordem TMJ e deixa a confirmação de Salvar com você"
        ] },
        { "v": "4.18.0", "d": "2026-12-06", "t": [
            "Novo botão exclusivo para Turma da Mônica Jovem, exibido somente nessa obra",
            "Ordenação TMJ própria: esquerda para a direita e de cima para baixo, separando balões empilhados"
        ] },
        { "v": "4.16.0", "d": "2026-12-05", "t": [
            "Automação de leitura reforçada: ao travar, esquece o método e tenta outro gesto",
            "Opção Auto-iniciar: começa a ler sozinho ao abrir um capítulo",
            "Tempo entre balões ajustável (multiplicador) e pausa do usuário configurável",
            "Seção Avançado na aba Mais: resetar método de página e opções de automação"
        ] },
        { "v": "4.15.0", "d": "2026-12-05", "t": [
            "Suporte a mangá integrado: botão cicla HQ → Mangá → Vertical (webtoon/manhwa)",
            "Detecção automática de mangá/manhwa/webtoon pelo título ou caminho da obra",
            "Modo vertical prioriza rolagem (roda/PageDown) em vez de virar página lateral",
            "O painel segue o botão de modo vertical do site, quando existir",
            "Preferência de direção e vertical lembradas por obra"
        ] },
        { "v": "4.14.0", "d": "2026-12-05", "t": [
            "Opção de minimizar o painel automaticamente ao iniciar a leitura (Mais → Leitura)",
            "Pular telas iniciais reconhece mais botões (OK, Entendi, Continuar lendo…)",
            "Auto Arrumar bolhas: empilhadas detectadas com mais precisão e arraste um pouco mais paciente",
            "Modo leve e quando a aba está oculta: menos trabalho em segundo plano",
            "Pequenas melhorias de estabilidade no preparo de capítulo e feedback de status"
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
        n.classList.toggle('boy', !cfg.girl);
        SKINS.forEach(k => n.classList.toggle('skin-' + k.id, cfg.girl && curSkin().id === k.id));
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
            b.onclick = async () => {
                b.disabled = true; b.textContent = '⏳ Solicitando…';
                const result = await applyUpdate();
                b.textContent = result && result.ok ? '✓ Pedido enviado' : (result && result.downloadReady ? '⬇ Baixar abaixo' : '⚠ Tentar novamente');
                b.disabled = false;
            };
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
/* Interface: um bloco só, sem desfoque; tamanhos por variável (.mob = celular) */
#ink-panel{--ib-bg:#2a1622;--ib-card:#43233a;--ib-line:#6d3654;--ib-txt:#ffeef5;--ib-dim:#e2b0c7;--ib-ac:#ff4f9a;
--h:30px;--hgo:36px;--r:9px;--g:4px;--fs:11.5px;
position:fixed;bottom:12px;right:12px;z-index:2147483000;box-sizing:border-box;width:min(224px,calc(100vw - 16px));max-height:calc(100dvh - 24px);overflow:hidden auto;overscroll-behavior:contain;
padding:8px;border:1px solid var(--ib-line);border-radius:16px;background:var(--ib-bg);color:var(--ib-txt);font:var(--fs)/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.45)}
#ink-panel.mob{--h:44px;--hgo:50px;--r:12px;--g:6px;--fs:13px;width:min(320px,calc(100vw - 16px));max-height:min(76dvh,calc(100dvh - 24px));padding:10px;border-radius:20px}
#ink-panel.skin-lobo{--ib-bg:#161c2a;--ib-card:#252e43;--ib-line:#3f4c6b;--ib-txt:#eef2fa;--ib-dim:#a3afc8;--ib-ac:#5f8fd0}
#ink-panel.boy{--ib-bg:#121216;--ib-card:#222228;--ib-line:#393942;--ib-txt:#f4f2ef;--ib-dim:#b0adba;--ib-ac:#e8573f}
#ink-panel.lite{box-shadow:none}
#ink-panel *{box-sizing:border-box}
/* Recuperação de interação: mantém o painel acima das camadas do site e recebe toque/clique. */
#ink-panel{z-index:2147483647!important;pointer-events:auto!important;isolation:isolate}
#ink-panel button,#ink-panel input,#ink-panel select,#ink-panel textarea,#ink-panel summary,#ink-panel a{pointer-events:auto!important;touch-action:manipulation}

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

#ink-notification{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:flex-start;gap:10px;width:min(420px,calc(100vw - 24px));padding:12px 14px;border:1px solid #ff4f9a88;border-radius:14px;background:#2a1622;color:#ffeef5;box-shadow:0 8px 30px #0008;font:13px/1.4 system-ui,sans-serif}
#ink-notification strong{font-weight:800;white-space:nowrap}
#ink-notification span{flex:1;overflow-wrap:anywhere}
#ink-notification button{border:0;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer}
#ink-notification[data-type="error"]{border-color:#e66b6b}#ink-notification[data-type="success"]{border-color:#55c99a}
#ink-panel .ia-status{margin-top:var(--g);padding:4px 2px;color:var(--ib-dim);overflow-wrap:anywhere}
#ink-panel .ia-status:empty{display:none}
#ink-panel.run .ia-status{color:var(--ib-txt)}

#ink-panel .ia-tabs{display:flex;gap:2px;margin-top:var(--g);padding:2px;border-radius:calc(var(--r) + 2px);background:var(--ib-card)}
#ink-panel .ia-tab{flex:1;min-width:0;min-height:calc(var(--h) - 4px);flex-direction:column;gap:0;border-radius:var(--r);color:var(--ib-dim);font-size:.85em;font-weight:700;white-space:nowrap;overflow:hidden}
#ink-panel .ia-tab.on{background:var(--ib-ac);color:#fff}
#ink-panel .ia-pane.hide{display:none}
/* fora da tela (não display:none) para o YouTube continuar tocando */
#ink-panel .ia-pane.ghost,#ink-panel.min #ink-body{position:absolute;left:-9999px;top:0;width:220px;visibility:hidden}
#ink-panel .ia-pane.ghost #ink-yt-box,#ink-panel.min #ink-yt-box{visibility:visible}

#ink-panel .ia-go{width:100%;height:var(--hgo);margin-top:var(--g);border-radius:var(--r);background:var(--ib-ac);color:#fff;font-size:1.15em;font-weight:800}
#ink-panel.run .ia-go{background:var(--ib-card);box-shadow:inset 0 0 0 2px var(--ib-ac);color:var(--ib-txt)}
#ink-panel .ia-cont{display:flex;justify-content:flex-start;width:100%;min-height:calc(var(--h) + 4px);margin-top:var(--g);padding:6px 12px;border-radius:var(--r);background:var(--ib-card);box-shadow:inset 0 0 0 1.5px var(--ib-ac);font-weight:700;color:var(--ib-txt)}
#ink-panel .ia-cont span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ink-panel .ia-progress{margin-top:var(--g);padding:2px 1px}
#ink-panel .ia-progress-label{font-size:.82em;color:var(--ib-dim);margin-bottom:4px}
#ink-panel .ia-progress-track{height:5px;border-radius:8px;background:var(--ib-card);overflow:hidden}
#ink-panel .ia-progress-fill{height:100%;width:0;background:var(--ib-ac);border-radius:8px;transition:width .2s ease}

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
#ink-panel .ia-statbox{margin-top:var(--g);padding:7px 10px;border-radius:var(--r);background:var(--ib-card);line-height:1.55;overflow-wrap:anywhere}
#ink-panel #ink-diag{font-size:.88em;max-height:190px;overflow:auto;user-select:text}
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

/* ---------- painel de novidades ---------- */
#ink-news{position:fixed;inset:0;z-index:2147483200;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--n-bg:#2a1622;--n-card:rgba(255,130,180,.14);--n-line:rgba(255,150,195,.38);--n-txt:#ffeef5;--n-dim:#e2b0c7;--n-ac:#ff4f9a}
#ink-news.skin-lobo{--n-bg:#161c2a;--n-card:rgba(150,170,205,.16);--n-line:rgba(170,190,225,.34);--n-txt:#eef2fa;--n-dim:#a3afc8;--n-ac:#5f8fd0}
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

 /* INK 4.31 — redesign geral seguro: camada visual, sem alterar a lógica do leitor */
 html.ink-general-ui{color-scheme:dark;scrollbar-color:#52617e #101729}
 html.ink-general-ui body{background-color:#0b1020!important;color:#e8eefc!important;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif!important}
 html.ink-general-ui body>header,html.ink-general-ui body>nav,html.ink-general-ui body>[role="navigation"],html.ink-general-ui body [class*="navbar"],html.ink-general-ui body [class*="Navbar"],html.ink-general-ui body [class*="topbar"],html.ink-general-ui body [class*="Topbar"]{background:linear-gradient(115deg,#111a30,#151d35 55%,#1b1b3b)!important;color:#eef2ff!important;border-color:#293652!important;box-shadow:0 8px 28px #03071255!important}
 html.ink-general-ui body main [class~="card"],html.ink-general-ui body main [class*="Card"],html.ink-general-ui body main [class*="card"],html.ink-general-ui body [role="dialog"]{border-color:#293653!important;border-radius:16px!important}
 html.ink-general-ui body a{color:#a9a4ff}
 html.ink-general-ui body input:not([type="checkbox"]):not([type="radio"]),html.ink-general-ui body select,html.ink-general-ui body textarea{border:1px solid #344363!important;border-radius:11px!important;background:#111a2d!important;color:#eef2ff!important;box-shadow:inset 0 1px 2px #0003!important}
 html.ink-general-ui body input:focus,html.ink-general-ui body select:focus,html.ink-general-ui body textarea:focus{outline:2px solid #8075ff!important;outline-offset:1px}
 html.ink-general-ui body button:not(#ink-panel button):not(#ink-news button){border-radius:10px;transition:filter .16s ease,transform .16s ease}
 html.ink-general-ui body button:not(#ink-panel button):not(#ink-news button):hover{filter:brightness(1.12)}
 html.ink-general-ui body button:not(#ink-panel button):not(#ink-news button):active{transform:translateY(1px)}
 #ink-panel{--ib-bg:#10182b;--ib-card:#1a2740;--ib-line:#344665;--ib-txt:#f1f5ff;--ib-dim:#aab8d2;--ib-ac:#7568f5;width:min(360px,calc(100vw - 24px));max-height:min(86dvh,calc(100dvh - 24px));padding:12px;border:1px solid #45547a;border-radius:22px;background:linear-gradient(155deg,#141f36,#10182b 60%,#171a35);box-shadow:0 20px 60px #020617a8,0 0 0 1px #ffffff08 inset;backdrop-filter:blur(16px);font-size:12.5px}
 #ink-panel.mob{width:min(360px,calc(100vw - 20px));max-height:min(82dvh,calc(100dvh - 20px));padding:12px;border-radius:22px}
 #ink-panel.skin-lobo{--ib-bg:#111c31;--ib-card:#1c2b45;--ib-line:#3a5274;--ib-ac:#69a7ed}
 #ink-panel.boy{--ib-bg:#151923;--ib-card:#242c3d;--ib-line:#414b61;--ib-ac:#ff795f}
 #ink-panel .ia-head{gap:7px;padding:2px 1px 10px;border-bottom:1px solid #ffffff14}
 #ink-panel .ia-title{font-size:14px;letter-spacing:.2px;color:#c2bcff}
 #ink-panel .ia-ib{width:34px;height:34px;border:1px solid #ffffff12;background:#202d49;border-radius:11px}
 #ink-panel .ia-tabs{gap:4px;margin-top:10px;padding:4px;background:#0b1324;border:1px solid #ffffff0d;border-radius:14px}
 #ink-panel .ia-tab{min-height:42px;border-radius:10px;font-size:.82em;transition:background .16s ease,color .16s ease}
 #ink-panel .ia-tab.on{background:linear-gradient(135deg,#7165ed,#8c68ee);box-shadow:0 5px 16px #6558d955;color:white}
 #ink-panel .ia-status{margin-top:9px;padding:8px 10px;border:1px solid #ffffff10;border-radius:11px;background:#ffffff08;color:#c4d0e7}
 #ink-panel .ia-go{height:48px;border-radius:14px;background:linear-gradient(110deg,#665de6,#9870f4);box-shadow:0 7px 20px #665de644;font-size:1.08em}
 #ink-panel.run .ia-go{background:#1e3150;box-shadow:inset 0 0 0 2px var(--ib-ac)}
 #ink-panel .ia-cont,#ink-panel .ia-statbox{border:1px solid #ffffff12;border-radius:13px;background:#18253d}
 #ink-panel .ia-chip{border:1px solid #ffffff0b;border-radius:12px;background:#1b2943;min-height:42px}
 #ink-panel .ia-chip.on,#ink-panel .ia-skin.on,#ink-panel .ia-trk.on{background:linear-gradient(135deg,#665de6,#8a69e9);border-color:#a59bff66}
 #ink-panel .ia-fold{margin-top:10px;border-top:1px solid #ffffff18}
 #ink-panel .ia-fold>summary{min-height:42px}
 #ink-panel .ia-sec{margin-top:14px;color:#b7c4df;letter-spacing:1px}
 #ink-panel .ia-inp{min-height:42px;border-radius:11px;background:#111b30;border-color:#344665}
 #ink-panel .ia-progress-track{height:7px;background:#263550}
 #ink-panel .ia-progress-fill{background:linear-gradient(90deg,#6d65eb,#a17af4)}
 #ink-panel #ink-upd{border-radius:12px;background:linear-gradient(110deg,#665de6,#8c69ee)}
 #ink-panel.min{padding:6px;border-radius:16px}
 #ink-panel.min .ia-ib{width:40px;height:40px}
 #ink-panel :focus-visible{outline:2px solid #a59cff;outline-offset:2px}
 @media(max-width:420px){#ink-panel.mob{right:10px;bottom:max(10px,env(safe-area-inset-bottom));width:calc(100vw - 20px)}#ink-panel .ia-tab{font-size:.76em}}
 @media(prefers-reduced-motion:reduce){html.ink-general-ui *,#ink-panel *{scroll-behavior:auto!important;transition:none!important;animation:none!important}}

@media (pointer:coarse),(max-width:700px){
#ink-order{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#ink-order .io-pill{justify-content:center;min-height:48px;font-size:13.5px}
#ink-order .io-seg{grid-column:1/-1;margin:0;width:100%}
#ink-order .io-seg button{flex:1;min-height:44px;font-size:14px}
}

/* 4.34.0 — nova camada visual: hierarquia, acessibilidade e responsividade */
#ink-panel{
  --ib-ac:#8978ff;--ib-ac2:#a78bfa;--ib-bg:#101426;--ib-card:#1a2037;
  --ib-line:#ffffff18;--ib-txt:#f3f2ff;
  width:min(430px,calc(100vw - 24px));max-height:min(88dvh,calc(100dvh - 24px));
  overflow:hidden;border:1px solid #a99aff35;border-radius:24px;
  background:radial-gradient(ellipse at 100% 0%,#7565df20,transparent 42%),linear-gradient(155deg,#151b31f7,#0d1223f5);
  color:var(--ib-txt);box-shadow:0 24px 80px #02040dbb,0 0 0 1px #ffffff08 inset;
}
#ink-panel #ink-head{padding:14px 14px 12px;gap:9px;border-bottom:1px solid var(--ib-line);background:#ffffff05}
#ink-panel .ia-title{font-size:15px;font-weight:850;letter-spacing:-.25px;color:#e4ddff}
#ink-panel .ia-ib{width:38px;height:38px;border-radius:13px;background:#ffffff0b;border:1px solid #ffffff16;color:#f4f1ff}
#ink-panel #ink-body{max-height:calc(88dvh - 68px);overflow:auto;overscroll-behavior:contain;padding:0 13px 14px;scrollbar-width:thin;scrollbar-color:#7568b8 transparent}
#ink-panel .ia-tabs{position:sticky;top:0;z-index:4;display:flex;gap:5px;margin:0 -13px 13px;padding:10px 13px;background:#11172aee;backdrop-filter:blur(16px);border-bottom:1px solid var(--ib-line);border-radius:0}
#ink-panel .ia-tab{flex:1 0 auto;min-height:42px;padding:8px 11px;border-radius:12px;font-size:12px;font-weight:750;color:#b9bfd7;background:#ffffff06}
#ink-panel .ia-tab.on{color:#fff;background:linear-gradient(135deg,#7164e8,#9476ed);box-shadow:0 5px 18px #7565df40}
#ink-panel .ia-status{margin:10px 0 13px;padding:10px 12px;border-radius:13px;background:#ffffff08;border:1px solid var(--ib-line);line-height:1.45;color:#d9def1}
#ink-panel .ia-pane{padding:0 1px 8px}
#ink-panel .ia-go{min-height:54px;border-radius:16px;font-weight:850;letter-spacing:.1px;background:linear-gradient(115deg,#6f62e8,#9b72ed);box-shadow:0 9px 24px #7465e844}
#ink-panel .ia-chip,#ink-panel .ia-cont,#ink-panel .ia-statbox{border:1px solid var(--ib-line);border-radius:14px;background:linear-gradient(145deg,#202943,#171f35);color:#edf0ff}
#ink-panel .ia-chip{min-height:44px;padding:9px 11px}
#ink-panel .ia-chip.on{border-color:#a99aff99;background:linear-gradient(135deg,#6559d9,#8065dc);color:#fff}
#ink-panel .ia-sec{margin:17px 2px 9px;font-size:11px;font-weight:850;letter-spacing:1.1px;color:#bdb4ff}
#ink-panel .ia-inp,#ink-panel input,#ink-panel select,#ink-panel textarea{border-radius:12px}
#ink-panel :is(button,input,select,textarea,[tabindex]):focus-visible{outline:2px solid #b8a9ff!important;outline-offset:3px!important}
#ink-panel .ia-progress-track{height:8px;border-radius:99px;overflow:hidden;background:#303956}
#ink-panel .ia-progress-fill{border-radius:99px;background:linear-gradient(90deg,#7568ed,#b18cff)}
#ink-panel.mob{width:calc(100vw - 16px);max-height:calc(100dvh - 16px);right:8px;bottom:max(8px,env(safe-area-inset-bottom));border-radius:22px}
#ink-panel.mob #ink-body{max-height:calc(100dvh - 92px);padding-left:11px;padding-right:11px}
#ink-panel.mob .ia-tabs{margin-left:-11px;margin-right:-11px;padding-left:11px;padding-right:11px}
#ink-panel.mob .ia-tab{min-height:44px}
#ink-panel.min{width:auto;max-width:calc(100vw - 16px)}
@media(max-width:420px){
  #ink-panel .ia-tab{font-size:11px;padding:8px}
  #ink-panel .ia-grid.four{grid-template-columns:repeat(2,minmax(0,1fr))}
}

/* 4.52.24 — interface mobile em formato bottom-sheet, com áreas de toque e navegação segura */
@media (max-width:700px), (pointer:coarse) {
  #ink-panel.mob {
    position:fixed;
    left:0; right:0; bottom:0;
    width:100vw; max-width:100vw;
    height:min(88dvh,780px);
    max-height:92dvh;
    display:flex; flex-direction:column;
    padding:10px 12px calc(8px + env(safe-area-inset-bottom));
    border-radius:24px 24px 0 0;
    border:1px solid #ffffff20;
    border-bottom:0;
    box-shadow:0 -18px 55px #0009;
    overflow:hidden;
  }
  /* Painel minimizado no celular: não manter a altura do bottom-sheet aberto. */
  #ink-panel.mob.min {
    height:auto!important;
    min-height:0!important;
    max-height:none!important;
    flex:0 0 auto!important;
    overflow:visible!important;
  }
  #ink-panel.mob.min #ink-body {display:none!important;}
  #ink-panel.mob #ink-head {
    flex:0 0 auto;
    position:relative;
    min-height:54px;
    padding:4px 2px 10px;
    gap:8px;
  }
  #ink-panel.mob #ink-body {
    flex:1 1 auto;
    min-height:0;
    max-height:none;
    overflow-x:hidden;
    overflow-y:auto;
    overscroll-behavior:contain;
    -webkit-overflow-scrolling:touch;
    padding:0 2px 16px;
  }
  #ink-panel.mob .ia-status {
    position:sticky; top:0; z-index:5;
    margin:6px 0 10px;
    padding:9px 11px;
    border-radius:12px;
    background:var(--ib-card);
  }
  #ink-panel.mob .ia-tabs {
    position:sticky; bottom:0; z-index:8;
    display:flex; flex-wrap:nowrap;
    gap:6px;
    margin:12px -2px -16px;
    padding:9px 2px calc(9px + env(safe-area-inset-bottom));
    overflow-x:auto; overflow-y:hidden;
    overscroll-behavior-x:contain;
    -webkit-overflow-scrolling:touch;
    scrollbar-width:none;
    background:var(--ib-bg);
    border-top:1px solid var(--ib-line);
  }
  #ink-panel.mob .ia-tabs::-webkit-scrollbar {display:none}
  #ink-panel.mob .ia-tab {
    flex:0 0 auto;
    min-width:68px; min-height:48px;
    padding:8px 10px;
    border-radius:13px;
    font-size:12px; line-height:1.2;
    white-space:nowrap;
    touch-action:manipulation;
  }
  #ink-panel.mob .ia-tab.on {
    background:var(--ib-ac);
    color:#fff;
    border-color:transparent;
  }
  #ink-panel.mob .ia-go,
  #ink-panel.mob .ia-chip,
  #ink-panel.mob .ia-cont,
  #ink-panel.mob .ia-ib {
    min-height:46px;
    touch-action:manipulation;
  }
  #ink-panel.mob .ia-go {min-height:58px;font-size:15px}
  #ink-panel.mob .ia-grid {gap:9px}
  #ink-panel.mob .ia-pane {padding-bottom:12px}
  #ink-panel.mob .ia-pane [data-pane],
  #ink-panel.mob .ia-pane input,
  #ink-panel.mob .ia-pane select,
  #ink-panel.mob .ia-pane textarea {max-width:100%;min-width:0}
  #ink-panel.mob .ia-pane textarea {font-size:16px}
  #ink-panel.mob .ia-pane input,
  #ink-panel.mob .ia-pane select {font-size:16px;min-height:44px}
}
@media (max-width:380px) {
  #ink-panel.mob {height:90dvh;padding-left:9px;padding-right:9px}
  /* Painel recolhido: não reservar os 90dvh da interface expandida. */
  #ink-panel.mob.min {height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important}
  #ink-panel.mob .ia-tab {min-width:62px;padding-left:8px;padding-right:8px;font-size:11px}
  #ink-panel.mob .ia-title {font-size:13px}
}


/* 4.52.26 — correção mobile do organizador */
@media (max-width:700px), (pointer:coarse) {
  .bz-order:has(#ink-auto-row) {
    box-sizing:border-box!important;
    width:min(calc(100vw - 16px),760px)!important;
    max-width:calc(100vw - 16px)!important;
    height:auto!important;
    min-height:0!important;
    max-height:calc(100dvh - 20px)!important;
    margin:10px auto!important;
    overflow-x:hidden!important;
    overflow-y:auto!important;
    overscroll-behavior:contain;
    border-radius:20px!important;
  }
  .bz-order:has(#ink-auto-row) #ink-auto-row {
    box-sizing:border-box;
    width:100%;
    max-width:100%;
    gap:7px!important;
    margin:7px 0!important;
    align-items:stretch!important;
  }
  #ink-auto-row button {
    box-sizing:border-box;
    min-width:0;
    min-height:40px;
    padding:8px 10px!important;
    font-size:12px!important;
    line-height:1.2;
    white-space:normal;
    overflow-wrap:anywhere;
  }
  #ink-auto-row > div {min-width:0}
  .bz-order:has(#ink-auto-row) .bz-order__track {
    max-height:42dvh!important;
    min-height:0!important;
    overflow:auto!important;
    overscroll-behavior:contain;
    -webkit-overflow-scrolling:touch;
  }
}
@media (max-width:700px) and (orientation:landscape) {
  .bz-order:has(#ink-auto-row) {
    width:min(760px,calc(100vw - 24px))!important;
    max-height:calc(100dvh - 12px)!important;
    margin:6px auto!important;
  }
  .bz-order:has(#ink-auto-row) .bz-order__track {
    max-height:34dvh!important;
  }
  #ink-auto-row {gap:6px!important}
  #ink-auto-row button {min-height:36px;padding:6px 9px!important}
}

`;

    function injectCSS() {
        try { document.documentElement.classList.add('ink-general-ui'); } catch (e) { }
        if ($('ink-css') && $('ink-css').dataset.v === VERSION) return;
        const old = $('ink-css'); if (old) old.remove();
        const s = document.createElement('style');
        s.id = 'ink-css'; s.dataset.v = VERSION; s.textContent = CSS;
        (document.head || document.documentElement).appendChild(s);
    }


    /* Cltizinha removida nesta versão — stub vazio para não quebrar chamadas legadas. */
    const Cltizinha = {
        begin() {}, end() {}, ev() {}, mission() {}, learn() {}, paint() {}, reset() {},
        scan() {}, report() {}, command() { return 'A IA (Cltizinha) foi removida desta versão.'; },
        neuralReport() { return 'Rede neural removida.'; },
        isCodeMode() { return false; }
    };


    /* Base de conhecimento editorial: regras de leitura e formatos de quadrinhos.
       Serve como orientação conservadora; não substitui metadados explícitos nem a ordem escolhida pelo leitor. */
    const ComicKnowledge = (() => {
        const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        function profile() {
            let title = '';
            try { title = sessionStorage.getItem('ink_work_title') || ''; } catch (e) { }
            const evidence = norm([title, document.title, location.pathname].join(' '));
            if (/webtoon|web comic vertical/.test(evidence)) return 'webtoon';
            if (/manhwa|korean comic|coreano/.test(evidence)) return 'manhwa';
            if (/manhua|chinese comic|chines/.test(evidence)) return 'manhua';
            if (/turma da monica jovem/.test(evidence)) return 'tmj';
            if (/manga|manga japonesa|japanese manga/.test(evidence)) return 'manga';
            return cfg.manga ? 'manga' : 'comic';
        }
        const rules = {
            manga: ['Mangá (modo japonês)', 'Direção convencional: direita para esquerda; de cima para baixo.', 'A ordem dos quadros e dos balões deve respeitar a composição da página; páginas espelhadas e páginas duplas exigem cuidado.'],
            manhwa: ['Manhwa (quadrinhos coreanos)', 'Muitos títulos digitais usam leitura da esquerda para a direita e rolagem vertical; obras impressas podem variar.', 'Não inverter automaticamente: seguir a direção configurada e a ordem fornecida pelo leitor.'],
            manhua: ['Manhua (quadrinhos chineses)', 'A direção varia conforme época, publicação e adaptação digital.', 'Não presumir direção pelo país: respeitar a configuração e os sinais explícitos da obra.'],
            webtoon: ['Webtoon (formato de rolagem)', 'A narrativa costuma fluir de cima para baixo em uma faixa vertical.', 'Espaços grandes entre cenas podem ser pausas narrativas, não páginas ausentes.'],
            tmj: ['Turma da Mônica Jovem', 'A leitura costuma seguir o padrão ocidental: esquerda para direita e de cima para baixo.', 'Balões, quadros sobrepostos e composição da página podem alterar a sequência geométrica simples.'],
            comic: ['HQ / quadrinhos ocidentais', 'Convenção comum: esquerda para direita e de cima para baixo.', 'A composição pode usar quadros sobrepostos, páginas duplas e balões fora da grade; não forçar uma grade rígida.']
        };
        function summary() {
            const item = rules[profile()] || rules.comic;
            return item[0] + ' — ' + item[1] + ' ' + item[2];
        }
        function principles() {
            return [
                'Quadros e balões: seguir primeiro a composição visual e a direção da obra; proximidade geométrica é apenas uma pista.',
                'Onomatopeias, efeitos sonoros e caixas de narração não são necessariamente balões de diálogo.',
                'Páginas em preto e branco, páginas coloridas, páginas duplas, capas e páginas de créditos não são defeitos por si só.',
                'Só declarar página faltando ou duplicada com evidência verificável; não inventar páginas nem inferir sequência apenas pela quantidade.',
                'Uma imagem muito larga pode ser página dupla; uma imagem muito alta pode ser tira vertical. Proporção é pista de formato, nunca prova de erro.',
                'Uma URL repetida pode ser repetição intencional do leitor ou prévia duplicada; não apagar nem reorganizar por esse sinal isolado.',
                'A ordem de leitura depende da composição e da edição; país de origem e gênero não bastam para inverter páginas automaticamente.'
            ];
        }
        function analyze(scan) {
            const title = (() => { try { return sessionStorage.getItem('ink_work_title') || document.title || ''; } catch (e) { return document.title || ''; } })();
            const evidence = norm([title, location.pathname].join(' '));
            const explicit = [
                ['webtoon', /webtoon|web comic vertical/],
                ['manhwa', /manhwa|korean comic|coreano/],
                ['manhua', /manhua|chinese comic|chines/],
                ['tmj', /turma da monica jovem/],
                ['manga', /manga|manga japonesa|japanese manga/]
            ].find(([, rx]) => rx.test(evidence));
            const chosen = explicit ? explicit[0] : (cfg.manga ? 'manga' : 'comic');
            const confidence = explicit ? 'alta (nome/formato identificado no título ou endereço)' :
                cfg.manga ? 'média (modo Mangá selecionado no Ink)' : 'baixa (formato genérico; não há identificação explícita)';
            const dimensions = (scan.loaded || []).map(img => ({
                w: img.naturalWidth || 0, h: img.naturalHeight || 0,
                ratio: img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0
            })).filter(x => x.w > 0 && x.h > 0);
            const vertical = dimensions.filter(x => x.ratio <= 0.55).length;
            const wide = dimensions.filter(x => x.ratio >= 1.35).length;
            const portrait = dimensions.filter(x => x.ratio > 0.55 && x.ratio < 0.85).length;
            let layout = 'formato ainda indeterminado pelas imagens visíveis';
            if (dimensions.length) {
                if (vertical && wide) layout = 'formato misto: imagens verticais e largas; pode haver páginas especiais ou composição variada';
                else if (vertical >= 2 && vertical / dimensions.length >= 0.6) layout = 'predomínio de tiras/imagens verticais, compatível com leitura por rolagem';
                else if (wide >= 1 && wide / dimensions.length >= 0.35) layout = 'há imagens largas, possivelmente páginas duplas ou quadros panorâmicos';
                else if (portrait / dimensions.length >= 0.6) layout = 'predomínio de páginas em retrato';
                else layout = 'proporções variadas, sem um padrão dominante seguro';
            }
            const item = rules[chosen] || rules.comic;
            const lines = [
                'Perfil provável: ' + item[0] + ' — confiança ' + confidence + '.',
                'Formato observado: ' + layout + (dimensions.length ? ' (' + dimensions.length + ' imagem(ns) carregada(s) analisada(s)).' : '.'),
                'Convenção de leitura: ' + item[1],
                'Cuidado editorial: ' + item[2],
                'Quadros/balões: a sequência deve considerar posição, continuidade do diálogo, caudas dos balões e composição; coordenadas isoladas não bastam.'
            ];
            if (scan.pageNumbers && scan.pageNumbers.length >= 3) lines.push('Sequência: há ' + scan.pageNumbers.length + ' números explícitos; lacunas só são apontadas entre números observados.');
            else lines.push('Sequência: sem numeração explícita suficiente; não é possível afirmar que faltem páginas.');
            if (scan.duplicates && scan.duplicates.length) lines.push('Repetição: ' + scan.duplicates.length + ' grupo(s) de URL repetida; isso é suspeita para revisão, não duplicata confirmada.');
            if (scan.broken && scan.broken.length) lines.push('Falha real de carregamento: ' + scan.broken.length + ' imagem(ns) concluída(s) sem dimensão válida.');
            if (scan.pending && scan.pending.length) lines.push('Carregamento pendente: ' + scan.pending.length + ' imagem(ns); diagnóstico parcial até terminarem.');
            return lines;
        }
        return { profile, summary, principles, analyze };
    })();

    /* ---- Diagnóstico e reparo manual de mangás/HQs ---- */
    function inspectComicPages() {
        const stage = stageRect();
        const images = [...document.images].filter(img => {
            if (!img.isConnected || !(img.currentSrc || img.src)) return false;
            const r = img.getBoundingClientRect();
            const largeEnough = r.width >= 120 && r.height >= 120;
            const overlapsReader = r.right > stage.left && r.left < stage.left + stage.width &&
                r.bottom > stage.top && r.top < stage.top + stage.height;
            return largeEnough && overlapsReader;
        });
        const broken = images.filter(img => img.complete && img.naturalWidth === 0);
        const pending = images.filter(img => !img.complete);
        const loaded = images.filter(img => img.complete && img.naturalWidth > 0);
        const byUrl = new Map();
        for (const img of images) {
            const url = img.currentSrc || img.src;
            if (!byUrl.has(url)) byUrl.set(url, []);
            byUrl.get(url).push(img);
        }
        const duplicates = [...byUrl.entries()].filter(([, list]) => list.length > 1);
        const explicitPages = images.map(img => {
            const raw = img.getAttribute('data-page-number') || img.getAttribute('data-page') ||
                img.getAttribute('aria-label') || img.getAttribute('alt') || '';
            const m = String(raw).match(/^(?:p(?:á|a)gina\s*)?(\d{1,4})$/i);
            return m ? Number(m[1]) : null;
        }).filter(n => Number.isInteger(n) && n > 0);
        const pageNumbers = [...new Set(explicitPages)].sort((a, b) => a - b);
        const gaps = [];
        if (pageNumbers.length >= 3) {
            for (let i = 1; i < pageNumbers.length; i++) {
                const gap = pageNumbers[i] - pageNumbers[i - 1];
                if (gap > 1 && gap <= 10) {
                    for (let n = pageNumbers[i - 1] + 1; n < pageNumbers[i]; n++) gaps.push(n);
                }
            }
        }
        return { images, broken, pending, loaded, duplicates, pageNumbers, gaps };
    }

    // Só reorganiza quando a própria página fornece numeração explícita e a lista é inequívoca.
    function reorderExplicitComicPages(scan) {
        const imgs = scan.images;
        if (imgs.length < 3) return { status: 'insufficient', text: 'Ordem: não reorganizada (menos de 3 páginas identificáveis).' };
        const parent = imgs[0].parentElement;
        if (!parent || imgs.some(img => img.parentElement !== parent) ||
            parent.children.length !== imgs.length || [...parent.children].some(el => el.tagName !== 'IMG' || !imgs.includes(el))) {
            return { status: 'unsafe', text: 'Ordem: não reorganizada (o leitor não expôs uma lista isolada de páginas).' };
        }
        const numbered = imgs.map(img => {
            const raw = img.getAttribute('data-page-number') || img.getAttribute('data-page') ||
                img.getAttribute('aria-label') || img.getAttribute('alt') || '';
            const match = String(raw).match(/^(?:p(?:á|a)gina\s*)?(\d{1,4})$/i);
            return { img, number: match ? Number(match[1]) : null };
        });
        if (numbered.some(x => !Number.isInteger(x.number) || x.number < 1) ||
            new Set(numbered.map(x => x.number)).size !== numbered.length) {
            return { status: 'unidentified', text: 'Ordem: não reorganizada (numeração ausente ou repetida).' };
        }
        const sorted = numbered.slice().sort((a, b) => a.number - b.number);
        if (sorted.every((x, i) => x.img === numbered[i].img)) {
            return { status: 'already', text: 'Ordem: as páginas já estão em sequência.' };
        }
        const preview = sorted.map(x => x.number).join(' → ');
        if (!window.confirm('Foi encontrada uma sequência numérica explícita nas páginas.\n\nPrévia: ' + preview +
            '\n\nReorganizar somente estas imagens nesta página?')) {
            return { status: 'cancelled', text: 'Ordem: reorganização cancelada por você.' };
        }
        const fragment = document.createDocumentFragment();
        sorted.forEach(x => fragment.appendChild(x.img));
        parent.appendChild(fragment);
        return { status: 'done', text: 'Ordem: páginas reorganizadas pela numeração explícita (' + preview + ').' };
    }

    async function repairComicImages() {
        if (!location.pathname.startsWith('/ler/')) { setStatus('📚 Abra um capítulo de mangá ou HQ para usar o reparo.'); return; }
        const button = $('ink-repair-page');
        if (button && button.dataset.busy === '1') return;
        if (Prep.on) { setStatus('⏳ Já existe um reparo/preparo em andamento. Aguarde terminar.'); return; }
        if (button) { button.dataset.busy = '1'; button.disabled = true; button.textContent = '🧠 Percorrendo capítulo…'; }
        try {
            setStatus('🧠 Cltizinha começando do início: vai avançar por todas as páginas e voltar à primeira…');
            await Prep.restartFromZero();

            let scan = inspectComicPages();
            let orderResult = reorderExplicitComicPages(scan);
            if (orderResult.status === 'done') scan = inspectComicPages();
            if (scan.pending.length) {
                setStatus('⏳ Aguardando imagens terminarem de carregar para concluir o diagnóstico…');
                await Promise.race([Promise.all(scan.pending.map(img => new Promise(resolve => {
                    if (img.complete) return resolve();
                    const done = () => { img.removeEventListener('load', done); img.removeEventListener('error', done); resolve(); };
                    img.addEventListener('load', done, { once: true });
                    img.addEventListener('error', done, { once: true });
                }))), sleep(5000)]);
                scan = inspectComicPages();
            }

            let recovered = 0, failed = 0;
            if (scan.broken.length) {
                await Promise.all(scan.broken.map(async img => {
                    const src = img.currentSrc || img.src;
                    try {
                        const probe = new Image();
                        if (img.crossOrigin) probe.crossOrigin = img.crossOrigin;
                        if (img.referrerPolicy) probe.referrerPolicy = img.referrerPolicy;
                        probe.src = src;
                        await Promise.race([probe.decode(), sleep(8000).then(() => { throw new Error('tempo esgotado'); })]);
                        img.src = src;
                        recovered++;
                    } catch (e) { failed++; }
                }));
                await sleep(250);
                scan = inspectComicPages();
            }

            const zoomText = 'Percurso do capítulo: preparo página por página executado; retorno à primeira página solicitado.';
            const lines = [
                '🩺 Diagnóstico inteligente do capítulo (evidências da região visível do leitor)',
                ...ComicKnowledge.analyze(scan),
                ...ComicKnowledge.principles(),
                'Imagens de página: ' + scan.images.length + ' · carregadas: ' + scan.loaded.length +
                    ' · quebradas: ' + scan.broken.length + ' · carregando: ' + scan.pending.length,
                'Tentativas de recuperação: ' + recovered + ' recuperada(s) · ' + failed + ' sem recuperação confirmada.',
                'Possíveis duplicatas: ' + scan.duplicates.length + ' grupo(s) com URL idêntica.',
                scan.gaps.length ? 'Possíveis lacunas indicadas pelos metadados: página(s) ' + scan.gaps.join(', ') + '.' :
                    (scan.pageNumbers.length >= 3 ? 'Metadados de página: nenhuma lacuna identificada.' : 'Numeração de páginas insuficiente para verificar lacunas.'),
                zoomText,
                orderResult.text,
                'Duplicatas e lacunas são alertas; nenhuma página foi apagada ou criada.'
            ].filter(Boolean);
            const report = lines.join('\n');
            window.__inkComicRepairReport = report;
            setStatus(report);
        } catch (e) {
            logErr("reparo-manga-hq", e);
            setStatus("⚠ Não consegui concluir o diagnóstico: " + (e.message || e));
        } finally {
            if (button) { button.dataset.busy = '0'; button.disabled = false; button.textContent = '🔧 Reparar bolhas desta página'; }
        }
    }

    /* Upscale local: amplia a imagem do Bubble Zoom e aplica o resultado no próprio leitor.
       Processamento no navegador; não envia imagens a servidores nem oferece download. */
    function openUpscaleDialog() {
        if (!location.pathname.startsWith('/ler/')) {
            setStatus('🔎 Abra um capítulo e ative o modo Zoom para ampliar a página atual.');
            return;
        }
        const visible = el => {
            if (!el || !el.isConnected || !el.complete || !el.naturalWidth || !el.naturalHeight) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 80 && r.height >= 80 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
        };
        const zoomOn = typeof Prep !== 'undefined' && Prep.isZoomOn();
        if (!zoomOn) {
            setStatus('🔎 Ative o Bubble Zoom do Ink na página atual antes de usar o Upscale.');
            return;
        }
        const viewportCenterX = innerWidth / 2, viewportCenterY = innerHeight / 2;
        const candidates = [...document.images].filter(img => visible(img) && !img.closest('#ink-panel,#ink-news,#ink-auto-row'))
            .map(img => {
                const r = img.getBoundingClientRect();
                const ix = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
                const iy = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
                const cx = Math.max(r.left, Math.min(viewportCenterX, r.right));
                const cy = Math.max(r.top, Math.min(viewportCenterY, r.bottom));
                const centerDistance = Math.hypot(cx - viewportCenterX, cy - viewportCenterY);
                return { img, area: ix * iy, centerDistance, containsCenter: r.left <= viewportCenterX && r.right >= viewportCenterX && r.top <= viewportCenterY && r.bottom >= viewportCenterY };
            }).filter(x => x.area > 0)
            .sort((a,b) => Number(b.containsCenter)-Number(a.containsCenter) || b.area-a.area || a.centerDistance-b.centerDistance);
        const current = candidates[0] && candidates[0].img;
        if (!current) {
            setStatus('🖼️ Não encontrei a imagem da página atual visível no modo Zoom.');
            return;
        }
        const old = $('ink-upscale-dialog'); if (old) old.remove();
        const active = window.__inkUpscaleActive;
        const alreadyApplied = !!(active && active.img === current);
        let pendingUrl = '';
        const overlay = document.createElement('div');
        overlay.id = 'ink-upscale-dialog';
        overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true');
        overlay.setAttribute('aria-label','Upscale da página atual');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#080812dd;display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box';
        const panel = document.createElement('div');
        panel.style.cssText = 'width:min(560px,100%);max-height:90vh;overflow:auto;background:#171626;color:#f5f3ff;border:1px solid #8b7cff88;border-radius:18px;padding:18px;box-sizing:border-box;font:14px/1.45 system-ui,sans-serif';
        const h = document.createElement('h2'); h.textContent = '🖼️ Upscale · página atual'; h.style.cssText = 'font-size:19px;margin:0 0 8px';
        const p = document.createElement('p'); p.textContent = 'A imagem ampliada será aplicada diretamente no leitor, substituindo a imagem atual apenas nesta página. Nada é baixado ou enviado a servidores.'; p.style.cssText = 'color:#c9c5df;margin:0 0 12px';
        const dimensions = document.createElement('p'); dimensions.textContent = 'Imagem atual: '+current.naturalWidth+'×'+current.naturalHeight+' px'; dimensions.style.cssText='color:#c9c5df;margin:0 0 10px';
        const label = document.createElement('label'); label.textContent='Ampliação'; label.style.cssText='display:block;font-weight:700;margin:2px 0 6px';
        const scale = document.createElement('select'); scale.style.cssText='width:100%;padding:11px;border-radius:10px;background:#242238;color:#fff;border:1px solid #625b83;margin-bottom:12px';
        [['2','2×'],['3','3×']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;scale.appendChild(o);});
        const status=document.createElement('p'); status.setAttribute('role','status'); status.style.cssText='color:#c9c5df;min-height:20px;margin:8px 0'; status.textContent=alreadyApplied?'Esta imagem já está ampliada. Você pode restaurar o original.':'Interpolação de alta qualidade; não é super-resolução por IA.';
        const row=document.createElement('div'); row.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin-top:12px';
        const run=document.createElement('button'); run.type='button'; run.textContent=alreadyApplied?'Já ampliada':'✨ Ampliar e aplicar no leitor'; run.disabled=alreadyApplied; run.style.cssText='flex:2;min-height:44px;border:0;border-radius:11px;background:#7565d9;color:white;font-weight:800;padding:10px';
        const restore=document.createElement('button'); restore.type='button'; restore.textContent='↩ Restaurar original'; restore.hidden=!(active && active.img===current); restore.style.cssText='flex:1;min-height:44px;border:1px solid #625b83;border-radius:11px;background:#29263d;color:#fff;padding:10px';
        const close=document.createElement('button'); close.type='button'; close.textContent='Fechar'; close.style.cssText='min-height:44px;border:1px solid #625b83;border-radius:11px;background:#29263d;color:#fff;padding:10px 16px';
        const cleanup=()=>{if(pendingUrl)URL.revokeObjectURL(pendingUrl);overlay.remove();};
        close.addEventListener('click',cleanup); overlay.addEventListener('click',e=>{if(e.target===overlay)cleanup();});
        restore.addEventListener('click',()=>{
            const state=window.__inkUpscaleActive;
            if(!state || state.img!==current)return;
            if(state.src===null)current.removeAttribute('src');else current.setAttribute('src',state.src);
            if(state.srcset===null)current.removeAttribute('srcset');else current.setAttribute('srcset',state.srcset);
            if(state.sizes===null)current.removeAttribute('sizes');else current.setAttribute('sizes',state.sizes);
            state.sources.forEach(x=>{if(x.srcset===null)x.el.removeAttribute('srcset');else x.el.setAttribute('srcset',x.srcset);});
            URL.revokeObjectURL(state.url);
            window.__inkUpscaleActive=null;
            status.textContent='✓ Imagem original restaurada no leitor.';
            restore.hidden=true;run.disabled=false;run.textContent='✨ Ampliar e aplicar no leitor';
            dimensions.textContent='Imagem original: '+current.naturalWidth+'×'+current.naturalHeight+' px';
        });
        run.addEventListener('click',async()=>{
            const factor=Number(scale.value);
            if(![2,3].includes(factor))return;
            if(!current.isConnected || !current.complete || !current.naturalWidth) { status.textContent='⚠ A página mudou ou a imagem foi descarregada. Feche e abra o Upscale novamente.'; return; }
            const w=current.naturalWidth*factor,hgt=current.naturalHeight*factor;
            if(w>8000||hgt>8000||w*hgt>32000000){status.textContent='⚠ Limite seguro: 32 megapixels e 8.000 px por lado. Reduza a ampliação ou escolha uma imagem menor.';return;}
            run.disabled=true;run.textContent='⏳ Ampliando…';
            try{
                const canvas=document.createElement('canvas');canvas.width=w;canvas.height=hgt;
                const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Canvas 2D indisponível.');
                ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
                // Tenta recarregar a mesma imagem com CORS anônimo. Só funciona se o host autorizar.
                let upscaleSource=current;
                try {
                    const corsImage=new Image();
                    corsImage.crossOrigin='anonymous';
                    if(current.referrerPolicy)corsImage.referrerPolicy=current.referrerPolicy;
                    corsImage.src=current.currentSrc||current.src;
                    await corsImage.decode();
                    upscaleSource=corsImage;
                } catch(corsLoadError) {
                    // Fallback para imagens que não precisam de CORS.
                }
                try {
                    ctx.drawImage(upscaleSource,0,0,w,hgt);
                } catch(drawError) {
                    if(drawError && (drawError.name==='SecurityError' || /taint|cross-origin|cross origin/i.test(String(drawError.message||'')))) {
                        throw Error('O servidor desta página bloqueia o acesso do Canvas (CORS). O Upscale só funciona quando a hospedagem da imagem permite CORS; não é possível contornar isso com segurança pelo userscript.');
                    }
                    throw drawError;
                }
                const blob=await new Promise((resolve,reject)=>{try{canvas.toBlob(b=>b?resolve(b):reject(Error('Falha ao gerar imagem.')),'image/png');}catch(e){reject(e);}});
                pendingUrl=URL.createObjectURL(blob);
                const previous=window.__inkUpscaleActive;
                if(previous){
                    // Restaura a imagem anterior antes de revogar seu Blob URL.
                    // Sem isso, a página antiga pode ficar em branco ao ampliar outra.
                    try {
                        const oldImg=previous.img;
                        if(oldImg && oldImg.isConnected){
                            if(previous.src===null)oldImg.removeAttribute('src');else oldImg.setAttribute('src',previous.src);
                            if(previous.srcset===null)oldImg.removeAttribute('srcset');else oldImg.setAttribute('srcset',previous.srcset);
                            if(previous.sizes===null)oldImg.removeAttribute('sizes');else oldImg.setAttribute('sizes',previous.sizes);
                            (previous.sources||[]).forEach(x=>{
                                if(!x.el || !x.el.isConnected)return;
                                if(x.srcset===null)x.el.removeAttribute('srcset');else x.el.setAttribute('srcset',x.srcset);
                            });
                        }
                    } catch(e) { logErr('upscale-restaurar-anterior',e); }
                    try { URL.revokeObjectURL(previous.url); } catch(e) {}
                    window.__inkUpscaleActive=null;
                }
                const picture=current.closest('picture');
                const sources=picture?[...picture.querySelectorAll('source')].map(el=>({el,srcset:el.getAttribute('srcset')})):[];
                const state={img:current,src:current.getAttribute('src'),srcset:current.getAttribute('srcset'),sizes:current.getAttribute('sizes'),sources,url:pendingUrl};
                window.__inkUpscaleActive=state;
                if(picture)sources.forEach(x=>x.el.removeAttribute('srcset'));
                current.removeAttribute('srcset');current.removeAttribute('sizes');
                current.src=pendingUrl;
                pendingUrl='';
                restore.hidden=false;
                dimensions.textContent='Imagem ampliada: '+w+'×'+hgt+' px';
                status.textContent='✓ Upscale aplicado diretamente no leitor. A imagem original pode ser restaurada por este painel.';
                run.textContent='✓ Aplicado no leitor';run.disabled=true;
            }catch(e){logErr('upscale-imagem',e);status.textContent='⚠ Não foi possível ampliar. A imagem pode bloquear o Canvas por CORS; tente novamente.';run.disabled=false;run.textContent='✨ Ampliar e aplicar no leitor';}
        });
        row.append(run,restore,close);panel.append(h,p,dimensions,label,scale,status,row);overlay.appendChild(panel);document.body.appendChild(overlay);scale.focus();
    }

    /* ================================================================== *
     * 13a. CLTIZINHA NEURAL — MLP local treinável + ponte híbrida opcional
     * Rede neural real (6 entradas, 8 neurônios ocultos, 1 saída), treino supervisionado local.
     * A nuvem só recebe pesos agregados após clique e confirmação; depende do suporte do Worker.
     * ================================================================== */
    (() => {
        const KEY = 'ink_clt_repair_learning_v1';
        const load = () => {
            try {
                const v = JSON.parse(localStorage.getItem(KEY) || '{}');
                return v && typeof v === 'object' && Array.isArray(v.runs) ? v : { runs: [] };
            } catch (e) { return { runs: [] }; }
        };
        const save = data => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { } };
        const INPUTS = 6, START_HIDDEN = 100, MAX_HIDDEN = 256;
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
        const sigmoid = x => 1 / (1 + Math.exp(-clamp(x, -30, 30)));
        const architecture = size => 'clt-mlp-6x' + size + 'x1-v1';
        const hiddenSize = m => m && Array.isArray(m.w1) && Array.isArray(m.w1[0]) ? m.w1[0].length : 0;
        function freshModel(size = START_HIDDEN) {
            let seed = 49731 + size;
            const rand = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.4; };
            return { arch: architecture(size), w1: Array.from({length: INPUTS}, () => Array.from({length: size}, rand)),
                b1: Array(size).fill(0), w2: Array.from({length: size}, rand), b2: 0, trainedSamples: 0 };
        }
        function validModel(m) {
            const size = hiddenSize(m);
            return !!(m && size >= START_HIDDEN && size <= MAX_HIDDEN &&
                m.arch === architecture(size) && Array.isArray(m.w1) && m.w1.length === INPUTS &&
                m.w1.every(row => Array.isArray(row) && row.length === size) &&
                Array.isArray(m.b1) && m.b1.length === size &&
                Array.isArray(m.w2) && m.w2.length === size && Number.isFinite(m.b2) &&
                [...m.w1.flat(), ...m.b1, ...m.w2].every(Number.isFinite));
        }
        function migrateModel(m) {
            if (!m || m.arch !== 'clt-mlp-6x8x1-v1' || !Array.isArray(m.w1) ||
                m.w1.length !== INPUTS || !m.w1.every(row => Array.isArray(row) && row.length === 8) ||
                !Array.isArray(m.b1) || m.b1.length !== 8 ||
                !Array.isArray(m.w2) || m.w2.length !== 8 || !Number.isFinite(m.b2)) return null;
            const next = freshModel();
            next.w2.fill(0);
            for (let i=0;i<INPUTS;i++) for (let j=0;j<8;j++) next.w1[i][j] = m.w1[i][j];
            for (let j=0;j<8;j++) { next.b1[j] = m.b1[j]; next.w2[j] = m.w2[j]; }
            next.b2 = m.b2;
            next.trainedSamples = Number.isSafeInteger(m.trainedSamples) ? m.trainedSamples : 0;
            return next;
        }
        function expandModel(m) {
            const oldSize = hiddenSize(m), newSize = Math.min(MAX_HIDDEN, oldSize + 16);
            if (newSize <= oldSize) return m;
            const next = freshModel(newSize);
            next.w2.fill(0);
            for (let i=0;i<INPUTS;i++) for (let j=0;j<oldSize;j++) next.w1[i][j] = m.w1[i][j];
            for (let j=0;j<oldSize;j++) { next.b1[j] = m.b1[j]; next.w2[j] = m.w2[j]; }
            next.b2 = m.b2;
            next.trainedSamples = m.trainedSamples || 0;
            return next;
        }
        function forward(m, x) {
            const h = m.b1.map((b,j) => Math.tanh(b + x.reduce((sum,v,i) => sum + v*m.w1[i][j], 0)));
            return { h, y: sigmoid(m.b2 + h.reduce((sum,v,j) => sum + v*m.w2[j], 0)) };
        }
        function trainModel(data) {
            const samples = data.runs.filter(r => r && r.verified && Array.isArray(r.features) &&
                r.features.length === INPUTS && Number.isFinite(r.target));
            let m = validModel(data.model) ? data.model : (migrateModel(data.model) || freshModel());
            const size = hiddenSize(m);
            for (let epoch=0; epoch<18; epoch++) for (const sample of samples) {
                const x = sample.features.map(v => clamp(v, 0, 1));
                const {h,y} = forward(m,x), target = sample.target ? 1 : 0;
                const deltaOut = y - target, lr = 0.035;
                const deltaHidden = h.map((v,j) => deltaOut*m.w2[j]*(1-v*v));
                for (let j=0;j<size;j++) m.w2[j] -= lr*deltaOut*h[j];
                m.b2 -= lr*deltaOut;
                for (let i=0;i<INPUTS;i++) for (let j=0;j<size;j++) m.w1[i][j] -= lr*deltaHidden[j]*x[i];
                for (let j=0;j<size;j++) m.b1[j] -= lr*deltaHidden[j];
            }
            m.trainedSamples = samples.length;
            // Só amplia após pelo menos 32 exemplos verificados e erro médio ainda elevado.
            if (samples.length >= 32 && size < MAX_HIDDEN) {
                const meanError = samples.reduce((sum, sample) => {
                    const x = sample.features.map(v => clamp(v, 0, 1));
                    return sum + Math.abs(forward(m, x).y - (sample.target ? 1 : 0));
                }, 0) / samples.length;
                if (meanError > 0.28) m = expandModel(m);
            }
            data.model = m;
            return m;
        }
        function makeFeatures(snap, priorRuns) {
            const total = Math.max(1, snap.images);
            const prior = priorRuns.filter(r => r && r.verified);
            const successRate = prior.length ? prior.filter(r => r.improved).length/prior.length : 0;
            return [clamp(snap.broken/total,0,1), clamp(snap.pending/total,0,1),
                clamp(snap.loaded/total,0,1), clamp(snap.images/100,0,1),
                clamp(snap.broken/20,0,1), clamp(successRate,0,1)];
        }
        const snapshot = () => {
            try {
                const x = inspectComicPages();
                return { path: location.pathname, at: Date.now(), images: x.images.length,
                    loaded: x.loaded.length, broken: x.broken.length, pending: x.pending.length };
            } catch (e) { return null; }
        };
        const original = repairComicImages;
        repairComicImages = async function () {
            const before = snapshot();
            const started = Date.now();
            await original.apply(this, arguments);
            const after = snapshot();
            if (!before || !after || before.path !== after.path) {
                setStatus('🧠 Comparação não concluída: a página mudou ou o diagnóstico não ficou disponível.');
                return;
            }
            const verified = after.broken < before.broken ||
                (before.broken === 0 && after.broken === 0 && after.pending <= before.pending &&
                 after.loaded >= before.loaded && after.images === before.images);
            const improved = after.broken < before.broken ||
                (after.pending < before.pending && after.loaded >= before.loaded);
            const data = load();
            const features = makeFeatures(before, data.runs);
            const record = {
                at: Date.now(), path: before.path, duration: Date.now() - started,
                before: { images: before.images, loaded: before.loaded, broken: before.broken, pending: before.pending },
                after: { images: after.images, loaded: after.loaded, broken: after.broken, pending: after.pending },
                features, target: improved ? 1 : 0,
                improved, verified, outcome: improved ? 'melhorou' : verified ? 'estável' : 'não confirmado'
            };
            data.runs.unshift(record);
            data.runs = data.runs.slice(0, 120);
            data.stats = {
                total: data.runs.length,
                improved: data.runs.filter(x => x.improved).length,
                verified: data.runs.filter(x => x.verified).length
            };
            const model = trainModel(data);
            const prediction = forward(model, features).y;
            save(data);
            const priorWins = data.runs.slice(1).filter(x => x.improved).length;
            const neuralText = model.trainedSamples >= 8
                ? ' Rede neural (' + hiddenSize(model) + ' neurônios): ' + Math.round(prediction*100) + '% de chance estimada de melhora.'
                : ' Rede neural (' + hiddenSize(model) + ' neurônios) treinando: ' + model.trainedSamples + '/8 exemplos verificados.';
            const result = improved ? '✓ Comparação: houve melhora observável.' :
                verified ? '✓ Comparação: estado permaneceu estável; não havia falha para corrigir.' :
                '⚠ Comparação: não consegui confirmar que a correção funcionou.';
            setStatus(result + ' Antes: ' + before.broken + ' imagem(ns) quebrada(s), ' +
                before.pending + ' carregando. Depois: ' + after.broken + ' quebrada(s), ' +
                after.pending + ' carregando. Aprendizado local: ' + data.stats.total +
                ' reparo(s), ' + data.stats.improved + ' com melhora observada.' +
                (priorWins ? ' Histórico usado para comparar resultados anteriores.' : ' Ainda reunindo histórico.') + neuralText);
            window.__inkCltRepairLearning = { latest: record, stats: data.stats, history: data.runs };
            window.__inkCltNeural = { arch: model.arch, hiddenNeurons: hiddenSize(model), trainedSamples: model.trainedSamples, prediction: model.trainedSamples >= 8 ? prediction : null, model };
        };
        const initial = load();
        const initialModel = validModel(initial.model) ? initial.model : (migrateModel(initial.model) || freshModel());
        if (!validModel(initial.model) && migrateModel(initial.model)) { initial.model = initialModel; save(initial); }
        window.__inkCltNeural = { arch: initialModel.arch, hiddenNeurons: hiddenSize(initialModel), trainedSamples: initialModel.trainedSamples || 0, prediction: null, model: initialModel };
        window.__inkCltRepairLearning = { stats: initial.stats || { total: initial.runs.length, improved: 0, verified: 0 } };
        document.addEventListener('click', async event => {
            const button = event.target && event.target.closest ? event.target.closest('#ink-clt-neural-sync') : null;
            if (!button) return;
            const current = load(), model = validModel(current.model) ? current.model : (migrateModel(current.model) || freshModel());
            if (!model.trainedSamples) { setStatus('🧠 Ainda não há exemplos suficientes para sincronizar o modelo.'); return; }
            if (!window.confirm('Enviar somente os pesos da rede neural e a quantidade de exemplos para o servidor Cltizinha? Nenhum histórico bruto será enviado.')) return;
            const endpoint = window.__INK_CLTIZINHA_API;
            if (!endpoint) { setStatus('☁️ Servidor neural ainda não configurado nesta versão.'); return; }
            button.disabled = true;
            try {
                const response = await fetch(endpoint, { method:'POST', headers:{'Content-Type':'application/json'},
                    body: JSON.stringify({ action:'neural_sync', architecture:model.arch, model:{w1:model.w1,b1:model.b1,w2:model.w2,b2:model.b2}, sample_count:model.trainedSamples }) });
                const payload = await response.json().catch(() => ({}));
                if (!response.ok || payload.neural_sync !== true)
                    throw new Error(payload.erro || 'O servidor ainda não confirmou suporte ao protocolo neural.');
                setStatus('☁️ Pesos enviados; servidor confirmou o recebimento. O modelo local foi preservado.');
            } catch (error) {
                setStatus('☁️ Sincronização indisponível: ' + String(error.message || error) + ' O cérebro local continua funcionando.');
            } finally { button.disabled = false; }
        });
    })();

    /* ================================================================== *
     * 13b. CLTIZINHA AUTOMÁTICA — Bubble Zoom em uma única guia do Ink
     * ================================================================== */
    const ComicAutoRepair = (() => {
        const CHANNEL = 'ink-cltizinha-single-tab-v1';
        const tabId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() :
            'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        let channel = null, startedAt = Date.now(), busy = false, lastPageKey = '', activeChapterKey = '', completedChapterKey = '';
        const peers = new Map();

        function start() {
            if (!('BroadcastChannel' in window)) return;
            try {
                channel = new BroadcastChannel(CHANNEL);
                channel.addEventListener('message', e => {
                    const msg = e.data || {};
                    if (!msg.id || msg.id === tabId) return;
                    if (msg.type === 'bye') { peers.delete(msg.id); return; }
                    if (msg.type !== 'ping') return;
                    const firstSeen = !peers.has(msg.id);
                    peers.set(msg.id, Date.now());
                    if (firstSeen) channel.postMessage({ type: 'ping', id: tabId });
                });
                channel.postMessage({ type: 'ping', id: tabId });
                window.addEventListener('pagehide', () => {
                    try { channel && channel.postMessage({ type: 'bye', id: tabId }); } catch (e) { }
                }, { once: true });
                setInterval(tick, 1500);
            } catch (e) { logErr('cltizinha-guia-unica', e); channel = null; }
        }

        async function tick() {
            if (!channel || busy) return;
            if (SAFE) return; // modo seguro pausa reparos automáticos até a próxima inicialização estável.
            const now = Date.now();
            for (const [id, seen] of peers) if (now - seen > 6500) peers.delete(id);
            channel.postMessage({ type: 'ping', id: tabId });
            const singleTab = now - startedAt > 1800 && peers.size === 0;
            if (!location.pathname.startsWith('/ler/')) {
                activeChapterKey = '';
                completedChapterKey = '';
                lastPageKey = '';
                return;
            }
            const chapterKey = location.pathname;
            if (chapterKey !== activeChapterKey) {
                activeChapterKey = chapterKey;
                completedChapterKey = '';
                lastPageKey = '';
            }
            if (!singleTab || completedChapterKey === chapterKey) return;
            const pageKey = Prep.currentPageKey();
            if (!pageKey || pageKey === lastPageKey) return;
            busy = true;
            try {
                setStatus('🔧 Ativando Bubble Zoom e verificando esta página…');
                const enabled = await Prep.enableZoom();
                if (!enabled || !Prep.isZoomOn()) {
                    setStatus('⚠ Não consegui confirmar a ativação do Bubble Zoom nesta página.');
                    return;
                }
                lastPageKey = pageKey;
                await sleep(300);
                if (peers.size === 0 && location.pathname.startsWith('/ler/')) {
                    const result = await Prep.repairCurrentPage();
                    if (result === 'ok' || result === 'vazia') {
                        const progress = Prep.currentPageProgress();
                        if (progress && progress.p >= progress.pt) {
                            completedChapterKey = chapterKey;
                            setStatus('✓ Capítulo concluído no reparo. Parei a correção e vou aguardar você pedir novamente.');
                        } else {
                            setStatus(result === 'ok' ? '✓ Bubble Zoom: balões desta página organizados.' :
                                '✓ Bubble Zoom: nenhum balão para organizar nesta página.');
                        }
                    }
                }
            } catch (e) {
                if (e && (e.name === 'AbortError' || e.message === 'parado')) {
                    setStatus('⏹ Reparo automático interrompido; nenhuma falha de sistema foi registrada.');
                } else {
                    logErr('cltizinha-reparo-automatico', e);
                }
            }
            finally { busy = false; }
        }

        start();
        return { get available() { return !!channel; } };
    })();

    /* ================================================================== *
     * 14. PAINEL
     * ================================================================== */
    function buildPanel() {
        if ($('ink-panel')) return;
        const u = document.createElement('div');
        u.id = 'ink-panel';
        const touchLayout = innerWidth < 700 || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        u.classList.add(touchLayout ? 'mob' : 'cmp'); // Detecta celular também quando o viewport CSS é ampliado pelo navegador. (compacto)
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
  <div id="ink-safe-banner" class="ia-statbox" role="alert" aria-live="assertive" hidden style="margin:8px 0;border-color:#e0a43b">⚠ Modo seguro ativo: alguns ajustes automáticos do site estão pausados por segurança. <button id="ink-safe-disable" type="button" class="ia-chip" style="margin-top:8px;width:100%">Desativar modo seguro e recarregar</button></div>
  <div class="ia-status" id="ink-status" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="ia-tabs">
    <button class="ia-tab" data-tab="read">📖 Ler</button>
    <button class="ia-tab" data-tab="music">🎵 Música</button>
    <button class="ia-tab" data-tab="tune">🎚 Ajustes</button>
    <button class="ia-tab" data-tab="more">⚙ Mais</button>
  </div>

  



  

  

  <div class="ia-pane" data-pane="read">
    <button class="ia-cont" id="ink-cont" hidden><span></span></button>
    <div class="ia-progress" id="ink-progress-wrap" hidden role="progressbar" aria-label="Progresso do capítulo" aria-valuemin="0" aria-valuemax="100">
      <div class="ia-progress-label" id="ink-progress-label"></div>
      <div class="ia-progress-track"><div class="ia-progress-fill" id="ink-progress-fill"></div></div>
    </div>
    <button class="ia-go" id="ink-go">${ICO.play}<span>Ler sozinho</span></button>
    <div class="ia-row"><button class="ia-chip" id="ink-repair-page" type="button" style="width:100%;min-height:44px;border:1px solid #8b7cff;color:#e8e5ff;font-weight:800">🔧 Reparar bolhas desta página</button></div>
    <div class="ia-row"><button class="ia-chip" id="ink-upscale-open" type="button" style="width:100%;min-height:44px;border:1px solid #58bfa0;color:#d9fff2;font-weight:800">✨ Upscale · ampliar imagens</button></div>
    <div class="ia-row" id="ink-tmj-row" hidden><button class="ia-chip" id="ink-tmj-sort" title="Organiza e salva automaticamente todas as páginas do capítulo com a ordem Turma da Mônica Jovem" style="background:#168c73;color:#fff;font-weight:800">⚡ TMJ automático · capítulo inteiro</button></div>
    <div id="ink-tmj-status" style="font-size:.85em;line-height:1.35;color:#8fd9c1"></div>
    <div class="ia-row" id="ink-marvel-row" hidden><button class="ia-chip" id="ink-marvel-sort" type="button" title="Organiza e salva o capítulo com ordem ocidental de HQ Marvel (esquerda→direita)" style="background:#e23636;color:#fff;font-weight:800">🦸 Auto Marvel · capítulo inteiro</button></div>
    <div id="ink-marvel-status" style="font-size:.85em;line-height:1.35;color:#ffb4b4"></div>
    <div class="ia-row" id="ink-brasil-row" hidden><button class="ia-chip" id="ink-brasil-sort" type="button" title="Organiza e salva o capítulo com ordem de HQ brasileira (esquerda→direita)" style="background:#009c3b;color:#fff;font-weight:800">🇧🇷 Auto HQ BR · capítulo inteiro</button></div>
    <div id="ink-brasil-status" style="font-size:.85em;line-height:1.35;color:#9dffb8"></div>
    <div id="ink-prep-st" style="font-size:.85em;line-height:1.35"></div>
    <div id="ink-prep-progress" class="ia-statbox" hidden></div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-spd-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-spd">1.5×</span>
      <button class="ia-chip" id="ink-spd+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-grid four">
      <button class="ia-chip" id="ink-manga" title="HQ → Mangá → Vertical">${ICO.book}<span>Mangá</span></button>
      <button class="ia-chip" id="ink-auto">✓<span>Auto-próx</span></button>
      <button class="ia-chip" id="ink-voice">${ICO.voice}<span>Voz</span></button>
      <button class="ia-chip" id="ink-eye">🌙<span>Olho</span></button>
    </div>
    <details class="ia-fold">
      <summary>Mais atalhos</summary>
      <div class="ia-grid">
        <button class="ia-chip" id="ink-perf">⚡<span>Leve</span></button>
        <button class="ia-chip" id="ink-anx">😬<span id="ink-anx-l">Ansiedade</span></button>
        <button class="ia-chip" id="ink-full">⛶<span>Tela cheia</span></button>
        <button class="ia-chip" id="ink-girl">👧<span>Menina</span></button>
        <button class="ia-chip" id="ink-sharec">🔗<span>Compartilhar</span></button>
        <button class="ia-chip" id="ink-skipintro" title="Fecha avisos e novidades que o site abre ao entrar">⏭<span>Pular telas</span></button>
        <button class="ia-chip" id="ink-tmj-mode" title="Força o modo Turma da Mônica Jovem só nesta obra">🟢<span>TMJ: Auto</span></button>
        <button class="ia-chip" id="ink-prep-autostart" title="Prepara e salva automaticamente o capítulo ao abrir HQ ou mangá">🧰<span>Auto-preparar</span></button>
        <button class="ia-chip" id="ink-tmj-autostart" title="Inicia o preparo automaticamente ao abrir capítulo TMJ">🚀<span>Auto-início</span></button>
        <button class="ia-chip" id="ink-tmj-ocr" title="Usa OCR opcional para conferir cobertura de texto; não muda a ordem">🔎<span>OCR auxiliar</span></button>
        <button class="ia-chip" id="ink-tmj-fast" title="Reduz pausas entre operações, mantendo verificações">⚡<span>Rápido</span></button>
        <button class="ia-chip" id="ink-tmj-review" title="Pausa quando as posições sugerem ordens diferentes">🛡<span>Revisar dúvidas</span></button>
        <button class="ia-chip" id="ink-tmj-report" title="Exporta o histórico de organização">📄<span>Relatório</span></button>
      </div>
    </details>
  </div>

    <details class="ia-fold">
      <summary>🔔 Notificações</summary>
      <div class="ia-mstat">Escolha quais avisos aparecem no Ink Leitor. As notificações na tela não interrompem a leitura.</div>
      <div class="ia-row"><button class="ia-chip" id="ink-notify-enabled">🔔 Avisos na tela</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-notify-errors">⚠ Erros</button><button class="ia-chip" id="ink-notify-updates">⬆ Atualizações</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-notify-connection">🌐 Conexão</button><button class="ia-chip" id="ink-notify-desktop">🖥 Notificação do navegador</button></div>
      <div class="ia-row"><button class="ia-chip" id="ink-notify-test">✓ Testar aviso</button></div>
      <div class="ia-mstat" id="ink-notify-status">Notificações do navegador só aparecem se a permissão já estiver concedida nas configurações do site.</div>
    </details>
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
    <div class="ia-skins">
      ${SKINS.map(k => `<button class="ia-skin" data-skin="${k.id}">${k.emo} ${k.nome}</button>`).join('')}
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
    <div class="ia-row"><button class="ia-chip" id="ink-automin" title="Minimiza o painel sozinho quando a leitura começa">🗕 Min. ao ler</button></div>
    <div class="ia-sec">Idioma do OCR / voz</div>
    <select class="ia-inp" id="ink-ocrl"></select>
    </details>
    <details class="ia-fold">
      <summary>🤖 Automação</summary>
    <div class="ia-row"><button class="ia-chip" id="ink-autostart" title="Começa a ler sozinho ao abrir um capítulo">▶ Auto-iniciar</button></div>
    <div class="ia-row"><button class="ia-chip" id="ink-retrystuck" title="Se travar, esquece o gesto e tenta outro">🔄 Recuperar trava</button></div>
    <div class="ia-sec">Tempo entre balões</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-dwell-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-dwell">1.0×</span>
      <button class="ia-chip" id="ink-dwell+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-sec">Pausa após toque (s)</div>
    <div class="ia-row ia-step">
      <button class="ia-chip" id="ink-pause-" aria-label="Diminuir">−</button>
      <span class="ia-val" id="ink-pause">1.8s</span>
      <button class="ia-chip" id="ink-pause+" aria-label="Aumentar">+</button>
    </div>
    <div class="ia-row"><button class="ia-chip" id="ink-forget" title="Esquece o gesto de virar página e reaprende">♻ Resetar método</button></div>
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
Alt+Shift+ponto / vírgula: mais / menos velocidade</div>
    </details>
    <details class="ia-fold" id="ink-diag-fold">
      <summary>🩺 Diagnóstico e estabilidade</summary>
      <div class="ia-statbox" id="ink-diag" aria-live="polite">Carregando diagnóstico…</div>
      <div class="ia-row">
        <button class="ia-chip" id="ink-diag-copy">📋 Copiar diagnóstico</button>
      </div>
    </details>
    <details class="ia-fold">
      <summary>💾 Backup</summary>
    <textarea class="ia-inp" id="ink-bk" spellcheck="false" placeholder="Exporte aqui, ou cole um backup e toque em Importar"></textarea>
    <div class="ia-row">
      <button class="ia-chip" id="ink-bk-ex">💾 Exportar</button>
      <button class="ia-chip" id="ink-bk-im">📥 Importar</button>
    </div>
    </details>
  </div>
</div>`;
        // Mantém o painel fora de contextos de empilhamento e recortes criados pelo site.
        (document.documentElement || document.body).appendChild(u);

        if (SAFE) {
            const banner = $('ink-safe-banner');
            if (banner) banner.hidden = false;
            setStatus('⚠ Modo seguro ativado: recursos que alteram o site estão pausados. Você pode desativá-lo no aviso do painel.');
        }
        const safeDisable = $('ink-safe-disable');
        if (safeDisable) safeDisable.onclick = () => {
            SAFE_STATE.remove('safe'); SAFE_STATE.remove('retry');
            setStatus('Modo seguro desativado. Recarregando para restaurar os recursos…');
            location.reload();
        };

        // ---- Handlers ----
        $('ink-go').onclick = () => { if (Prep.on) setStatus('⚠ Espere o preparo terminar ou pare-o'); else if (running) stop('Parado.'); else mainLoop(); };
        $('ink-mini-go').onclick = $('ink-go').onclick;
        $('ink-repair-page').onclick = guard('repair.comic', repairComicImages);
        $('ink-upscale-open').onclick = guard('ink.upscale-open', openUpscaleDialog);
        $('ink-tmj-sort').onclick = () => {
            const b = $('ink-tmj-sort');
            if (!b || b.disabled) return;
            if (!BubbleSorter.isTMJWork()) { setStatus('⚠ Abra um capítulo de Turma da Mônica Jovem'); return; }
            // Um toque prepara o capítulo inteiro; o script organiza e salva cada página.
            Prep.startTMJ();
        };
        $('ink-marvel-sort').onclick = () => {
            const b = $('ink-marvel-sort');
            if (!b || b.disabled) return;
            const isMarvel = BubbleSorter.isMarvelWork && BubbleSorter.isMarvelWork();
            if (!isMarvel && !(cfg.prep && cfg.prep.manga === false && cfg.prep.tmj !== true)) {
                setStatus('⚠ Abra um capítulo Marvel (título precisa ser reconhecido pelo banco local)');
                return;
            }
            Prep.startMarvel();
        };
        $('ink-brasil-sort').onclick = () => {
            const b = $('ink-brasil-sort');
            if (!b || b.disabled) return;
            const isBr = BubbleSorter.isBrasilWork && BubbleSorter.isBrasilWork();
            if (!isBr && !(cfg.prep && cfg.prep.manga === false && cfg.prep.tmj !== true)) {
                setStatus('⚠ Abra um capítulo de HQ brasileira reconhecida (ex.: Turma da Mônica)');
                return;
            }
            Prep.startBrasil();
        };
        $('ink-tmj-mode').onclick = () => {
            const mode = BubbleSorter.cycleTMJMode(); refreshPanel();
            const label = mode === 'on' ? 'Sim (forçado)' : mode === 'off' ? 'Não (desativado)' : 'Automático';
            setStatus('TMJ nesta obra: ' + label);
        };
        $('ink-prep-autostart').onclick = () => { cfg.prepAutoStart = !cfg.prepAutoStart; saveCfg(); refreshPanel(); setStatus(cfg.prepAutoStart ? '🧰 Preparar capítulo iniciará automaticamente ao abrir HQ ou mangá' : 'Auto-preparar desligado'); };
        $('ink-tmj-autostart').onclick = () => { cfg.tmjAutoStart = !cfg.tmjAutoStart; saveCfg(); refreshPanel(); setStatus(cfg.tmjAutoStart ? '🚀 Preparo TMJ iniciará ao abrir um capítulo reconhecido' : 'Auto-início TMJ desligado'); };
        $('ink-tmj-ocr').onclick = () => { cfg.tmjOcrAssist = !cfg.tmjOcrAssist; saveCfg(); refreshPanel(); setStatus(cfg.tmjOcrAssist ? '🔎 OCR auxiliar ligado (requer Tesseract/captura da extensão)' : 'OCR auxiliar desligado'); };
        $('ink-tmj-fast').onclick = () => { cfg.tmjFast = !cfg.tmjFast; saveCfg(); refreshPanel(); setStatus(cfg.tmjFast ? '⚡ Pausas curtas; verificações de segurança continuam' : 'Modo seguro de velocidade ativado'); };
        $('ink-tmj-review').onclick = () => { cfg.tmjReviewAmbiguous = !cfg.tmjReviewAmbiguous; saveCfg(); refreshPanel(); setStatus(cfg.tmjReviewAmbiguous ? '🛡 Páginas ambíguas ficam para revisão' : '⚠ Revisão de ambiguidade desativada'); };
        $('ink-tmj-report').onclick = () => Prep.exportReport();
        $('ink-upd-chk').onclick = () => checkUpdate(true);
        
        // (Handlers da Cltizinha removidos)
        $('ink-news-btn').onclick = () => openNews();
        $('ink-min').onclick = () => { cfg.min = !cfg.min; saveCfg(); applyMin(); };
        $$('[data-tab]', u).forEach(b => b.onclick = () => { cfg.tab = b.dataset.tab; saveCfg(); applyTab(); });
        $('ink-cont').onclick = goContinue;
        $('ink-spd-').onclick = () => setSpeed(-1);
        $('ink-spd+').onclick = () => setSpeed(1);
        // Cicla HQ → Mangá (RTL) → Vertical (webtoon) → HQ
        $('ink-manga').onclick = () => {
            if (!cfg.manga && !cfg.vert) { cfg.manga = true; cfg.vert = false; }
            else if (cfg.manga && !cfg.vert) { cfg.manga = true; cfg.vert = true; }
            else { cfg.manga = false; cfg.vert = false; }
            saveCfg(); workSave(); OrderBar.sync(); refreshPanel();
            setStatus(cfg.vert ? '↕ Vertical/webtoon' : cfg.manga ? '📖 Mangá (direita→esquerda)' : '📚 HQ (esquerda→direita)');
        };
        $('ink-auto').onclick = () => { cfg.auto = !cfg.auto; saveCfg(); refreshPanel(); };
        $('ink-voice').onclick = toggleVoice;
        $('ink-eye').onclick = toggleEye;
        $('ink-girl').onclick = () => { cfg.girl = !cfg.girl; saveCfg(); applyTheme(); };
        $('ink-perf').onclick = () => { cfg.perf = !isPerf(); saveCfg(); tickStop(); applyTheme(); refreshPanel(); };
        $('ink-anx').onclick = () => { cfg.anx = ((cfg.anx | 0) + 1) % 3; saveCfg(); refreshPanel(); };
        $('ink-full').onclick = toggleFull;
        $('ink-sharec').onclick = shareChapter;
        $('ink-skipintro').onclick = () => { SkipIntro.now(); };
        $$('[data-skin]', u).forEach(b => b.onclick = () => { cfg.skin = b.dataset.skin; saveCfg(); applyTheme(); });
        $('ink-meta-btn').onclick = metaToggle;
        $('ink-meta-').onclick = () => { cfg.metaGoal = Math.max(1, cfg.metaGoal - 1); saveCfg(); metaPaint(); refreshPanel(); };
        $('ink-meta+').onclick = () => { cfg.metaGoal = Math.min(300, cfg.metaGoal + 1); saveCfg(); metaPaint(); refreshPanel(); };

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
        $('ink-automin').onclick = () => { cfg.autoMin = !cfg.autoMin; saveCfg(); refreshPanel(); };
        $('ink-autostart').onclick = () => { cfg.autoStart = !cfg.autoStart; saveCfg(); refreshPanel(); };
        $('ink-retrystuck').onclick = () => { cfg.retryStuck = cfg.retryStuck === false; saveCfg(); refreshPanel(); };
        const DWELL_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const stepDwell = d => {
            let i = 0, best = 1e9;
            DWELL_STEPS.forEach((v, k) => { const dd = Math.abs(v - (cfg.dwellMul || 1)); if (dd < best) { best = dd; i = k; } });
            cfg.dwellMul = DWELL_STEPS[Math.min(DWELL_STEPS.length - 1, Math.max(0, i + d))];
            saveCfg(); refreshPanel();
        };
        $('ink-dwell-').onclick = () => stepDwell(-1);
        $('ink-dwell+').onclick = () => stepDwell(1);
        const PAUSE_STEPS = [1000, 1400, 1800, 2500, 3500, 5000];
        const stepPause = d => {
            let i = 0, best = 1e9;
            PAUSE_STEPS.forEach((v, k) => { const dd = Math.abs(v - (cfg.pauseMs || 1800)); if (dd < best) { best = dd; i = k; } });
            cfg.pauseMs = PAUSE_STEPS[Math.min(PAUSE_STEPS.length - 1, Math.max(0, i + d))];
            saveCfg(); refreshPanel();
        };
        $('ink-pause-').onclick = () => stepPause(-1);
        $('ink-pause+').onclick = () => stepPause(1);
        $('ink-forget').onclick = () => { forgetMethod(); setStatus('♻ Método de página resetado — vai reaprender'); diagPaint(); };
        $('ink-diag-copy').onclick = copyDiagnostics;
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
        $('ink-repeat').onclick = repeatLine;
        $('ink-dict').value = cfg.dict || '';
        $('ink-dict').oninput = e => { cfg.dict = e.target.value; saveCfg(); };
        $('ink-fav-add').onclick = favAdd;
        favPaint();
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

        u.addEventListener('pointerdown', () => { lastUser = Date.now(); });
        document.addEventListener('keydown', () => { lastUser = Date.now(); });

        fillVoices(); musPaintList(); musPaintBtn(); Cltizinha.paint();
        refreshPanel(); applyTheme(); applyTab(); applyMin(); applyEye(); metaPaint(); contPaint(); statsPaint();
    }

    function applyTab() {
        const u = $('ink-panel'); if (!u) return;
        const t = ['music', 'tune', 'more'].includes(cfg.tab) ? cfg.tab : 'read';
        $$('[data-tab]', u).forEach(b => b.classList.toggle('on', b.dataset.tab === t));
        const r = u.querySelector('[data-pane="read"]'), m = u.querySelector('[data-pane="music"]'), x = u.querySelector('[data-pane="more"]'), tu = u.querySelector('[data-pane="tune"]');
        if (r) r.classList.toggle('hide', t !== 'read');
        if (tu) tu.classList.toggle('hide', t !== 'tune');
        if (x) x.classList.toggle('hide', t !== 'more');        if (m) m.classList.toggle('ghost', t !== 'music'); // fica fora da tela (não some) p/ o YouTube continuar tocando
        // Força a visibilidade no próprio elemento: CSS do site hospedeiro não pode
        // impedir a troca das abas. A música permanece montada para não parar o player.
        u.querySelectorAll('[data-pane]').forEach(p => {
            const keepAlive = p.dataset.pane === 'music';
            p.style.setProperty('display', (p.dataset.pane === t || keepAlive) ? 'block' : 'none', 'important');
        });
        if (t === 'more') { statsPaint(); diagPaint(); }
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
        u.classList.toggle('boy', !cfg.girl);
        SKINS.forEach(k => u.classList.toggle('skin-' + k.id, cfg.girl && curSkin().id === k.id));
        $$('[data-skin]', u).forEach(b => b.classList.toggle('on', b.dataset.skin === curSkin().id));
        const t = $('ink-title');
        if (t) {
            t.title = (cfg.girl ? curSkin().nome : 'Ink') + ' ' + VERSION;
            if (cfg.girl) tickStart();            else { tickStop(); t.textContent = (cfg.girl ? curSkin().nome : 'Ink') + ' ' + VERSION; }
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
    function setSpeed(d) {
        let i = 0, best = 1e9;
        SPEEDS.forEach((v, k) => { const dd = Math.abs(v - cfg.speed); if (dd < best) { best = dd; i = k; } });
        cfg.speed = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i + d))];
        saveCfg(); workSave(); refreshPanel();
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
    function progressPaint() {
        const wrap = $('ink-progress-wrap'); if (!wrap) return;
        let st = {}; try { st = readState() || {}; } catch (e) { }
        let current = 0, total = 0, pct = null;
        if (Number.isFinite(st.p) && Number.isFinite(st.pt) && st.pt > 0) { current = st.p; total = st.pt; }
        else if (Number.isFinite(st.pg) && Number.isFinite(st.pgt) && st.pgt > 0) { current = st.pg; total = st.pgt; }
        else if (Number.isFinite(st.pct)) pct = Math.max(0, Math.min(100, st.pct));
        if (total > 0) pct = Math.max(0, Math.min(100, current / total * 100));
        wrap.hidden = pct == null;
        if (pct == null) return;
        const label = $('ink-progress-label'), fill = $('ink-progress-fill');
        const rounded = Math.round(pct);
        const text = total > 0 ? `Capítulo: ${current}/${total} · ${rounded}%` : `Capítulo: ${rounded}%`;
        if (label && label.textContent !== text) label.textContent = text;
        if (wrap.getAttribute('aria-valuenow') !== String(rounded)) wrap.setAttribute('aria-valuenow', String(rounded));
        const width = pct.toFixed(1) + '%';
        if (fill && fill.style.width !== width) fill.style.width = width;
    }
    function refreshPanel() {
        const u = $('ink-panel'); if (!u) return;
        progressPaint();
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
        if (g) {
            g.setAttribute('aria-pressed', String(running));
            g.setAttribute('aria-label', running ? 'Pausar leitura automática' : 'Iniciar leitura automática');
            g.title = running ? 'Pausar leitura automática' : 'Iniciar leitura automática';
        }
        if (mg) {
            mg.setAttribute('aria-pressed', String(running));
            mg.setAttribute('aria-label', running ? 'Pausar leitura automática' : 'Iniciar leitura automática');
        }
        const sp = $('ink-spd'); if (sp) sp.textContent = String(+(cfg.speed).toFixed(2)) + '×';
        const ma = $('ink-manga');
        if (ma) {
            ma.classList.toggle('on', cfg.manga || cfg.vert);
            const sp = ma.querySelector('span');
            if (sp) sp.textContent = cfg.vert ? 'Vertical' : (cfg.manga ? 'Mangá' : 'HQ');
        }
        const tmjRow = $('ink-tmj-row');
        if (tmjRow) tmjRow.hidden = !BubbleSorter.isTMJWork();
        const tmjControls = ['ink-tmj-autostart','ink-tmj-ocr','ink-tmj-fast','ink-tmj-review'].map($).filter(Boolean);
        tmjControls.forEach(b => { b.hidden = !BubbleSorter.isTMJWork(); });
        const marvelRow = $('ink-marvel-row');
        const marvelOn = !!(BubbleSorter.isMarvelWork && BubbleSorter.isMarvelWork());
        if (marvelRow) marvelRow.hidden = !marvelOn;
        const marvelSt = $('ink-marvel-status');
        if (marvelSt) {
            if (marvelOn) {
                const info = BubbleSorter.marvelInfo && BubbleSorter.marvelInfo();
                marvelSt.textContent = info ? ('🦸 Marvel: ' + info.label + ' · ordem esquerda→direita') : '🦸 HQ Marvel reconhecida';
            } else marvelSt.textContent = '';
        }
        const marvelBtn = $('ink-marvel-sort');
        if (marvelBtn && !Prep.on) {
            const info = marvelOn && BubbleSorter.marvelInfo && BubbleSorter.marvelInfo();
            const base = '🦸 Auto Marvel · capítulo inteiro';
            const next = info ? (base + ' · ' + info.label) : base;
            if (marvelBtn.textContent.indexOf('⏹') < 0 && marvelBtn.textContent.indexOf('▶ Continuar') < 0 && marvelBtn.textContent !== next)
                marvelBtn.textContent = next;
        }
        const brasilRow = $('ink-brasil-row');
        const brasilOn = !!(BubbleSorter.isBrasilWork && BubbleSorter.isBrasilWork());
        if (brasilRow) brasilRow.hidden = !brasilOn;
        const brasilSt = $('ink-brasil-status');
        if (brasilSt) {
            if (brasilOn) {
                const info = BubbleSorter.brasilInfo && BubbleSorter.brasilInfo();
                brasilSt.textContent = info ? ('🇧🇷 HQ BR: ' + info.label + ' · ordem esquerda→direita') : '🇧🇷 HQ brasileira reconhecida';
            } else brasilSt.textContent = '';
        }
        const brasilBtn = $('ink-brasil-sort');
        if (brasilBtn && !Prep.on) {
            const info = brasilOn && BubbleSorter.brasilInfo && BubbleSorter.brasilInfo();
            const base = '🇧🇷 Auto HQ BR · capítulo inteiro';
            const next = info ? (base + ' · ' + info.label) : base;
            if (brasilBtn.textContent.indexOf('⏹') < 0 && brasilBtn.textContent.indexOf('▶ Continuar') < 0 && brasilBtn.textContent !== next)
                brasilBtn.textContent = next;
        }
        const prepAut = $('ink-prep-autostart'); if (prepAut) prepAut.classList.toggle('on', !!cfg.prepAutoStart);
        const tmjAut = $('ink-tmj-autostart'); if (tmjAut) tmjAut.classList.toggle('on', !!cfg.tmjAutoStart);
        const tmjOcr = $('ink-tmj-ocr'); if (tmjOcr) tmjOcr.classList.toggle('on', !!cfg.tmjOcrAssist);
        const tmjFast = $('ink-tmj-fast'); if (tmjFast) tmjFast.classList.toggle('on', !!cfg.tmjFast);
        const tmjReview = $('ink-tmj-review'); if (tmjReview) tmjReview.classList.toggle('on', cfg.tmjReviewAmbiguous !== false);
        const tmjModeBtn = $('ink-tmj-mode');
        if (tmjModeBtn) {
            const mode = BubbleSorter.tmjMode();
            const span = tmjModeBtn.querySelector('span');
            if (span) span.textContent = `TMJ: ${mode === 'on' ? 'Sim' : mode === 'off' ? 'Não' : 'Auto'}`;
            tmjModeBtn.hidden = !location.pathname.startsWith('/ler/');
            tmjModeBtn.classList.toggle('on', mode === 'on');
            tmjModeBtn.title = 'TMJ por obra: Auto detecta pelo título, Sim força a ordem TMJ, Não desativa';
        }
        const au = $('ink-auto'); if (au) au.classList.toggle('on', cfg.auto);
        const vo = $('ink-voice'); if (vo) vo.classList.toggle('on', cfg.voice);
        const pe = $('ink-perf'); if (pe) pe.classList.toggle('on', isPerf());
        const ey = $('ink-eye'); if (ey) ey.classList.toggle('on', cfg.eye);
        const ax = $('ink-anx'); if (ax) ax.classList.toggle('on', (cfg.anx | 0) > 0);
        const al = $('ink-anx-l'); if (al) al.textContent = ANX_LBL[cfg.anx | 0] || ANX_LBL[0];
        const vr = $('ink-vr'); if (vr) vr.textContent = String(cfg.vrate) + '×';
        const el = $('ink-eyel'); if (el) el.textContent = Math.round(cfg.eyeLvl * 100) + '%';
        const mv = $('ink-meta-val'); if (mv) mv.textContent = cfg.metaGoal;
        const dk = $('ink-duck'); if (dk) dk.classList.toggle('on', cfg.duck !== false);
        const ys = $('ink-yt-show'); if (ys) ys.classList.toggle('on', cfg.ytShow !== false);
        const yb = $('ink-yt-box'); if (yb) yb.classList.toggle('off', cfg.ytShow === false);
        // Preferências de continuidade e recursos adicionais
        const fu = $('ink-full'); if (fu) fu.classList.toggle('on', !!cfg.full);
        const sm = $('ink-slm'); if (sm) sm.textContent = cfg.sleepMin ? cfg.sleepMin + ' min' : 'Desligado';
        const sc = $('ink-slc'); if (sc) sc.textContent = cfg.sleepCaps ? cfg.sleepCaps + (cfg.sleepCaps === 1 ? ' capítulo' : ' capítulos') : 'Sem limite de cap.';
        const ea = $('ink-eyeauto'); if (ea) ea.classList.toggle('on', !!cfg.eyeAuto);
        const ef = $('ink-eyef'); if (ef) ef.textContent = 'das ' + (cfg.eyeFrom | 0) + 'h';
        const et = $('ink-eyet'); if (et) et.textContent = 'às ' + (cfg.eyeTo | 0) + 'h';
        const pw = $('ink-perwork'); if (pw) pw.classList.toggle('on', !!cfg.perWork);
        const sk = $('ink-skip'); if (sk) sk.classList.toggle('on', !!cfg.skipJunk);
        const me = $('ink-media'); if (me) me.classList.toggle('on', cfg.media !== false);
        const sa = $('ink-skipauto'); if (sa) sa.classList.toggle('on', cfg.skipIntro !== false);
        const am = $('ink-automin'); if (am) am.classList.toggle('on', !!cfg.autoMin);
        const as = $('ink-autostart'); if (as) as.classList.toggle('on', !!cfg.autoStart);
        const rs = $('ink-retrystuck'); if (rs) rs.classList.toggle('on', cfg.retryStuck !== false);
        const dw = $('ink-dwell'); if (dw) dw.textContent = (cfg.dwellMul || 1).toFixed(2).replace(/\.?0+$/, '') + '×';
        const pu = $('ink-pause'); if (pu) pu.textContent = ((cfg.pauseMs || 1800) / 1000).toFixed(1) + 's';
        const ol = $('ink-ocrl'); if (ol && ol.value !== curLang().id) ol.value = curLang().id;
        contPaint();
        musPaintBtn();
    }

    /* ================================================================== *
     * 15. INIT
     * ================================================================== */
    function init() {
        window.addEventListener('error', event => {
            const msg = event && event.message ? String(event.message).slice(0, 180) : 'Erro JavaScript detectado.';
            InkNotifications.show('Erro no Ink Leitor', msg, 'error', 'error');
        });
        window.addEventListener('unhandledrejection', event => {
            const reason = event && event.reason;
            const msg = String((reason && (reason.message || reason)) || 'Falha assíncrona.').slice(0, 180);
            InkNotifications.show('Falha em uma operação', msg, 'error', 'error');
        });
        window.addEventListener('offline', () => InkNotifications.show('Sem conexão', 'O navegador ficou sem internet.', 'warning', 'connection'));
        window.addEventListener('online', () => InkNotifications.show('Conexão restabelecida', 'A internet voltou.', 'success', 'connection'));
        injectCSS();
        buildPanel();
        applyPos();
        BubbleSorter.start();
        OrderBar.build();
        mediaInit();
        SkipIntro.start();
        MobileInstallNotice.start();
        if (window.InkNative && cfg.full) applyFull();
        // voltou do botão "Continuar": avisa onde você tinha parado
        try {
            const rs = JSON.parse(sessionStorage.getItem('ink_resume') || 'null');
            if (rs) { sessionStorage.removeItem('ink_resume'); setTimeout(() => setStatus('↩ Você parou em: ' + rs.label), 1800); }
        } catch (e) { }
        // novidades: na 1ª instalação só marca como vista; depois de atualizar, abre sozinho uma vez
        if (!cfg.seenVer) { cfg.seenVer = VERSION; saveCfg(); }
        else if (cfg.seenVer !== VERSION) setTimeout(() => { if (!$('ink-news')) openNews(); }, 2500);
        newsDot();
        diagPaint();
        setTimeout(() => checkUpdate(false), 4000);
        setInterval(() => checkUpdate(false), 15 * 60 * 1000);
        // o site é SPA: reavalia a barra de capítulos, o filtro de olho, a obra atual e o "continuar" ao navegar
        // Intervalo adaptativo: mais espaçado em modo leve, minimizado ou aba oculta
        setInterval(() => {
            try {
                workTick(); eyeAutoTick();
                if (document.hidden) return;
                siteTick();
                if (!cfg.min) {
                    OrderBar.build();
                    applyEye();
                    contPaint();
                    if (cfg.tab === 'more') diagPaint();
                    if (cfg.tab === 'read') progressPaint();
                }
            } catch (e) { }
        }, (isPerf() || cfg.min) ? 2800 : 1600);
        // grava onde você está lendo (mais espaçado no modo leve / minimizado / aba oculta)
        setInterval(() => {
            try {
                if (document.hidden) return;
                trackRead();
            } catch (e) { }
        }, (isPerf() || cfg.min) ? 6000 : 2800);
        // Auto-preparo geral: detecta troca de capítulo mesmo quando o Ink navega como SPA.
        // Não exige readState/contador nesta etapa: Prep.start() já espera o contador real aparecer.
        let autoPrepPath = '';
        let autoPrepTimer = 0;
        let autoPrepBusy = false;
        const autoPrepEnabled = () => !!(cfg.prepAutoStart || (cfg.tmjAutoStart && BubbleSorter.isTMJWork()));
        setInterval(() => {
            try {
                const path = location.pathname;
                if (!path.startsWith('/ler/')) {
                    autoPrepPath = ''; autoPrepBusy = false;
                    if (autoPrepTimer) { clearTimeout(autoPrepTimer); autoPrepTimer = 0; }
                    return;
                }
                if (!autoPrepEnabled() || Prep.on || document.hidden) return;
                if (path === autoPrepPath || autoPrepBusy) return;
                autoPrepPath = path;
                autoPrepBusy = true;
                if (autoPrepTimer) clearTimeout(autoPrepTimer);
                const targetPath = path;
                autoPrepTimer = setTimeout(async () => {
                    autoPrepTimer = 0;
                    try {
                        if (!autoPrepEnabled() || Prep.on || location.pathname !== targetPath || document.hidden) {
                            autoPrepBusy = false; return;
                        }
                        setStatus('🧰 Aguardando o leitor para preparar o capítulo…');
                        await Prep.start();
                    } catch (e) { logErr('prep-auto-start-run', e); }
                    finally { autoPrepBusy = false; }
                }, 2200);
            } catch (e) { autoPrepBusy = false; logErr('prep-auto-start', e); }
        }, 1000);
        // Auto-iniciar leitura ao entrar em um capítulo
        let autoPath = '';
        setInterval(() => {
            try {
                if (!cfg.autoStart || running || Prep.on || document.hidden || cfg.prepAutoStart || (cfg.tmjAutoStart && BubbleSorter.isTMJWork())) return;
                if (!location.pathname.startsWith('/ler/')) { autoPath = ''; return; }
                if (location.pathname === autoPath) return;
                // espera o leitor carregar um pouco antes de começar
                const st = readState();
                if (st.b == null && st.pg == null && st.pct == null) return;
                autoPath = location.pathname;
                setStatus('▶ Auto-iniciar…');
                setTimeout(() => { if (!running && cfg.autoStart && location.pathname === autoPath) mainLoop(); }, 900);
            } catch (e) { }
        }, 1200);
        eyeAutoTick();
    }
    const safeInit = guard('init', init);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeInit);
    else safeInit();

    console.info(`[Ink] v${VERSION} carregado`);
})();
/*INK_EOF*/
