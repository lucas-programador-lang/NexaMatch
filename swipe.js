// Descobrir: um card por vez.
// Arrastar para a ESQUERDA = curtir · para a DIREITA = não curtir (passa para a próxima pessoa).
(function () {
    const grid = document.getElementById('profiles-grid');
    if (!grid || grid.parentNode.classList.contains('swipe-wrap')) return;

    const wrap = document.createElement('div');
    wrap.className = 'swipe-wrap';
    grid.parentNode.insertBefore(wrap, grid);
    wrap.appendChild(grid);

    const bar = document.createElement('div');
    bar.className = 'swipe-bar';
    bar.innerHTML =
        '<button type="button" class="swipe-act pass" aria-label="Não curtir"><svg viewBox="0 0 48 48" aria-hidden="true"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M11 12l12 12-12 12M26 12l12 12-12 12" stroke="#8f0c3c" stroke-width="9"/><path d="M11 12l12 12-12 12M26 12l12 12-12 12" stroke="#e62e6b" stroke-width="6"/></g></svg></button>' +
        '<button type="button" class="swipe-act chat" aria-label="Enviar mensagem"><svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#ff8fb1" d="M22 3h18a7 7 0 0 1 7 7v10a7 7 0 0 1-3 6l1 8-8-6H22a7 7 0 0 1-7-7v-11a7 7 0 0 1 7-7z"/><path fill="#fff" stroke="#8f0c3c" stroke-width="2" d="M8 15h20a7 7 0 0 1 7 7v9a7 7 0 0 1-7 7H18L6 47l2-10a7 7 0 0 1-7-7v-8a7 7 0 0 1 7-7z"/><path fill="#e62e6b" d="M18 34l-7-7a4.5 4.5 0 0 1 7-5.500 4.5 4.5 0 0 1 7 5.500z"/></svg></button>' +
        '<button type="button" class="swipe-act like" aria-label="Curtir"><svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#fff" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/><path fill="#e62e6b" transform="translate(10 11) scale(.58)" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/><path fill="#ffd978" d="M41 1l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></svg></button>';
    const count = document.createElement('div');
    count.className = 'swipe-count';
    const hint = document.createElement('div');
    hint.className = 'swipe-hint';
    hint.innerHTML = '<span class="h-like"><svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>Curtir</span><i></i><span class="h-pass">Passar<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
    const end = document.createElement('div');
    end.className = 'swipe-end';
    end.hidden = true;
    end.innerHTML = '<div class="se-art" aria-hidden="true"><b></b><b></b><span><svg class="se-beat" viewBox="0 0 48 48"><path fill="#e0306c" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/><path fill="#f26a95" d="M4.500 20L16 23l8 19z M43.5 20L32 23l-8 19z" opacity=".55"/><path fill="#f45d8e" d="M16 23h16L24 42z"/><path fill="none" stroke="#ffc4d6" stroke-width="1.2" stroke-linejoin="round" d="M4.500 20L16 23h16l11.500-3M16 23l8-8 8 8"/><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M9 16c.5-3.500 3-6 6.500-6.500"/></svg></span><svg class="se-star" viewBox="0 0 24 24"><path fill="#fff" d="M12 0l2.800 9.200L24 12l-9.200 2.800L12 24l-2.800-9.200L0 12l9.200-2.800z"/></svg><svg class="se-m1" viewBox="0 0 48 48"><path fill="#ff8fb0" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/></svg><svg class="se-m2" viewBox="0 0 48 48"><path fill="#e0487e" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/></svg></div><h2>Você já viu todo mundo por hoje</h2><p>Mude a cidade ou reveja quem você passou.</p><div class="se-stats"><div><svg class="se-ico" viewBox="0 0 48 48"><rect x="7" y="6" width="23" height="32" rx="5" transform="rotate(-9 18 22)" fill="#e0306c" stroke="#ffd3e0" stroke-width="2"/><circle cx="17" cy="17" r="5" fill="#fff"/><path fill="#fff" d="M9 33c0-12 18-12 18 0z"/><circle cx="32" cy="33" r="11" fill="#fff0f4" stroke="#2a0f1b" stroke-width="2"/><path fill="none" stroke="#e0306c" stroke-width="2.4" d="M24 33c4-7 12-7 16 0c-4 7-12 7-16 0z"/><circle cx="32" cy="33" r="2.8" fill="#e0306c"/><path stroke="#ff8fb0" stroke-width="2.4" stroke-linecap="round" d="M39 6v8M35 10h8"/></svg><strong data-s="seen">0</strong><small>vistos agora</small></div><div><svg class="se-ico" viewBox="0 0 48 48"><path fill="#e0306c" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/><path fill="#f26a95" d="M4.500 20L16 23l8 19z M43.5 20L32 23l-8 19z" opacity=".55"/><path fill="#f45d8e" d="M16 23h16L24 42z"/><path fill="none" stroke="#ffc4d6" stroke-width="1.2" stroke-linejoin="round" d="M4.500 20L16 23h16l11.500-3M16 23l8-8 8 8"/><path fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" d="M9 16c.5-3.500 3-6 6.500-6.500"/></svg><strong data-s="liked">0</strong><small>curtidos</small></div><div><svg class="se-ico" viewBox="0 0 48 48"><rect x="7" y="13" width="22" height="28" rx="5" transform="rotate(-14 18 27)" fill="#7d2449" stroke="#ff8fb0" stroke-width="2"/><rect x="19" y="6" width="22" height="30" rx="5" transform="rotate(12 30 21)" fill="#e0306c" stroke="#ffd3e0" stroke-width="2"/><circle cx="30" cy="21" r="8" fill="#fff"/><path stroke="#e0306c" stroke-width="3" stroke-linecap="round" d="M27 18l6 6M33 18l-6 6"/><path stroke="#ff8fb0" stroke-width="2.4" stroke-linecap="round" d="M5 44h12M22 45h7"/></svg><strong data-s="passed">0</strong><small>passados</small></div></div><button type="button" class="btn-primary"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9A8 8 0 1 1 4 13M3.5 4v5.5H9"/><path fill="currentColor" stroke="none" d="M12 15.5c-2.3-1.5-3.5-2.8-3.5-4.2 0-1.1.8-1.9 1.8-1.9.7 0 1.3.4 1.7 1 .4-.6 1-1 1.7-1 1 0 1.8.8 1.8 1.9 0 1.4-1.2 2.7-3.5 4.2z"/></svg></i>Rever quem passei</button>';
    wrap.append(bar, count, hint, end);

    const [passBtn, chatBtn, likeBtn] = bar.children;
    const skipped = new Set();          // quem você passou (vale até recarregar a página)
    let index = 0, busy = false;
    let liked = 0, passed = 0;          // contagem desta visita

    const idOf = c => {
        const m = /'([^']+)'/.exec((c.querySelector('.btn-view') || {}).getAttribute?.('onclick') || '');
        return m ? m[1] : '';
    };
    const cards = () => [...grid.querySelectorAll(':scope > .card')].filter(c => !skipped.has(idOf(c)) && !c.querySelector('.btn-like.liked'));
    const all = () => [...grid.querySelectorAll(':scope > .card')];
    const cur = () => cards()[index];

    function show(enter) {
        const list = cards();
        all().forEach(c => { c.classList.remove('is-current', 'is-next', 'is-enter'); });
        const hasCards = all().length > 0;
        const finished = hasCards && !list.length;
        const totals = { seen: liked + passed, liked, passed };
        end.querySelectorAll('[data-s]').forEach(n => { n.textContent = totals[n.dataset.s]; });
        grid.hidden = finished;
        end.hidden = !finished;
        bar.hidden = count.hidden = hint.hidden = !list.length;
        if (index >= list.length) index = Math.max(0, list.length - 1);
        list.forEach((c, i) => {
            c.classList.toggle('is-current', i === index);
            c.classList.toggle('is-next', i === index + 1);
            c.style.transition = c.style.transform = c.style.opacity = '';
        });
        const c = list[index];
        if (enter && c) { void c.offsetWidth; c.classList.add('is-enter'); }
                count.textContent = list.length ? (index + 1) + ' / ' + list.length : '';
    }

    // o Firebase redesenha a lista sozinho: mantém a pessoa atual
    new MutationObserver(() => show(false)).observe(grid, { childList: true });
    show(false);
    end.querySelector('button').onclick = () => { skipped.clear(); index = 0; passed = 0; show(true); };

    // Faixa que atravessa o cartão: "Curtido" (arrasto para a esquerda) ou "Passou" (para a direita)
    function faixa(card, isLike) {
        let f = card.querySelector('.swipe-stamp.' + (isLike ? 'like' : 'nope'));
        if (!f) {
            f = document.createElement('div');
            f.className = 'swipe-stamp ' + (isLike ? 'like' : 'nope');
            const icone = isLike
                ? '<path fill="#e62e6b" d="M24 42C11 34 4 26.5 4 17.5C4 11 9 6 15 6c4 0 7 2 9 5.5C26 8 29 6 33 6c6 0 11 5 11 11.5C44 26.5 37 34 24 42z"/>'
                : '<path fill="none" stroke="#c81e57" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" d="M11 12l12 12-12 12M26 12l12 12-12 12"/>';
            f.innerHTML = '<i><svg viewBox="0 0 48 48" aria-hidden="true">' + icone + '</svg></i><span>' +
                (isLike ? '<b>Você curtiu!</b><small>Agora é torcer pelo match</small>' : '<b>Você passou</b><small>Tem mais gente esperando você</small>') + '</span>';
            card.appendChild(f);
        }
        return f;
    }

    function fly(card, dir, after) {
        busy = true;
        card.style.transition = 'transform .3s ease-in, opacity .3s';
        card.style.transform = 'translateX(' + (dir * window.innerWidth) + 'px) rotate(' + (dir * 20) + 'deg)';
        card.style.opacity = '0';
        setTimeout(() => { busy = false; after(); show(true); }, 300);
    }
    function like() {
        const c = cur(); if (!c || busy) return;
        const id = idOf(c);
        if (id && !c.querySelector('.btn-like.liked') && typeof window.handleLike === 'function') window.handleLike(id);
        liked++;
        faixa(c, true).style.opacity = 1;
        fly(c, -1, () => { if (id) skipped.add(id); });   // curtida sai do baralho; a próxima assume o lugar
    }
    function pass() {
        const c = cur(); if (!c || busy) return;
        const id = idOf(c);
        passed++;
        faixa(c, false).style.opacity = 1;
        fly(c, 1, () => { if (id) skipped.add(id); });   // a próxima pessoa assume o mesmo lugar
    }
    likeBtn.onclick = like;
    passBtn.onclick = pass;
    chatBtn.onclick = () => {
        const c = cur();
        if (c && typeof window.goToMessages === 'function') window.goToMessages(idOf(c));
    };
    document.addEventListener('keydown', e => {
        if (!grid.offsetParent || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
        if (e.key === 'ArrowLeft') like();
        if (e.key === 'ArrowRight') pass();
    });

    // arrastar (mouse e dedo)
    let down = false, moved = false, sx = 0, sy = 0, dx = 0, card = null, sL = null, sN = null;
    grid.addEventListener('pointerdown', e => {
        if (busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
        card = cur();
        if (!card || !card.contains(e.target)) return;
        down = true; moved = false; sx = e.clientX; sy = e.clientY; dx = 0;
    });
    window.addEventListener('pointermove', e => {
        if (!down) return;
        const x = e.clientX - sx, y = e.clientY - sy;
        if (!moved) {
            if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) { down = false; return; } // rolagem vertical
            if (Math.abs(x) < 6) return;
            moved = true; grid.classList.add('is-dragging');
            card.classList.remove('is-enter'); card.style.transition = 'none';
            sL = faixa(card, true); sN = faixa(card, false);
        }
        dx = x;
        card.style.transform = 'translateX(' + dx + 'px) rotate(' + (dx / 22) + 'deg)';
        const k = Math.min(1, Math.abs(dx) / 100);
        sL.style.opacity = dx < 0 ? k : 0;
        sN.style.opacity = dx > 0 ? k : 0;
    });
    function stop() {
        if (!down) return;
        down = false;
        if (!moved) return;
        grid.classList.remove('is-dragging');
        const limit = Math.min(110, grid.clientWidth * 0.25);
        if (Math.abs(dx) > limit) { dx < 0 ? like() : pass(); }
        else {
            card.style.transition = 'transform .3s cubic-bezier(.2,.8,.2,1)'; card.style.transform = '';
            sL && sL.remove(); sN && sN.remove();
        }
    }
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);

    // arrastou? não abre perfil
    grid.addEventListener('click', e => {
        if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
    }, true);
    grid.addEventListener('dragstart', e => e.preventDefault());
})();
