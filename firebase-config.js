/* =========================================================
   ClassControl — Integração Firebase
   =========================================================
   Este arquivo configura o Firebase Auth para login real.

   COMO ATIVAR:
   1. Crie um projeto Firebase (instruções no README)
   2. Cole abaixo a configuração do seu projeto (objeto firebaseConfig)
   3. Salve e faça commit no GitHub

   Se firebaseConfig.apiKey estiver vazio (default abaixo),
   o sistema continua usando localStorage para auth (modo demo).
   ========================================================= */

// ==================== CONFIGURE AQUI ====================
// Substitua os valores abaixo pelos do seu projeto Firebase.
// Você encontra em: Firebase Console → Configurações do projeto → Geral → Seus apps
window.firebaseConfig = {
  apiKey: "",              // Ex: "AIzaSyD..."
  authDomain: "",          // Ex: "classcontrol-xyz.firebaseapp.com"
  projectId: "",           // Ex: "classcontrol-xyz"
  storageBucket: "",       // Ex: "classcontrol-xyz.appspot.com"
  messagingSenderId: "",   // Ex: "123456789012"
  appId: ""                // Ex: "1:123:web:abc..."
};
// ========================================================

// Imports do Firebase via CDN ESM
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";

// Verifica se Firebase está configurado
const isFirebaseConfigured = !!(window.firebaseConfig && window.firebaseConfig.apiKey);

let firebaseApp = null;
let firebaseAuth = null;

if (isFirebaseConfigured) {
  try {
    firebaseApp = initializeApp(window.firebaseConfig);
    firebaseAuth = getAuth(firebaseApp);
    // Persiste sessão no navegador
    setPersistence(firebaseAuth, browserLocalPersistence).catch(console.error);
    console.log('🔥 Firebase configurado:', window.firebaseConfig.projectId);
  } catch (e) {
    console.error('Erro ao inicializar Firebase:', e);
  }
} else {
  console.log('💾 Firebase NÃO configurado — usando localStorage (modo demo)');
}

// ============= API EXPOSTA AO APP =============
window.classControlFirebase = {
  isConfigured: isFirebaseConfigured,
  auth: firebaseAuth,

  /** Cadastra novo usuário com email/senha */
  async signUp(name, email, password) {
    if (!firebaseAuth) throw new Error('Firebase não configurado');
    const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
    if (name) await updateProfile(cred.user, { displayName: name });
    return cred.user;
  },

  /** Login com email/senha */
  async signIn(email, password) {
    if (!firebaseAuth) throw new Error('Firebase não configurado');
    const cred = await signInWithEmailAndPassword(firebaseAuth, email, password);
    return cred.user;
  },

  /** Envia email de recuperação de senha */
  async sendReset(email) {
    if (!firebaseAuth) throw new Error('Firebase não configurado');
    await sendPasswordResetEmail(firebaseAuth, email);
  },

  /** Logout */
  async signOut() {
    if (!firebaseAuth) throw new Error('Firebase não configurado');
    await signOut(firebaseAuth);
  },

  /** Listener de mudança de estado de auth */
  onAuthChange(callback) {
    if (!firebaseAuth) { callback(null); return () => {}; }
    return onAuthStateChanged(firebaseAuth, callback);
  },

  /** Mensagens amigáveis para erros do Firebase */
  errorMessage(err) {
    const code = err?.code || '';
    const map = {
      'auth/email-already-in-use': 'Este e-mail já está cadastrado.',
      'auth/invalid-email': 'E-mail inválido.',
      'auth/operation-not-allowed': 'Cadastro por e-mail/senha não está habilitado no Firebase.',
      'auth/weak-password': 'Senha muito fraca. Use pelo menos 6 caracteres.',
      'auth/user-disabled': 'Conta desativada. Procure o administrador.',
      'auth/user-not-found': 'E-mail não encontrado.',
      'auth/wrong-password': 'Senha incorreta.',
      'auth/invalid-credential': 'E-mail ou senha incorretos.',
      'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos.',
      'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.'
    };
    return map[code] || err?.message || 'Erro desconhecido.';
  }
};
