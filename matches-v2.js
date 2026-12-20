/* ==========================================================
   NexaMatch — matches-v2.js
   Complementos visuais da tela Meus Matches (Opção G):
   - cards de match: etiqueta "Novo" e linha "Deram match hoje"
   - linha do tempo e botão "Ver perfil" no cartão de quem está aguardando
   - contadores (Matches / Aguardando) ao lado do título da página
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
    var CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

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
        track.appendChild(step('now', '<i></i>', 'Aguardando ' + name));
        track.appendChild(el('span', 'mt-line mt-line-off'));
        track.appendChild(step('next', HEART, 'Match'));
        steps.appendChild(track);
        steps.appendChild(el('p', 'mt-steps-note')).textContent =
            'Quando ' + name + ' curtir você de volta, vocês dão match e o chat é liberado.';

        var info = row.querySelector('.mt-info');
        if (info && info.nextSibling) row.insertBefore(steps, info.nextSibling);
        else row.appendChild(steps);

        // etiqueta curta "Aguardando"
        var wait = row.querySelector('.mt-wait');
        if (wait && wait.lastChild && wait.lastChild.nodeType === 3) wait.lastChild.nodeValue = 'Aguardando';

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

    function setText(node, value) {
        if (node.textContent !== value) node.textContent = value;
    }

    function updateStats() {
        var head = document.querySelector('#page-matches .page-head');
        if (!head) return;
        var box = head.querySelector('.mt-stats');
        if (!box) {
            box = el('div', 'mt-stats');
            box.innerHTML = '<div class="mt-stat"><b data-k="m">0</b><span>Matches</span></div>' +
                            '<div class="mt-stat wait"><b data-k="p">0</b><span>Aguardando</span></div>';
            head.appendChild(box);
        }
        var m = document.querySelector('#matches-content .mt-main .mt-count');
        var p = document.querySelector('#matches-content .mt-side .mt-count');
        setText(box.querySelector('[data-k="m"]'), m ? m.textContent.trim() : '0');
        setText(box.querySelector('[data-k="p"]'), p ? p.textContent.trim() : '0');
    }

    var queued = false;
    function scan() {
        queued = false;
        document.querySelectorAll('#matches-content .mt-row:not(.mt-v2)').forEach(decorateRow);
        document.querySelectorAll('#matches-content .mt-card:not(.mt-v2)').forEach(decorateCard);
        updateStats();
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
