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

    // Coração com volume (degradê, reflexo e sombra). Cada um precisa de um id de degradê próprio.
    var heartN = 0;
    function heart3d() {
        var id = 'ma-hg' + (++heartN);
        return '<span class="ma-beat"><svg viewBox="0 0 24 24" aria-hidden="true" class="ma-3d"><defs><radialGradient id="' + id + '" cx=".32" cy=".28" r=".85">' +
            '<stop offset="0" stop-color="#ffa3bf"/><stop offset=".45" stop-color="#f4356f"/><stop offset="1" stop-color="#99063f"/></radialGradient></defs>' +
            '<path fill="url(#' + id + ')" d="M12 21C7 17.500 2.500 13.800 2.500 9.200 2.500 6.200 4.800 4 7.600 4c1.900 0 3.500 1 4.400 2.600C12.900 5 14.500 4 16.400 4c2.800 0 5.100 2.200 5.100 5.200 0 4.600-4.500 8.300-9.500 11.800z"/><ellipse cx="7.200" cy="7.600" rx="2.300" ry="1.400" transform="rotate(-35 7.200 7.600)" fill="#fff" opacity=".8"/></svg></span>';
    }

    // Conversa nova com match: "Você ♥ foto" e o título "É um match!"
    function decorateMatch() {
        var p = target.querySelector('.thread-empty:not(.ma-done)');
        if (!p || p.textContent.indexOf('deram match') < 0) return;
        p.classList.add('ma-done', 'ma-match');
        var photo = target.querySelector('.chat-header .chat-avatar img');
        var other = document.createElement('span');
        other.className = 'ma-av';
        if (photo) {
            var img = document.createElement('img');
            img.src = photo.src;
            img.alt = '';
            other.appendChild(img);
        }
        var pair = document.createElement('span');
        pair.className = 'ma-pair';
        pair.innerHTML = '<span class="ma-av">Você</span>' + heart3d();
        pair.appendChild(other);
        var title = document.createElement('strong');
        title.innerHTML = 'É um <em>match!</em>';
        p.insertBefore(title, p.firstChild);
        p.insertBefore(pair, title);
    }

    function decorate() {
        decorateMatch();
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
        ways.innerHTML = '<h2>Como começar uma conversa</h2>' + way(heart3d(), 'Deu match', 'A conversa aparece nesta tela.', 'Com match') +
            (price ? way(PAID, 'Mensagem paga', 'Para mulheres que ainda não curtiram você: abra o perfil dela e toque em Enviar mensagem.', price + ' cada', true) : '');
        target.appendChild(ways);
    }
    new MutationObserver(decorate).observe(target, { childList: true, subtree: true });
    decorate();
})();
