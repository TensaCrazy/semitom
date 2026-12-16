# Semitom — Transpositor Musical

Aplicativo web gratuito para músicos: importe uma música e **transponha a tonalidade em semitons** (de −12 a +12), para cima ou para baixo, **sem alterar a velocidade nem a duração**.

Tudo roda no navegador. O áudio nunca sai do aparelho — nada é enviado para servidor.

## Recursos

- Importar áudio por botão ou arrastar e soltar (MP3, WAV, M4A, OGG, FLAC e outros formatos suportados pelo navegador)
- Player limpo estilo Spotify: play/pause, ±10s, faixa anterior/próxima, repetir
- Forma de onda clicável para navegar na música
- Transposição em tempo real de −12 a +12 semitons, com nome do intervalo (ex.: +2 = segunda maior)
- Calculadora de tons: escolha o tom original e o desejado e o app calcula os semitons
- Ajuste fino de afinação em cents (−50 a +50)
- Repetição de trecho A–B para estudar uma parte específica
- Controle de volume com mudo
- Baixar a versão transposta em WAV (mesma duração, só muda o tom)
- Música de exemplo embutida para testar sem arquivo
- Lista de músicas (vários arquivos)
- Atalhos de teclado e controles na tela de bloqueio do celular (Media Session)
- Funciona como app instalável (PWA) e offline depois da primeira visita
- Interface responsiva: computador, celular e tablet

## Como publicar grátis (GitHub + Vercel)

### 1. GitHub (onde fica o código)

1. Crie um repositório novo no GitHub (ex.: `semitom`).
2. Envie todos os arquivos deste projeto para o repositório (branch `main`).

### 2. Vercel (onde o site fica no ar)

1. Acesse [vercel.com](https://vercel.com) e clique em **Sign Up**.
2. Escolha **Continue with GitHub** e autorize com a mesma conta do GitHub.
3. Clique em **Add New → Project** e importe o repositório `semitom`.
4. Não mude nada: o projeto é um site estático, sem etapa de build. Clique em **Deploy**.
5. Em menos de um minuto o site estará no ar em `https://semitom.vercel.app` (ou nome parecido).

A cada atualização enviada ao GitHub, a Vercel republica o site automaticamente. O plano Hobby da Vercel é gratuito para uso pessoal.

> Alternativa também gratuita: GitHub Pages (Settings → Pages → branch `main`). Como o app usa AudioWorklet, ele precisa de HTTPS — tanto a Vercel quanto o GitHub Pages oferecem.

## Rodar localmente

Qualquer servidor estático serve. Por exemplo:

```bash
python3 -m http.server 8000
# abra http://localhost:8000
```

Abrir o `index.html` direto pelo arquivo (`file://`) não funciona para o processamento de tom, porque o navegador exige um servidor (http/https) para AudioWorklet.

## Estrutura do projeto

```
index.html                  Interface do player
styles.css                  Estilos (responsivo, tema escuro)
app.js                      Lógica do player e da transposição
js/music.js                 Teoria musical, forma de onda e exportação WAV
vendor/soundtouch/          Biblioteca SoundTouchJS (AudioWorklet) — MPL-2.0
icon.svg, icon-*.png        Ícones do app
manifest.webmanifest        Manifesto PWA (instalável no celular)
sw.js                       Service worker (funciona offline)
vercel.json                 Configuração de hospedagem na Vercel
tests/                      Testes automatizados
```

## Como a transposição funciona

O áudio é decodificado no navegador e reproduzido através do processador **SoundTouchJS** rodando em um AudioWorklet. O SoundTouch combina reamostragem com time-stretching (WSOLA): ele muda a altura das notas e compensa o tempo, então a música toca na mesma velocidade e com a mesma duração, só em outro tom. O parâmetro de tempo fica travado em 1×; apenas `pitchSemitones` muda.

A exportação em WAV usa o mesmo processador em modo offline (`OfflineAudioContext`) e codifica o resultado em PCM 16-bit.

## Testes

```bash
# Helpers de teoria musical e WAV (Node)
node tests/music.test.mjs

# Teste de ponta a ponta no navegador (mede a frequência real após transpor)
cd tests && npm install puppeteer-core && node run-pitch-test.mjs
```

Resultado esperado do teste de pitch: um tom de 440 Hz vira 220/330/494/880 Hz em −12/−5/+2/+12 semitons, com a duração intacta.

## Licenças

- Código do Semitom: livre para uso pessoal e estudo.
- SoundTouchJS (pasta `vendor/soundtouch/`): Mozilla Public License 2.0 — veja `vendor/soundtouch/LICENSE`.
