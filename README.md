# 🎒 ClassControl

Sistema web para professores do **ensino infantil e fundamental I** gerenciarem sala de aula em tempo real.

> Modo Aula focado, notas com média, boletim, agenda com avisos, relatórios com IA, ocorrências formais. Tudo no navegador, com opção de auth real via Firebase.

---

## ✨ O que tem

### Sala de aula
- **Modo Aula** com foco por dimensão (Chamada / Comportamento / Participação / Atividade)
- Salvamento automático
- **Visão da turma** com status colorido (OK / Atenção / Crítico)
- **Linha do tempo** de cada aluno
- **Ocorrências formais** com data e ação tomada

### Avaliação
- **Notas** por matéria/bimestre, com média ponderada
- **Boletim consolidado** exportável em PDF
- Quantidade de avaliações por bimestre configurável
- Critérios de aprovação (média mínima e presença mínima) configuráveis

### Agenda
- Cadastro de **provas, trabalhos, eventos e lembretes**
- Avisos automáticos N dias antes (configurável por evento)
- Banner de avisos na home

### Escolas
- Cadastro de múltiplas escolas (nome, cidade, UF, endereço, direção)
- Cabeçalho institucional completo nos PDFs

### Relatórios com IA
- Pedagógico e Comportamental
- **3 níveis de extensão**: Resumido (120-200 palavras) · Padrão (400-700 palavras) · Estendido (700-1000 palavras com plano de ação detalhado) 🆕
- Geração com IA (Google Gemini ou OpenAI) ou template
- A IA usa todos os dados estruturados (notas, faltas, comportamento, ocorrências)
- Editável antes de exportar
- PDF com cabeçalho institucional

### Login
- **Modo demo (localStorage)**: funciona sem Firebase, mas dados ficam no navegador
- **Modo Firebase**: login real com email/senha, recuperação por email, sessão sincronizada 🆕

---

## 🚀 Como rodar localmente

```bash
python3 -m http.server 8000
# Acesse http://localhost:8000
```

### Conta demo (modo localStorage)
- **Email**: `demo@classcontrol.com`
- **Senha**: `demo`

---

## 🌐 Deploy no GitHub Pages

### Passo 1 — Subir os arquivos
1. Crie um repositório novo em [github.com/new](https://github.com/new)
2. Na pasta do projeto:
   ```bash
   git init
   git add .
   git commit -m "Primeiro deploy"
   git branch -M main
   git remote add origin https://github.com/SEU-USUARIO/SEU-REPO.git
   git push -u origin main
   ```

### Passo 2 — Ativar o Pages
1. No GitHub, abra o repositório → **Settings** → **Pages**
2. Em **Source**: `Deploy from a branch` → `main` → `/ (root)` → **Save**
3. Aguarde 1-2 minutos. URL fica: `https://SEU-USUARIO.github.io/SEU-REPO/`

### Atualizações futuras
```bash
git add . && git commit -m "Mudança" && git push
```

---

## 🔥 Configurando Firebase (login real e dados na nuvem)

> **Sem isso, o app funciona em modo demo (localStorage)** — totalmente funcional, mas dados ficam só no navegador atual.

### Passo 1 — Criar projeto Firebase
1. Acesse [console.firebase.google.com](https://console.firebase.google.com)
2. Faça login com sua conta Google
3. Clique em **Adicionar projeto** → dê o nome (ex: "classcontrol-meu") → continue até criar
4. Pode desativar Google Analytics se não quiser

### Passo 2 — Ativar Authentication
1. No menu lateral, **Build → Authentication**
2. Clique em **Começar**
3. Aba **Sign-in method**: ative **Email/senha** e salve

### Passo 3 — Pegar a configuração
1. Engrenagem ⚙️ no topo → **Configurações do projeto**
2. Aba **Geral**, role até **Seus apps**
3. Clique no ícone de web `</>`
4. Dê um apelido (ex: "ClassControl Web") → **Registrar app**
5. Copie o objeto `firebaseConfig` que aparece (algo como):
   ```js
   const firebaseConfig = {
     apiKey: "AIzaSy...",
     authDomain: "classcontrol-xyz.firebaseapp.com",
     projectId: "classcontrol-xyz",
     storageBucket: "classcontrol-xyz.appspot.com",
     messagingSenderId: "123...",
     appId: "1:123:web:abc..."
   };
   ```

### Passo 4 — Colar no projeto
1. Abra o arquivo `firebase-config.js` do ClassControl
2. Substitua o objeto `window.firebaseConfig` pelos valores copiados
3. Salve, faça `git add . && git commit -m "Firebase" && git push`

### Passo 5 — Adicionar domínio autorizado
1. No Firebase Console: **Authentication → Settings → Authorized domains**
2. Clique em **Add domain** e adicione:
   - `SEU-USUARIO.github.io` (sem caminho, só o domínio)
3. Salvar

Pronto! Agora o cadastro/login usa Firebase real. **localhost** já vem autorizado por padrão pra testes.

### ⚠️ Sobre segurança da apiKey
A `apiKey` do Firebase web NÃO é secreta — é apenas um identificador do projeto. A segurança real vem das **regras de segurança** (próxima fase) e dos domínios autorizados (Passo 5). É seguro versionar no git.

---

## 🤖 Configurando IA (relatórios)

Vá em **Configurações → Inteligência Artificial** e cole sua chave Google Gemini (grátis em [aistudio.google.com/apikey](https://aistudio.google.com/apikey)) ou OpenAI.

---

## 📁 Estrutura

```
classcontrol/
├── index.html
├── styles.css
├── app.js
├── firebase-config.js   # config do Firebase (auth)
└── README.md
```

---

## 🗺 Roadmap

- ✅ **Fase 1**: Auth Firebase (login real com email/senha)
- ⏳ **Fase 2**: Migrar dados pra Firestore (sincronização entre dispositivos)
- ⏳ **Fase 3**: Security rules + tempo real + backup JSON

---

**Feito para reduzir a papelada e devolver tempo do professor à sala de aula.**
