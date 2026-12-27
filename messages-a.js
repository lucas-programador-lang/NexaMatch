/* NexaMatch — messages-a.js: acrescenta à tela sem conversas os balões, as etapas
   e os cartões "Como começar uma conversa". Não mexe no script.js. */
(function () {
    'use strict';
    var target = document.getElementById('messages-content');
    if (!target) return;
    var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true" class="ma-heart"><path d="M12 21C5.500 16.600 2.300 12.800 2.300 8.800A5.100 5.100 0 0 1 12 6.600a5.100 5.100 0 0 1 9.700 2.200c0 4-3.200 7.800-9.700 12.200Z"/></svg>';
    var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.500l5 5L20 6.500"/></svg>';
    var CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8.500 8.500 0 0 1-12.500 7.500L3 21l1.500-5.500A8.500 8.500 0 1 1 21 12Z"/></svg>';
    var PAID = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 11a8 7.500 0 0 1-11.600 6.700L3 19l1.400-4.200A7.500 7.500 0 0 1 11 3.600"/><circle cx="17" cy="7" r="6" style="fill:#ffd36e;stroke:#8a5a00"/><text x="17" y="9.300" text-anchor="middle" style="fill:#5a3600;stroke:none;font:700 6.500px sans-serif">R$</text></svg>';

    function way(icon, title, text, tag, hot) {
        return '<section class="ma-way' + (hot ? ' hot' : '') + '"><span class="ma-ico">' + icon + '</span><div><div class="ma-row"><h3>' +
            title + '</h3><b>' + tag + '</b></div><p>' + text + '</p></div></section>';
    }

    function decorate() {
        var ph = target.querySelector('.chat-placeholder:not(.ma-done)');
        if (ph) {
            ph.classList.add('ma-done');
            ph.insertAdjacentHTML('beforeend', '<button type="button" class="ma-cta" onclick="backToDiscover()">Descobrir pessoas</button>');
        }
        var empty = target.querySelector('.empty-state:not(.ma-done)');
        if (!empty) return;
        empty.classList.add('ma-done');
        var text = empty.querySelector('p');
        var price = (text.textContent.match(/R\$\s?[\d.,]*\d/) || [])[0];   // só aparece para quem paga
        text.textContent = 'Quando houver match, a conversa começa aqui.';
        empty.querySelector('.empty-ico').innerHTML = '<i>' + HEART + '</i><i>' + CHAT + '</i><i>' + (price ? PAID : HEART) + '</i>';
        text.insertAdjacentHTML('afterend', '<div class="ma-steps"><span><i>' + HEART + '</i>Curtida</span><hr><span><i>' + CHECK +
            '</i>Match</span><hr><span><i>' + CHAT + '</i>Conversa</span></div>');
        var ways = document.createElement('div');
        ways.className = 'ma-ways';
        ways.innerHTML = '<h2>Como começar uma conversa</h2>' + way(HEART, 'Deu match', 'A conversa aparece nesta tela.', 'Com match') +
            (price ? way(PAID, 'Mensagem paga', 'Para mulheres que ainda não curtiram você: abra o perfil dela e toque em Enviar mensagem.', price + ' cada', true) : '');
        target.appendChild(ways);
    }
    new MutationObserver(decorate).observe(target, { childList: true, subtree: true });
    decorate();
})();
