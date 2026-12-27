/* ==========================================================
   NexaMatch — matches-v2.js
   Complementos visuais da tela Meus Matches (Opção G):
   - cards de match: etiqueta "Novo" e linha "Deram match hoje"
   - linha do tempo e botão "Ver perfil" no cartão de quem está aguardando
   Não mexe no script.js: observa a tela e acrescenta os elementos
   sozinho, sempre que ela for redesenhada. Os botões continuam usando
   as funções do site (viewProfile e removeLike).
   ========================================================== */
(function () {
    'use strict';

    var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
    var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-5.3-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.7-8 11-8 11z"/></svg>';
    var USER  = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
    var SHIELD = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.5"/></svg>';
    var CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/></svg>';
    var CLOSE = '<span class="mt-x"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5C5.5 16 3 12.5 3 9a4.8 4.8 0 0 1 9-2.3A4.8 4.8 0 0 1 21 9c0 3.5-2.5 7-9 11.5z"/><path d="M12 6.7l-2 4.3 4 2.5-2 3.5"/></svg></span>';
    var SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/></svg>';

    function firstName(row) {
        var el = row.querySelector('.mt-rname');
        var text = el ? el.textContent.trim() : '';
        return (text.split(/\s+/)[0] || '').replace(/,$/, '') || 'a pessoa';
    }

    function el(tag, className, html) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (html) node.innerHTML = html;
        return node;
    }

    function step(kind, icon, label) {
        var s = el('div', 'mt-step ' + kind);
        s.appendChild(el('span', 'mt-dot', icon));
        s.appendChild(el('span', 'mt-step-label')).textContent = label;
        return s;
    }

    function decorateRow(row) {
        row.classList.add('mt-v2');
        var name = firstName(row);

        // linha do tempo
        var steps = el('div', 'mt-steps');
        var track = el('div', 'mt-track');
        track.appendChild(step('done', CHECK, 'Você curtiu'));
        track.appendChild(el('span', 'mt-line mt-line-on'));
        track.appendChild(step('now', CLOCK, 'Aguardando ' + name));
        track.appendChild(el('span', 'mt-line mt-line-off'));
        track.appendChild(step('next', HEART, 'Match'));
        steps.appendChild(track);
        steps.appendChild(el('p', 'mt-steps-note')).textContent =
            'Quando ' + name + ' curtir você de volta, vocês dão match e o chat é liberado.';

        var info = row.querySelector('.mt-info');
        if (info && info.nextSibling) row.insertBefore(steps, info.nextSibling);
        else row.appendChild(steps);

        // cartas em leque atrás da foto
        var fan = el('div', 'mt-fan', '<i></i><i></i>');
        fan.setAttribute('aria-hidden', 'true');
        row.appendChild(fan);

        // local e "Verificado" em duas pílulas separadas
        var place = row.querySelector('.mt-rplace');
        if (place && place.parentNode) {
            var seal = place.querySelector('.loc-verified');
            var chips = el('div', 'mt-chips');
            place.parentNode.insertBefore(chips, place);
            chips.appendChild(place);
            if (seal) {
                seal.parentNode.removeChild(seal);
                chips.appendChild(el('span', 'mt-verified', SHIELD + '<span>Verificado</span>'));
            }
        }

        // botões: Ver perfil (principal) + Cancelar curtida
        var actions = el('div', 'mt-actions');
        var view = el('button', 'mt-view', USER + '<span>Ver perfil</span>');
        view.type = 'button';
        view.addEventListener('click', function () {
            var avatar = row.querySelector('.mt-avatar');
            if (avatar) avatar.click();          // usa o mesmo caminho do clique na foto
        });
        actions.appendChild(view);

        var cancel = row.querySelector('.mt-cancel');
        if (cancel) {
            cancel.insertAdjacentHTML('afterbegin', CLOSE);
            cancel.appendChild(document.createTextNode(' curtida'));
            actions.appendChild(cancel);
        }
        row.appendChild(actions);
    }

    // "Deram match hoje", "Match há 3 dias"...
    function sinceText(ms) {
        var d0 = new Date(); d0.setHours(0, 0, 0, 0);
        var d1 = new Date(ms); d1.setHours(0, 0, 0, 0);
        var days = Math.round((d0 - d1) / 86400000);
        if (days <= 0) return 'Deram match hoje';
        if (days === 1) return 'Deram match ontem';
        if (days < 7) return 'Match há ' + days + ' dias';
        if (days < 30) { var w = Math.floor(days / 7); return 'Match há ' + w + (w === 1 ? ' semana' : ' semanas'); }
        var m = Math.floor(days / 30);
        return 'Match há ' + m + (m === 1 ? ' mês' : ' meses');
    }

    function decorateCard(card) {
        card.classList.add('mt-v2');
        var photo = card.querySelector('.mt-photo');
        if (photo && card.hasAttribute('data-new')) {
            var chip = el('span', 'mt-new');
            chip.textContent = 'Novo';
            photo.appendChild(chip);
        }
        var since = Number(card.getAttribute('data-since')) || 0;
        var foot = card.querySelector('.mt-foot');
        if (since && foot) {
            var row = el('div', 'mt-since', CLOCK);
            row.appendChild(el('span')).textContent = sinceText(since);
            card.insertBefore(row, foot);
        }
    }

    // três contadores acima do estado vazio / dos matches
    function addStats() {
        var main = document.querySelector('#matches-content .mt-main');
        if (!main || main.querySelector('.mt-stats')) return;
        var m = document.querySelectorAll('#matches-content .mt-card').length;
        var p = document.querySelectorAll('#matches-content .mt-row').length;
        var box = el('div', 'mt-stats');
        [[HEART, m, m === 1 ? 'match' : 'matches'], [CLOCK, p, 'aguardando'],
         [SEND, m + p, m + p === 1 ? 'curtida enviada' : 'curtidas enviadas']].forEach(function (s) {
            box.appendChild(el('div', 'mt-stat', s[0] + '<b>' + s[1] + '</b>' + s[2]));
        });
        main.insertBefore(box, main.firstChild);
    }

    var queued = false;
    function scan() {
        queued = false;
        document.querySelectorAll('#matches-content .mt-row:not(.mt-v2)').forEach(decorateRow);
        document.querySelectorAll('#matches-content .mt-card:not(.mt-v2)').forEach(decorateCard);
        addStats();
    }
    function schedule() {
        if (queued) return;
        queued = true;
        (window.requestAnimationFrame || window.setTimeout)(scan);
    }

    var target = document.getElementById('matches-content');
    if (target) {
        new MutationObserver(schedule).observe(target, { childList: true, subtree: true });
        schedule();
    }
})();
