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

    // Aro cravejado (desenho em SVG, escala junto com a bolha)
    var paveN = 0;
    function pave(size, n, r, dot) {
        var id = 'ma-pv' + (++paveN), c = size / 2, stones = '';
        for (var i = 0; i < n; i++) {
            var a = 2 * Math.PI * i / n;
            stones += '<use href="#' + id + 'g" x="' + (c + r * Math.cos(a)).toFixed(1) + '" y="' + (c + r * Math.sin(a)).toFixed(1) + '"/>';
        }
        return '<svg class="ma-pave" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><defs><radialGradient id="' + id + '" cx=".35" cy=".3">' +
            '<stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#ffe4ee"/><stop offset="1" stop-color="#c9829a"/></radialGradient>' +
            '<g id="' + id + 'g"><circle r="' + (dot + 1) + '" fill="#8d4a45"/><circle r="' + dot + '" fill="url(#' + id + ')"/></g></defs>' + stones + '</svg>';
    }

    // Medalhão cravejado com o coração lapidado
    function gem() {
        var heart = '<svg class="ma-heartgem" viewBox="0 0 100 90" aria-hidden="true"><path d="M50 88L4 40V18L20 3h18l12 14L62 3h18l16 15v22z" fill="#e8336d"/>' +
            '<path d="M4 18L20 3h18l12 14-22 12z" fill="#ffc2d4"/><path d="M50 17L62 3h18l16 15-24 11z" fill="#ff8fb1"/>' +
            '<path d="M28 29l22-12 22 12-22 14z" fill="#ff6a98"/><path d="M4 40l24-11 22 59zM96 40L72 29 50 88z" fill="#c4154f"/><path d="M50 43v45L28 29z" fill="#f2497f"/></svg>';
        return '<span class="ma-gem">' + pave(120, 26, 52, 2.6) + heart + '</span>';
    }

    // Bolha Joia rosé: aro cravejado, pedra na base, estrelas e nome
    function bubble(src, fallback, name) {
        var box = document.createElement('span');
        box.className = 'ma-person';
        box.innerHTML = '<span class="ma-ring"><span class="ma-av"><span></span>' + pave(236, 44, 109, 4.6) + '</span>' +
            '<svg class="ma-drop" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="#f4bda8" stroke="#8d4a45" stroke-width="2"/>' +
            '<path d="M17 6l9 11-9 11-9-11z" fill="#ff6a98"/><path d="M17 6l9 11h-9z" fill="#ffc2d4"/></svg>' +
            '<i class="ma-star" aria-hidden="true"></i><i class="ma-star small" aria-hidden="true"></i></span><span class="ma-name"></span>';
        var inner = box.querySelector('.ma-av > span');
        box.querySelector('.ma-name').textContent = name;
        inner.textContent = fallback;
        if (src) {
            var img = document.createElement('img');
            img.alt = 'Foto de ' + name;
            img.onerror = function () { inner.textContent = fallback; };
            img.src = src;
            inner.textContent = '';
            inner.appendChild(img);
        }
        return box;
    }

    // Conversa nova com match: "Você ♥ foto" e o título "É um match!"
    function decorateMatch() {
        var p = target.querySelector('.thread-empty:not(.ma-done)');
        if (!p || p.textContent.indexOf('deram match') < 0) return;
        p.classList.add('ma-done', 'ma-match');
        var photo = target.querySelector('.chat-header .chat-avatar img');
        var pair = document.createElement('span');
        pair.className = 'ma-pair';
        pair.innerHTML = gem();
        var nameEl = target.querySelector('.chat-header .chat-name-row strong');
        var name = (nameEl && nameEl.textContent.trim().split(/\s+/)[0]) || 'Match';
        pair.insertBefore(bubble(target.dataset.myPhoto, 'Sua foto', 'Você'), pair.firstChild);
        pair.appendChild(bubble(photo && photo.src, '♥', name));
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
