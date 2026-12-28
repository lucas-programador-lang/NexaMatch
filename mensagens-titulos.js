/* NexaMatch — faixa "Novos matches" (conversas sem mensagem) e título "Suas conversas". */
(function () {
    'use strict';
    var alvo = document.getElementById('messages-content');
    if (!alvo) return;
    var h1 = document.querySelector('#page-mensagens .page-head h1');
    var sub = document.querySelector('#page-mensagens .page-head p');
    if (h1) h1.innerHTML = 'Men<span>sagens</span>';
    if (sub) sub.innerHTML = 'Suas conversas, seus <b>matches</b> ♥';
    function decorar() {
        var lista = document.getElementById('chat-list');
        if (!lista) return;
        var titulo = lista.querySelector('.chat-list-title strong');
        if (!titulo || titulo.dataset.ok) return;
        titulo.dataset.ok = '1';
        titulo.textContent = 'Suas conversas';

        var novos = Array.prototype.filter.call(lista.querySelectorAll('.chat-item'), function (item) {
            var previa = item.querySelector('.chat-item-info > span');
            return previa && previa.textContent.trim() === 'Comece a conversa' && !item.querySelector('.chat-tag');
        });
        if (!novos.length) return;

        var box = document.createElement('div');
        box.className = 'nm-box';
        box.innerHTML = '<h2 class="nm-titulo">Novos matches<b>' + novos.length + '</b></h2><div class="nm-fila"></div>';
        novos.forEach(function (item) {
            var botao = document.createElement('button');
            botao.type = 'button';
            botao.className = 'nm-item';
            var foto = document.createElement('img');
            foto.src = item.querySelector('img').src;
            foto.alt = '';
            botao.append(foto, item.querySelector('strong').textContent.trim().split(' ')[0]);
            botao.addEventListener('click', function () { item.click(); });
            box.lastChild.appendChild(botao);
        });
        lista.insertBefore(box, titulo.closest('.chat-list-title'));
    }
    new MutationObserver(decorar).observe(alvo, { childList: true, subtree: true });
    decorar();
})();
