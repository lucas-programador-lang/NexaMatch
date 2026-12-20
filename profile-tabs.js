// profile-tabs.js — abas de verdade na página Meu Perfil.
//
// Em vez de tudo empilhado, cada aba (Básico, Sobre você, Interesses, Fotos, Conta)
// mostra só a sua parte. Também põe os botões "Voltar" / "Próximo" no fim de cada seção.
//
// É independente do script.js: observa o #page-perfil e, quando o perfil é desenhado
// (ou redesenhado), liga as abas. Se este arquivo falhar, a página volta a funcionar
// do jeito antigo (tudo numa lista só, com as abas rolando até a seção).
(function () {
    'use strict';

    var HOST_ID = 'page-perfil';
    var TAB_IDS = ['me-step-1', 'me-step-2', 'me-step-3', 'me-step-4', 'me-account'];
    var LABELS = {
        'me-step-1': 'Básico',
        'me-step-2': 'Sobre você',
        'me-step-3': 'Interesses',
        'me-step-4': 'Fotos',
        'me-account': 'Conta'
    };
    var STORE_KEY = 'nx-me-tab';

    var current = TAB_IDS[0];
    try {
        var saved = sessionStorage.getItem(STORE_KEY);
        if (TAB_IDS.indexOf(saved) > -1) current = saved;
    } catch (e) { /* sem storage: começa no Básico */ }

    function getPage() {
        return document.querySelector('#' + HOST_ID + ' .me-page');
    }

    function calmMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    // ----- botões "Voltar" / "Próximo" no fim de cada seção -----
    function injectNav(root) {
        if (root.getAttribute('data-nav-ready')) return;
        root.setAttribute('data-nav-ready', '1');

        TAB_IDS.slice(0, 4).forEach(function (id, i) {
            var step = root.querySelector('#' + id);
            if (!step || step.querySelector('.me-step-nav')) return;

            var prevId = i > 0 ? TAB_IDS[i - 1] : '';
            var nextId = TAB_IDS[i + 1];
            var nav = document.createElement('div');
            nav.className = 'me-step-nav';
            nav.innerHTML =
                (prevId
                    ? '<button type="button" class="me-nav-btn me-nav-prev" data-go="' + prevId + '">Voltar</button>'
                    : '<span></span>') +
                '<button type="button" class="me-nav-btn me-nav-next" data-go="' + nextId + '">Próximo: ' +
                LABELS[nextId] + '</button>';
            step.appendChild(nav);
        });
    }

    // ----- depois de trocar de aba, deixa o começo do conteúdo à vista -----

    // ----- visual premium: trilha "Perfil / Seção", etapas e dicas das fotos -----
    function injectExtras(root) {
        if (root.getAttribute('data-extras-ready')) return;
        root.setAttribute('data-extras-ready', '1');

        TAB_IDS.slice(0, 4).forEach(function (id, i) {
            var step = root.querySelector('#' + id);
            if (!step || step.querySelector('.pm-meta')) return;
            var segs = '';
            for (var n = 0; n < 5; n++) segs += '<i class="' + (n <= i ? 'on' : '') + '"></i>';
            var meta = document.createElement('div');
            meta.className = 'pm-meta';
            meta.innerHTML =
                '<p class="pm-crumb">Perfil <span>/</span> <b>' + LABELS[id] + '</b></p>' +
                '<div class="pm-steps"><span class="pm-segs" aria-hidden="true">' + segs + '</span>' +
                '<small>Etapa ' + (i + 1) + ' de 5</small></div>';
            step.insertBefore(meta, step.firstChild);
        });

        var photos = root.querySelector('#me-step-4');
        if (photos && !photos.querySelector('.pm-tips')) {
            var svg = function (d) {
                return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
            };
            var tips = document.createElement('div');
            tips.className = 'pm-tips';
            tips.innerHTML =
                '<div><i>' + svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.1 1.8 3.5 1.8s2.5-.6 3.5-1.8M9 10h.01M15 10h.01"/>') + '</i><p><strong>Rosto visível</strong><small>Mostre seu sorriso nas fotos.</small></p></div>' +
                '<div><i>' + svg('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>') + '</i><p><strong>Boa iluminação</strong><small>Luz natural funciona melhor.</small></p></div>' +
                '<div><i>' + svg('<path d="M5 19L17 7M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>') + '</i><p><strong>Sem filtros</strong><small>Fotos naturais geram confiança.</small></p></div>';
            var nav = photos.querySelector('.me-step-nav');
            photos.insertBefore(tips, nav || null);
        }
    }

    function keepContentInView(root) {
        var grid = root.querySelector('.me-grid');
        var tabs = root.querySelector('.me-tabs');
        if (!grid || !tabs) return;

        var header = document.querySelector('header');
        var headerH = header ? header.getBoundingClientRect().height : 64;
        var sticky = window.getComputedStyle(tabs).position === 'sticky';
        var offset = sticky ? headerH + tabs.getBoundingClientRect().height + 16 : headerH + 8;
        var top = grid.getBoundingClientRect().top;

        if (top < offset) {
            window.scrollTo({
                top: window.pageYOffset + top - offset,
                behavior: calmMotion() ? 'auto' : 'smooth'
            });
        }
    }

    // ----- mostra só a aba escolhida -----
    function applyTab(id, options) {
        var root = getPage();
        if (!root || TAB_IDS.indexOf(id) < 0) return;

        current = id;
        root.setAttribute('data-tab', id);
        root.classList.add('has-tabs');
        injectNav(root);
        try { injectExtras(root); } catch (e) { /* visual extra: se falhar, a página segue normal */ }

        TAB_IDS.forEach(function (sectionId) {
            var el = root.querySelector('#' + sectionId);
            if (el) el.classList.toggle('tab-on', sectionId === id);
        });

        // "Pessoas bloqueadas" ficam junto da Conta
        var blocked = root.querySelector('#me-blocked');
        if (blocked) blocked.classList.toggle('tab-on', id === 'me-account');

        var tabsBar = root.querySelector('.me-tabs');
        if (tabsBar) tabsBar.setAttribute('role', 'tablist');

        root.querySelectorAll('.me-tab').forEach(function (tab) {
            var on = tab.getAttribute('data-target') === id;
            tab.classList.toggle('active', on);
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', on ? 'true' : 'false');
            tab.setAttribute('tabindex', on ? '0' : '-1');
        });

        try { sessionStorage.setItem(STORE_KEY, id); } catch (e) { /* ok */ }

        // barra de abas rolável (celular): deixa a aba ativa no meio, sem mexer na rolagem da página
        if (tabsBar && tabsBar.scrollWidth > tabsBar.clientWidth) {
            var activeTab = tabsBar.querySelector('.me-tab.active');
            if (activeTab) {
                tabsBar.scrollTo({
                    left: activeTab.offsetLeft - (tabsBar.clientWidth - activeTab.offsetWidth) / 2,
                    behavior: calmMotion() ? 'auto' : 'smooth'
                });
            }
        }

        if (options && options.scroll) keepContentInView(root);
    }

    // ----- cliques (fase de captura: vem antes do onclick="meJump(...)" antigo) -----
    document.addEventListener('click', function (event) {
        var root = getPage();
        if (!root || !event.target || !event.target.closest) return;

        var id = '';
        var tab = event.target.closest('.me-tab');
        var navBtn = event.target.closest('.me-nav-btn');
        var jumper = event.target.closest('[onclick*="meJump("]');

        if (tab && root.contains(tab)) {
            id = tab.getAttribute('data-target');
        } else if (navBtn && root.contains(navBtn)) {
            id = navBtn.getAttribute('data-go');
        } else if (jumper && root.contains(jumper)) {
            var match = /meJump\(\s*['"]([^'"]+)['"]/.exec(jumper.getAttribute('onclick') || '');
            id = match ? match[1] : '';
        }

        if (TAB_IDS.indexOf(id) < 0) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        applyTab(id, { scroll: true });
    }, true);

    // ----- setas do teclado entre as abas -----
    document.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        var root = getPage();
        var tab = event.target && event.target.closest ? event.target.closest('.me-tab') : null;
        if (!root || !tab || !root.contains(tab)) return;

        var step = event.key === 'ArrowRight' ? 1 : -1;
        var index = TAB_IDS.indexOf(tab.getAttribute('data-target'));
        var nextId = TAB_IDS[(index + step + TAB_IDS.length) % TAB_IDS.length];

        event.preventDefault();
        applyTab(nextId, { scroll: false });
        var nextTab = root.querySelector('.me-tab[data-target="' + nextId + '"]');
        if (nextTab) nextTab.focus();
    });

    // ----- liga as abas sempre que o perfil é (re)desenhado -----
    function boot() {
        var host = document.getElementById(HOST_ID);
        if (!host) return;

        var watcher = new MutationObserver(function () {
            var root = getPage();
            if (root && !root.hasAttribute('data-tab')) applyTab(current, { scroll: false });
        });
        watcher.observe(host, { childList: true, subtree: true });

        if (getPage()) applyTab(current, { scroll: false });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
