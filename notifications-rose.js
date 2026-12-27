// Avisos: completa o card gerado pelo script.js (sem alterar o script.js)
(() => {
    const box = document.getElementById('notifications-content');
    if (!box) return;

    const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const SEND = svg('<path d="M21 3L3 10l7 4 4 7zM10 14l11-11"/>');
    const USER = svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>');
    const HEART = svg('<path d="M12 20S4 15 4 9a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z"/>');

    function decorate() {
        box.querySelectorAll('.nt-item').forEach(item => {
            if (item.querySelector('.nt-name')) return; // já está pronto

            const match = item.classList.contains('is-match');
            const avatar = item.querySelector('.nt-avatar');
            const title = item.querySelector('.nt-title');
            const person = title && title.querySelector('strong');
            if (!avatar || !person) return;

            // nome dentro da polaroid
            const name = document.createElement('span');
            name.className = 'nt-name';
            name.textContent = person.textContent;
            avatar.appendChild(name);

            // título e frase
            title.replaceChildren(...(match ? ['Deu match com ', person, '!'] : [person, ' curtiu você!']));
            const sub = document.createElement('p');
            sub.className = 'nt-sub';
            sub.textContent = match ? 'Vocês se curtiram. Que tal começar a conversa?' : 'Curta de volta para dar match.';
            title.after(sub);

            // "Hoje, há 10 min"
            const time = item.querySelector('.nt-time');
            const day = item.closest('.nt-group')?.querySelector('.nt-day');
            if (time && day) time.textContent = `${day.textContent}, ${time.textContent}`;

            item.querySelector('.nt-kind')?.insertAdjacentHTML('afterbegin', HEART);

            // botões: ação principal primeiro, com ícones
            const primary = item.querySelector('.nt-primary');
            const ghost = item.querySelector('.nt-ghost');
            if (primary && ghost) {
                primary.innerHTML = match ? `${SEND}Enviar mensagem` : `${HEART}Curtir de volta`;
                ghost.innerHTML = `${USER}Ver perfil`;
                ghost.before(primary);
            }
        });
    }

    new MutationObserver(decorate).observe(box, { childList: true });
    decorate();
})();
