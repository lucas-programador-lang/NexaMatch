/**
 * auth.js - Autenticação do NexaMatch
 *
 * Usa o Firebase Authentication (e-mail e senha) e guarda o perfil no Firestore.
 * É um módulo ES: carregue com <script type="module" src="auth.js">.
 */
import {
  auth,
  db,
  isConfigured,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  sendEmailVerification,
  sendPasswordResetEmail,
  deleteUser,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
} from "./firebase.js";
import { DEFAULT_COUNTRY, cleanCountry, isCountry, flagSrc, countryName, countryOptionsHtml } from "./countries.js";
import { createCityPicker, isBrazilianPlace } from "./places.js";

const MIN_AGE = 18;
const GENDERS = ["mulher", "homem", "outro"];
// Username = o link do perfil (seusite/@username). Mesmas regras do Meu Perfil.
const USERNAME_RE = /^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$/;
const RESERVED_USERNAMES = ["admin", "nexamatch", "suporte", "support", "ajuda", "perfil", "login", "u"];
function cleanUsernameInput(value) {
  return String(value || "").trim().toLowerCase().replace(/^@/, "");
}
function usernameProblem(value) {
  const u = cleanUsernameInput(value);
  if (!u) return "Escolha um username.";
  if (!USERNAME_RE.test(u)) return "Use 3 a 20 letras minúsculas, números, ponto ou _.";
  if (RESERVED_USERNAMES.includes(u)) return "Esse username não está disponível. Escolha outro.";
  return "";
}

const NOT_CONFIGURED =
  "O Firebase ainda não foi configurado. Preencha o arquivo firebase-config.js (veja o README).";

// ---------- utilidades ----------
function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function showMessage(el, text, type) {
  if (!el) return;
  el.textContent = text;
  el.className = "message " + (type || "error");
  el.hidden = !text;
}

// Traduz os erros do Firebase para mensagens que a pessoa entende
function friendlyError(err) {
  const code = err && err.code ? String(err.code) : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "E-mail ou senha incorretos.";
    case "auth/invalid-email":
      return "E-mail inválido.";
    case "auth/email-already-in-use":
      return "Este e-mail já está cadastrado.";
    case "auth/weak-password":
      return "A senha deve ter pelo menos 6 caracteres.";
    case "auth/too-many-requests":
      return "Muitas tentativas. Aguarde um pouco e tente de novo.";
    case "auth/network-request-failed":
      return "Sem conexão com a internet. Tente de novo.";
    case "nexa/email-not-verified":
      return "Confirme seu e-mail para entrar. Enviamos um link quando você se cadastrou (veja também o spam).";
    case "nexa/username-taken":
      return "Esse username já está em uso. Escolha outro.";
    case "auth/user-disabled":
      return "Esta conta foi desativada.";
    case "auth/operation-not-allowed":
      return "O login por e-mail e senha está desligado no Firebase. Ative em Authentication > Método de login.";
    case "auth/unauthorized-domain":
      return "Este endereço não está autorizado no Firebase. Adicione em Authentication > Configurações > Domínios autorizados.";
    case "permission-denied":
      return "O Firebase recusou a gravação. Publique as regras do arquivo firestore.rules.";
    default:
      break;
  }
  if (code) return "Não foi possível concluir agora. Tente de novo. (" + code + ")";
  return err && err.message ? err.message : "Algo deu errado. Tente de novo.";
}

// ---------- data de nascimento ----------
// Retorna "YYYY-MM-DD" se a data existir de verdade; senão, null.
function buildBirthDate(day, month, year) {
  const d = Number(day), m = Number(month), y = Number(year);
  if (!d || !m || !y) return null;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  if (date > new Date()) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return y + "-" + pad(m) + "-" + pad(d);
}

function ageFromBirthDate(iso) {
  const p = String(iso || "").split("-").map(Number);
  if (p.length !== 3 || !p[0]) return 0;
  const today = new Date();
  let age = today.getFullYear() - p[0];
  const hadBirthday =
    today.getMonth() + 1 > p[1] || (today.getMonth() + 1 === p[1] && today.getDate() >= p[2]);
  if (!hadBirthday) age--;
  return age;
}

// ---------- API pública ----------
function toSessionUser(user) {
  if (!user) return null;
  return {
    id: user.uid,
    uid: user.uid,
    name: user.displayName || "",
    email: user.email || "",
    emailVerified: !!user.emailVerified,
  };
}

async function register({ name, email, password, confirmPassword, gender, birthDay, birthMonth, birthYear, username, city, country }) {
  name = String(name || "").trim();
  email = normalizeEmail(email);
  username = cleanUsernameInput(username);
  city = String(city || "").trim().slice(0, 60);
  country = cleanCountry(country);

  if (name.length < 2) throw new Error("Informe seu nome.");
  if (!isValidEmail(email)) throw new Error("E-mail inválido.");

  const birthDate = buildBirthDate(birthDay, birthMonth, birthYear);
  if (!birthDate) throw new Error("Informe uma data de nascimento válida.");
  const age = ageFromBirthDate(birthDate);
  if (age < MIN_AGE) throw new Error("O NexaMatch é só para maiores de " + MIN_AGE + " anos.");
  if (!GENDERS.includes(gender)) throw new Error("Escolha seu gênero.");
  const userProblem = usernameProblem(username);
  if (userProblem) throw new Error(userProblem);
  if (!country) throw new Error("Escolha seu país.");
  if (city.length < 2) throw new Error("Informe sua cidade.");
  if (country === "BR" && !isBrazilianPlace(city)) throw new Error("Use o formato Cidade, UF (ex.: Porto Velho, RO).");

  if (!password || password.length < 6)
    throw new Error("A senha deve ter pelo menos 6 caracteres.");
  if (password !== confirmPassword) throw new Error("As senhas não coincidem.");

  if (!isConfigured) throw new Error(NOT_CONFIGURED);

  const credential = await createUserWithEmailAndPassword(auth, email, password);
  const user = credential.user;

  let reservedUsername = false;
  try {
    await updateProfile(user, { displayName: name });

    // o username é único: confere (já logado, por causa das regras) antes de gravar
    const taken = await getDoc(doc(db, "usernames", username));
    if (taken.exists() && taken.data().uid !== user.uid) {
      const err = new Error("Esse username já está em uso.");
      err.code = "nexa/username-taken";
      throw err;
    }

    // perfil público + reserva do username, juntos (mesmo formato usado em Meu Perfil)
    const batch = writeBatch(db);
    batch.set(doc(db, "usernames", username), { uid: user.uid, createdAt: serverTimestamp() });
    batch.set(doc(db, "users", user.uid), {
      name,
      username,
      age,
      gender,
      location: city,
      country,
      bio: "",
      interests: [],
      photo: "",
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    reservedUsername = true;

    // dados privados: só você lê (nem e-mail nem data de nascimento ficam públicos)
    await setDoc(doc(db, "accounts", user.uid), {
      birthDate,
      interestedIn: [...GENDERS],
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // não deixa uma conta "pela metade" no Firebase
    if (reservedUsername) {
      try { await deleteDoc(doc(db, "usernames", username)); } catch (e) { /* ok */ }
      try { await deleteDoc(doc(db, "users", user.uid)); } catch (e) { /* ok */ }
    }
    try { await deleteUser(user); } catch (e) { /* segue com o erro original */ }
    throw err;
  }

  // confirmação de e-mail: manda o link e só libera o app depois que a pessoa clicar nele
  let verificationSent = true;
  try {
    auth.languageCode = "pt-BR";
    await sendEmailVerification(user);
  } catch (e) {
    verificationSent = false; // a conta existe; a pessoa pode pedir o reenvio na tela de login
  }
  await signOut(auth);

  return { email, verificationSent };
}

async function login({ email, password, remember }) {
  email = normalizeEmail(email);
  if (!isValidEmail(email)) throw new Error("E-mail inválido.");
  if (!password) throw new Error("Informe a senha.");
  if (!isConfigured) throw new Error(NOT_CONFIGURED);

  // "Manter conectado" marcado: continua logado depois de fechar o navegador
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  const credential = await signInWithEmailAndPassword(auth, email, password);
  if (!credential.user.emailVerified) {
    await signOut(auth);
    const err = new Error("E-mail não confirmado.");
    err.code = "nexa/email-not-verified";
    throw err;
  }
  return toSessionUser(credential.user);
}

// Reenvia o link de confirmação (entra, envia e sai de novo)
async function resendVerification({ email, password }) {
  email = normalizeEmail(email);
  if (!isValidEmail(email)) throw new Error("Informe o e-mail para reenviar o link.");
  if (!password) throw new Error("Informe a senha para reenviar o link.");
  if (!isConfigured) throw new Error(NOT_CONFIGURED);

  const credential = await signInWithEmailAndPassword(auth, email, password);
  try {
    if (credential.user.emailVerified) return { alreadyVerified: true };
    auth.languageCode = "pt-BR";
    await sendEmailVerification(credential.user);
    return { alreadyVerified: false };
  } finally {
    await signOut(auth);
  }
}

// "Esqueci a senha": manda o link para criar uma senha nova.
// Não revela se o e-mail tem conta (por segurança, a resposta é sempre a mesma).
async function resetPassword({ email }) {
  email = normalizeEmail(email);
  if (!isValidEmail(email)) throw new Error("Digite o seu e-mail para receber o link.");
  if (!isConfigured) throw new Error(NOT_CONFIGURED);
  auth.languageCode = "pt-BR";
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    const code = err && err.code ? String(err.code) : "";
    if (code !== "auth/user-not-found") throw err;
  }
  return { email };
}

// Depois que o Firebase terminou de verificar a sessão, devolve a pessoa logada (ou null)
async function getCurrentUser() {
  if (!auth) return null;
  await auth.authStateReady();
  const u = auth.currentUser;
  if (u && !u.emailVerified) return null; // sem e-mail confirmado = não está logado para o app
  return toSessionUser(u);
}

async function logout(redirectTo) {
  try {
    if (auth) await signOut(auth);
  } finally {
    if (redirectTo) window.location.href = redirectTo;
  }
}

// Use nas páginas protegidas: const user = await Auth.requireAuth("login.html")
// Sem login, manda para a tela de entrada e nunca resolve (o resto do código não roda).
async function requireAuth(loginPage) {
  const user = await getCurrentUser();
  if (!user) {
    if (auth && auth.currentUser && !auth.currentUser.emailVerified) {
      try { await signOut(auth); } catch (e) { /* segue para o login */ }
    }
    window.location.replace(loginPage || "login.html");
    return new Promise(() => {});
  }
  return user;
}

export const Auth = {
  register,
  login,
  resendVerification,
  resetPassword,
  logout,
  getCurrentUser,
  requireAuth,
  ageFromBirthDate,
  friendlyError,
  isConfigured,
};
window.Auth = Auth;

// ---------- validação dos campos ----------
// Qual elemento recebe foco/aria para cada campo lógico
function controlOf(form, name) {
  if (name === "birth") return form.birthDay;
  if (name === "gender") return form.querySelector("input[name=gender]");
  if (name === "city") {
    const pick = document.getElementById("city-pick");
    if (pick && !pick.hidden) return document.getElementById("state-pick");
  }
  return form[name];
}

function fieldMessage(form, name) {
  switch (name) {
    case "name":
      return form.name.value.trim().length < 2 ? "Informe seu nome." : "";
    case "email": {
      const v = form.email.value;
      if (!v.trim()) return "Informe seu e-mail.";
      return isValidEmail(normalizeEmail(v)) ? "" : "Digite um e-mail válido, como voce@email.com.";
    }
    case "birth": {
      const { birthDay, birthMonth, birthYear } = form;
      if (!birthDay.value || !birthMonth.value || !birthYear.value)
        return "Informe dia, mês e ano de nascimento.";
      const iso = buildBirthDate(birthDay.value, birthMonth.value, birthYear.value);
      if (!iso) return "Essa data não existe. Confira o dia, o mês e o ano.";
      if (ageFromBirthDate(iso) < MIN_AGE)
        return "O NexaMatch é só para maiores de " + MIN_AGE + " anos.";
      return "";
    }
    case "gender":
      return form.gender.value ? "" : "Escolha uma opção.";
    case "username":
      return usernameProblem(form.username.value);
    case "country":
      return isCountry(form.country.value) ? "" : "Escolha seu país.";
    case "city": {
      const value = form.city.value.trim();
      const pick = document.getElementById("city-pick");
      if (pick && !pick.hidden) return value ? "" : "Escolha seu estado e sua cidade.";
      if (value.length < 2) return "Informe sua cidade.";
      if (form.country.value === "BR" && !isBrazilianPlace(value)) return "Use o formato Cidade, UF (ex.: Porto Velho, RO).";
      return "";
    }
    case "password": {
      const v = form.password.value;
      if (!v) return "Informe a senha.";
      if (form.id === "register-form" && v.length < 6) return "Use pelo menos 6 caracteres.";
      return "";
    }
    case "confirmPassword":
      return form.confirmPassword.value !== form.password.value ? "As senhas não coincidem." : "";
    default:
      return "";
  }
}

function setFieldError(form, name, message) {
  const control = controlOf(form, name);
  const box = control.closest(".af-field");
  const err = document.getElementById(name + "-error");
  if (box) box.classList.toggle("is-invalid", !!message);
  control.setAttribute("aria-invalid", message ? "true" : "false");
  if (err) {
    err.textContent = message;
    err.hidden = !message;
    control.setAttribute("aria-describedby", err.id);
  }
}

function validateForm(form, names) {
  let first = null;
  names.forEach(function (name) {
    const msg = fieldMessage(form, name);
    setFieldError(form, name, msg);
    if (msg && !first) first = controlOf(form, name);
  });
  if (first) first.focus();
  return !first;
}

// Elementos que disparam a validação de cada campo lógico
function watchedElements(form, name) {
  if (name === "birth") return [form.birthDay, form.birthMonth, form.birthYear];
  if (name === "gender") return Array.from(form.querySelectorAll("input[name=gender]"));
  return [form[name]];
}

// Valida ao sair do campo e acompanha a digitação depois do primeiro erro
function liveValidate(form, names) {
  names.forEach(function (name) {
    const box = controlOf(form, name).closest(".af-field");
    watchedElements(form, name).forEach(function (el) {
      const isChoice = el.tagName === "SELECT" || el.type === "radio";
      el.addEventListener("blur", function () {
        if (!isChoice && !el.value) return;
        if (isChoice) return;
        setFieldError(form, name, fieldMessage(form, name));
      });
      el.addEventListener(isChoice ? "change" : "input", function () {
        if (name === "birth") {
          // só valida quando os três campos estiverem preenchidos
          const all = form.birthDay.value && form.birthMonth.value && form.birthYear.value;
          if (!all && !box.classList.contains("is-invalid")) return;
        }
        if (isChoice || box.classList.contains("is-invalid")) {
          setFieldError(form, name, fieldMessage(form, name));
        }
        if (name === "password" && form.confirmPassword && form.confirmPassword.value) {
          setFieldError(form, "confirmPassword", fieldMessage(form, "confirmPassword"));
        }
      });
    });
  });
}

// Preenche dia / mês / ano
function fillBirthSelects(form) {
  const months = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  function fill(select, placeholder, items) {
    select.innerHTML = "";
    select.add(new Option(placeholder, ""));
    items.forEach((it) => select.add(new Option(it[1], it[0])));
  }
  const days = [];
  for (let d = 1; d <= 31; d++) days.push([d, d]);
  fill(form.birthDay, "Dia", days);
  fill(form.birthMonth, "Mês", months.map((m, i) => [i + 1, m]));
  const thisYear = new Date().getFullYear();
  const years = [];
  for (let y = thisYear; y >= thisYear - 100; y--) years.push([y, y]);
  fill(form.birthYear, "Ano", years);
}

// ---------- ligação com os formulários ----------
async function wirePage() {
  const loginForm = document.getElementById("login-form");
  const registerForm = document.getElementById("register-form");
  if (!loginForm && !registerForm) return; // página protegida (index.html): nada a ligar aqui

  const msg = document.getElementById("form-message");

  if (registerForm) fillBirthSelects(registerForm);

  // Aviso vindo do cadastro
  if (loginForm && new URLSearchParams(window.location.search).get("verificar") === "1") {
    showMessage(msg, "Conta criada! Enviamos um link de confirmação para o seu e-mail. Clique nele e depois entre aqui.", "success");
  }

  // Sem configuração do Firebase: avisa logo, em vez de falhar só no envio
  if (!isConfigured) showMessage(msg, NOT_CONFIGURED, "error");

  // Já logado? Vai direto para o app.
  if (await getCurrentUser()) {
    window.location.replace("index.html");
    return;
  }

  // Mostrar/ocultar senha
  document.querySelectorAll("[data-toggle]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const input = document.getElementById(btn.dataset.toggle);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.classList.toggle("is-visible", show);
      btn.setAttribute("aria-label", show ? "Ocultar senha" : "Mostrar senha");
    });
  });

  // Força da senha (cadastro)
  const strength = document.getElementById("strength");
  if (strength && registerForm) {
    const label = strength.querySelector("span");
    const names = ["Mín. 6 caracteres", "Fraca", "Média", "Forte"];
    registerForm.password.addEventListener("input", function () {
      const v = this.value;
      let level = 0;
      if (v.length >= 6) level = 1;
      if (v.length >= 8 && /[a-z]/i.test(v) && /\d/.test(v)) level = 2;
      if (v.length >= 10 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v)) level = 3;
      strength.dataset.level = level;
      label.textContent = names[level];
    });
  }

  if (loginForm) {
    const names = ["email", "password"];
    const resendBtn = document.getElementById("resend-btn");
    liveValidate(loginForm, names);
    if (resendBtn) {
      resendBtn.addEventListener("click", async function () {
        resendBtn.disabled = true;
        try {
          const r = await resendVerification({ email: loginForm.email.value, password: loginForm.password.value });
          showMessage(msg, r.alreadyVerified ? "Seu e-mail já está confirmado. Pode entrar." : "Link reenviado! Confira sua caixa de entrada e o spam.", "success");
          resendBtn.hidden = true;
        } catch (err) {
          showMessage(msg, friendlyError(err), "error");
        }
        resendBtn.disabled = false;
      });
    }
    // Esqueceu a senha: usa o e-mail digitado e manda o link de redefinição
    const forgotBtn = document.getElementById("forgot-btn");
    if (forgotBtn) {
      forgotBtn.addEventListener("click", async function () {
        showMessage(msg, "");
        if (resendBtn) resendBtn.hidden = true;
        const emailMsg = fieldMessage(loginForm, "email");
        setFieldError(loginForm, "email", emailMsg ? (loginForm.email.value.trim() ? emailMsg : "Digite o seu e-mail acima para receber o link.") : "");
        if (emailMsg) { loginForm.email.focus(); return; }
        forgotBtn.disabled = true;
        try {
          const r = await resetPassword({ email: loginForm.email.value });
          showMessage(msg, "Se existir uma conta com " + r.email + ", enviamos um link para criar uma nova senha. Confira a caixa de entrada e o spam.", "success");
          // espera 30 s antes de poder pedir de novo
          let left = 30;
          const label = forgotBtn.textContent;
          const timer = setInterval(function () {
            left -= 1;
            if (left <= 0) { clearInterval(timer); forgotBtn.disabled = false; forgotBtn.textContent = label; }
            else forgotBtn.textContent = "Reenviar em " + left + "s";
          }, 1000);
          forgotBtn.textContent = "Reenviar em " + left + "s";
        } catch (err) {
          showMessage(msg, friendlyError(err), "error");
          forgotBtn.disabled = false;
        }
      });
    }

    // "Manter conectado": lembra a sua escolha e não deixa um toque nele virar um "Entrar" sem querer
    const remember = document.getElementById("remember");
    let lastMetaTouch = 0;
    try { if (remember && localStorage.getItem("nx_remember") === "1") remember.checked = true; } catch (e) { /* sem localStorage */ }
    if (remember) {
      remember.addEventListener("change", function () {
        try { localStorage.setItem("nx_remember", remember.checked ? "1" : "0"); } catch (e) { /* ok */ }
      });
    }
    const metaRow = loginForm.querySelector(".af-meta");
    if (metaRow) ["pointerdown", "click"].forEach(function (ev) {
      metaRow.addEventListener(ev, function () { lastMetaTouch = Date.now(); });
    });

    loginForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      // só vale se veio do botão Entrar ou da tecla Enter; ignora envio logo após mexer no "Manter conectado"
      if (e.submitter && !e.submitter.classList.contains("btn-primary")) return;
      if (Date.now() - lastMetaTouch < 700 && e.submitter) return;
      showMessage(msg, "");
      if (resendBtn) resendBtn.hidden = true;
      if (!validateForm(loginForm, names)) return;
      const btn = loginForm.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await login({
          email: loginForm.email.value,
          password: loginForm.password.value,
          remember: loginForm.remember.checked,
        });
        showMessage(msg, "Tudo certo! Abrindo o NexaMatch...", "success");
        setTimeout(() => (window.location.href = "index.html"), 600);
      } catch (err) {
        showMessage(msg, friendlyError(err), "error");
        if (resendBtn && err && err.code === "nexa/email-not-verified") resendBtn.hidden = false;
        btn.disabled = false;
      }
    });
  }

  if (registerForm) {
    const names = ["name", "email", "username", "birth", "gender", "country", "city", "password", "confirmPassword"];

    // país: lista completa (Brasil já vem marcado) e a bandeira ao lado
    const countrySelect = registerForm.country;
    const countryFlag = document.getElementById("country-flag");
    const showCountryFlag = function () {
      if (!countryFlag) return;
      const code = cleanCountry(countrySelect.value);
      countryFlag.hidden = !code;
      if (code) {
        countryFlag.src = flagSrc(code, 40);
        countryFlag.srcset = flagSrc(code, 80) + " 2x";
        countryFlag.alt = "Bandeira: " + countryName(code);
      }
    };
    countrySelect.innerHTML = countryOptionsHtml(DEFAULT_COUNTRY);
    countrySelect.addEventListener("change", function () {
      showCountryFlag();
      setFieldError(registerForm, "city", "");
    });
    showCountryFlag();

    // cidade: no Brasil vem da lista de municípios (IBGE); nos outros países, texto livre
    const picker = createCityPicker({
      countrySelect: countrySelect,
      cityInput: registerForm.city,
      textBox: document.getElementById("city-text"),
      pickerBox: document.getElementById("city-pick"),
      stateSelect: document.getElementById("state-pick"),
      citySelect: document.getElementById("city-pick-city"),
      onFallback: function () {
        const status = document.getElementById("city-status");
        if (status) status.textContent = "Não consegui carregar a lista de cidades. Digite no formato Cidade, UF.";
      },
    });

    liveValidate(registerForm, names);

    // username: só letras minúsculas, números, ponto e _
    registerForm.username.addEventListener("input", function () {
      this.value = this.value.toLowerCase().replace(/[^a-z0-9._@]/g, "");
    });

    // cidade pela localização (só roda quando a pessoa toca no botão)
    const geoBtn = document.getElementById("geo-btn");
    const cityStatus = document.getElementById("city-status");
    if (geoBtn) geoBtn.addEventListener("click", async function () {
      const say = (t) => { if (cityStatus) cityStatus.textContent = t; };
      if (!("geolocation" in navigator)) { say("Seu navegador não informa a localização. Digite a cidade."); return; }
      geoBtn.disabled = true;
      say("Procurando sua cidade...");
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 600000 })
        );
        const url = "https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + pos.coords.latitude +
          "&longitude=" + pos.coords.longitude + "&localityLanguage=pt";
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error("geocode");
        const data = await res.json();
        const cityName = String(data.city || data.locality || "").trim();
        if (!cityName) throw new Error("geocode");
        const uf = String(data.principalSubdivisionCode || "").split("-")[1] || String(data.principalSubdivision || "").trim();
        const place = [cityName, uf].filter(Boolean).join(", ").slice(0, 60);
        const geoCountry = cleanCountry(data.countryCode);
        if (geoCountry && geoCountry !== countrySelect.value) {
          countrySelect.value = geoCountry;
          showCountryFlag();
          picker.sync(true);
          setFieldError(registerForm, "country", "");
        }
        if (picker.isActive()) {
          const found = await picker.setFromValue(place);
          if (!found) {
            say("Não achei sua cidade na lista. Escolha o estado e a cidade.");
            return;
          }
        } else {
          registerForm.city.value = place;
        }
        setFieldError(registerForm, "city", "");
        say("Cidade preenchida. Confira se está certo.");
      } catch (error) {
        if (error && error.code === 1) say("Permissão negada. Libere a localização no navegador ou digite a cidade.");
        else say("Não consegui descobrir sua cidade agora. Digite manualmente.");
      } finally {
        geoBtn.disabled = false;
      }
    });
    registerForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      showMessage(msg, "");
      if (!validateForm(registerForm, names)) return;
      const btn = registerForm.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        const result = await register({
          name: registerForm.name.value,
          email: registerForm.email.value,
          password: registerForm.password.value,
          confirmPassword: registerForm.confirmPassword.value,
          gender: registerForm.gender.value,
          username: registerForm.username.value,
          country: registerForm.country.value,
          city: registerForm.city.value,
          birthDay: registerForm.birthDay.value,
          birthMonth: registerForm.birthMonth.value,
          birthYear: registerForm.birthYear.value,
        });
        if (result.verificationSent) {
          showMessage(msg, "Conta criada! Enviamos um link de confirmação para " + result.email + ". Abra o e-mail (veja também o spam) e clique no link para entrar.", "success");
        } else {
          showMessage(msg, "Conta criada, mas não conseguimos enviar o e-mail agora. Na tela de login você pode pedir o reenvio.", "error");
        }
        setTimeout(() => (window.location.href = "login.html" + (result.verificationSent ? "?verificar=1" : "")), 4000);
      } catch (err) {
        showMessage(msg, friendlyError(err), "error");
        btn.disabled = false;
      }
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", wirePage);
} else {
  wirePage();
}
