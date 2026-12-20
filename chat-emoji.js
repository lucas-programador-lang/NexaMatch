/* ==========================================================
   NexaMatch — chat-emoji.js
   Botão de emoji (carinha) no campo de mensagem do chat.
   Não mexe no script.js: este arquivo observa a tela e coloca o
   botão sozinho sempre que o campo de mensagem aparece.
   O emoji entra no texto onde está o cursor e o contador de
   500 caracteres do campo é respeitado.
   ========================================================== */
(function () {
    'use strict';

    var GROUPS = [
        { icon: '😀', label: 'Carinhas', list: '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😜 🤪 😎 🤩 🥳 😏 😌 😔 😢 😭 😤 🤔 🤭 🤗 😴 😳 🥺 😱 🙄 😬'.split(' ') },
        { icon: '❤️', label: 'Corações', list: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💕 💞 💓 💗 💖 💘 💝 💋 😻 💑 🌹 🔥 ✨ 💫 ⭐ 🎉'.split(' ') },
        { icon: '👍', label: 'Gestos', list: '👍 👎 👏 🙌 🙏 🤝 👋 🤙 ✌️ 🤞 💪 👌 🤟 👀 🫶 🤷 🤦 🙈 🙉 🙊'.split(' ') },
        { icon: '☕', label: 'Outros', list: '☕ 🍕 🍻 🍷 🍫 🎶 🎬 ✈️ 🏖️ 🌴 🌙 ☀️ 🌈 🐶 🐱 🎁'.split(' ') }
    ];

    var SMILE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>';

    function closeAll(except) {
        document.querySelectorAll('.chat-emoji-panel:not([hidden])').forEach(function (panel) {
            if (panel === except) return;
            panel.hidden = true;
            var btn = panel.parentNode && panel.parentNode.querySelector('.chat-emoji-btn');
            if (btn) btn.setAttribute('aria-expanded', 'false');
        });
    }

    function insertEmoji(input, emoji) {
        var max = input.maxLength > 0 ? input.maxLength : Infinity;
        var start = input.selectionStart == null ? input.value.length : input.selectionStart;
        var end = input.selectionEnd == null ? start : input.selectionEnd;
        var next = input.value.slice(0, start) + emoji + input.value.slice(end);
        if (next.length > max) return;               // não passa do limite do campo
        input.value = next;
        var pos = start + emoji.length;
        try { input.setSelectionRange(pos, pos); } catch (e) { /* ignora */ }
        input.focus();
        // avisa o site que a pessoa "digitou" (indicador de digitando etc.)
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function fillGrid(grid, group, input) {
        grid.innerHTML = '';
        group.list.forEach(function (emoji) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'emoji-item';
            b.textContent = emoji;
            b.setAttribute('aria-label', 'Inserir ' + emoji);
            b.addEventListener('click', function () { insertEmoji(input, emoji); });
            grid.appendChild(b);
        });
    }

    function build(form) {
        var input = form.querySelector('#chat-input');
        var attach = form.querySelector('.chat-attach');
        if (!input) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-emoji-btn';
        btn.setAttribute('aria-label', 'Escolher emoji');
        btn.setAttribute('aria-haspopup', 'true');
        btn.setAttribute('aria-expanded', 'false');
        btn.title = 'Emojis';
        btn.innerHTML = SMILE_SVG;

        var panel = document.createElement('div');
        panel.className = 'chat-emoji-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Emojis');

        var tabs = document.createElement('div');
        tabs.className = 'emoji-tabs';
        var grid = document.createElement('div');
        grid.className = 'emoji-grid';

        GROUPS.forEach(function (group, i) {
            var tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'emoji-tab' + (i === 0 ? ' on' : '');
            tab.textContent = group.icon;
            tab.setAttribute('aria-label', group.label);
            tab.title = group.label;
            tab.addEventListener('click', function () {
                tabs.querySelectorAll('.emoji-tab').forEach(function (t) { t.classList.remove('on'); });
                tab.classList.add('on');
                fillGrid(grid, group, input);
            });
            tabs.appendChild(tab);
        });
        fillGrid(grid, GROUPS[0], input);

        panel.appendChild(tabs);
        panel.appendChild(grid);

        // clicar no painel não tira o cursor do campo de texto
        panel.addEventListener('mousedown', function (e) { e.preventDefault(); });

        btn.addEventListener('click', function () {
            var open = panel.hidden;
            closeAll(panel);
            panel.hidden = !open;
            btn.setAttribute('aria-expanded', String(open));
            if (open) input.focus();
        });

        if (attach && attach.nextSibling) form.insertBefore(btn, attach.nextSibling);
        else form.insertBefore(btn, input);
        form.appendChild(panel);
    }

    var scheduled = false;
    function scan() {
        scheduled = false;
        document.querySelectorAll('#messages-content .chat-form:not(.chat-form-locked)').forEach(function (form) {
            if (!form.querySelector('.chat-emoji-btn')) build(form);
        });
    }
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        (window.requestAnimationFrame || window.setTimeout)(scan);
    }

    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    schedule();

    document.addEventListener('click', function (e) {
        if (!e.target.closest || !e.target.closest('.chat-emoji-btn, .chat-emoji-panel')) closeAll();
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeAll();
    });
})();
