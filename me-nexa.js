// me-nexa.js — ajusta a tela Meu Perfil: liga o visual dela e, no computador,
// escala o desenho (1420 x 696) para caber na janela.
(function () {
    'use strict';
    const page = document.getElementById('page-perfil');
    if (!page) return;

    function fit() {
        const on = page.style.display !== 'none';
        document.body.classList.toggle('nx-perfil', on);
        const tela = page.querySelector('.nx-tela');
        if (!on || !tela) return;
        if (innerWidth < 900) { tela.style.zoom = ''; return; }
        const header = document.querySelector('header');
        const top = header ? header.getBoundingClientRect().height : 64;
        const zoom = Math.min(document.documentElement.clientWidth / 1420, Math.max(0.7, (innerHeight - top) / 696), 1.4);
        tela.style.zoom = zoom;
    }

    new MutationObserver(fit).observe(page, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true });
    addEventListener('resize', fit);
    fit();
})();
