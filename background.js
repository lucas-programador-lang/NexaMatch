// background.js — fundo "aurora": campos de cor suaves que se movem bem devagar.
// Sem corações, estrelas, meteoros ou qualquer figura: só luz difusa atrás do conteúdo.
// Independente do script.js. Se falhar, o site continua com o degradê de fundo do CSS.
(function () {
    'use strict';

    if (document.getElementById('bg-fx')) return;

    const layer = document.createElement('div');
    layer.id = 'bg-fx';
    layer.setAttribute('aria-hidden', 'true');

    ['orchid', 'rose', 'deep'].forEach(function (tone) {
        const el = document.createElement('i');
        el.className = 'bg-aura bg-aura-' + tone;
        layer.appendChild(el);
    });

    document.body.prepend(layer);
})();
