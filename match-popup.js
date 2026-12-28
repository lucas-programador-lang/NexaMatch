// Avisos de "deu match" e "match desfeito" (os textos já vêm escapados pelo script.js)
(() => {
    const GEM = `<svg class="mp-gem" viewBox="0 0 48 48" aria-hidden="true"><defs><clipPath id="nt-gem-pop"><path d="M24 43C11 35 5 27 5 18a10 10 0 0 1 19-4.500A10 10 0 0 1 43 18c0 9-6 17-19 25Z"/></clipPath></defs><g clip-path="url(#nt-gem-pop)"><polygon points="0,0 48,0 48,48 0,48" fill="#e62e74"/><polygon points="5,18 9,9 16,15" fill="#ffd3e3"/><polygon points="9,9 19,8 16,15" fill="#ff9cc0"/><polygon points="19,8 24,13.5 16,15" fill="#ffbdd5"/><polygon points="24,13.5 29,8 32,15" fill="#ff85b0"/><polygon points="29,8 39,9 32,15" fill="#ffc9dc"/><polygon points="39,9 43,18 32,15" fill="#f45a93"/><polygon points="5,18 16,15 13,23" fill="#ff77a8"/><polygon points="16,15 24,13.5 32,15 35,23 24,27 13,23" fill="#ff9fc2"/><polygon points="16,15 24,13.5 24,27 13,23" fill="#ffc4da"/><polygon points="32,15 43,18 35,23" fill="#d81e66"/><polygon points="5,18 13,23 9,32" fill="#d41d65"/><polygon points="13,23 24,27 24,43" fill="#f04885"/><polygon points="24,27 35,23 24,43" fill="#c3145a"/><polygon points="35,23 43,18 39,32 24,43" fill="#96083f"/><polygon points="13,23 24,43 9,32" fill="#b80f53"/></g><path d="M24 43C11 35 5 27 5 18a10 10 0 0 1 19-4.500A10 10 0 0 1 43 18c0 9-6 17-19 25Z" fill="none" stroke="#fff" stroke-width="1.800"/><path d="M10 17c.5-3.500 3-5.500 6-5.500" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/><path d="M40 1l1.500 4.500L46 7l-4.500 1.500L40 13l-1.500-4.500L34 7l4.500-1.500Z" fill="#fff"/><path d="M5 33l.9 2.600 2.600.9-2.600.9L5 40l-.9-2.600-2.6-.9 2.6-.9Z" fill="#ffe3a8"/></svg>`;
    const BROKEN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6.800C9.800 5 8.500 4 6.800 4 4 4 2 6.200 2 9c0 4.500 4 7.800 8.500 11L9 15l3-3.500-3-2.500Z" fill="#f08aab"/><path d="M13.500 6.800C14.500 5 15.800 4 17.500 4 20.200 4 22 6.200 22 9c0 4.500-4 7.800-9 11l-1.300-5 3.3-3.800-3-2.400Z" fill="#c95f81"/></svg>`;
    const photo = (src, name) => src ? `<img src="${src}" alt="">` : `<b>${(name || '?').charAt(0)}</b>`;

    window.showMatchPopup = ({ name, theirPhoto, myPhoto, myName, onSend }) => {
        document.querySelector('.mp-match')?.remove();
        const box = document.createElement('dialog');
        box.className = 'mp-match';
        box.setAttribute('aria-labelledby', 'mp-title');
        box.innerHTML = `
            <div class="mp-pair"><span class="mp-ring">${photo(myPhoto, myName)}</span><span class="mp-ring">${photo(theirPhoto, name)}</span></div>
            ${GEM}
            <h2 id="mp-title">É um match!</h2>
            <p>Você e <strong>${name}</strong> se curtiram.</p>
            <button type="button" class="mp-send">Enviar mensagem</button>
            <button type="button" class="mp-later">Continuar vendo</button>`;
        box.addEventListener('close', () => box.remove());
        box.querySelector('.mp-later').onclick = () => box.close();
        box.querySelector('.mp-send').onclick = () => { box.close(); onSend(); };
        document.body.appendChild(box);
        box.showModal();
    };

    let timer;
    window.showUnmatchPopup = ({ name, theirPhoto }) => {
        document.querySelector('.mp-unmatch')?.remove();
        clearTimeout(timer);
        const box = document.createElement('div');
        box.className = 'mp-unmatch';
        box.setAttribute('role', 'status');
        box.innerHTML = `
            <span class="mp-ex">${photo(theirPhoto, name)}<i>${BROKEN}</i></span>
            <span class="mp-text"><strong>Match desfeito</strong><small>${name ? `Você e ${name} não estão mais conectados.` : 'Vocês não estão mais conectados.'}</small></span>
            <button type="button" aria-label="Fechar aviso">×</button>`;
        box.querySelector('button').onclick = () => box.remove();
        document.body.appendChild(box);
        timer = setTimeout(() => box.remove(), 4500);
    };
})();
