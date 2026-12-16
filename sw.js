// Service worker do Semitom: guarda o app para abrir rápido e funcionar offline.
// Apenas arquivos do próprio site são guardados; nenhum áudio do usuário é salvo aqui.
//
// v2: corrige a abertura do app instalado. A hospedagem redireciona /index.html
// para /; respostas redirecionadas guardadas no cache fazem a navegação falhar
// (ERR_FAILED) quando o service worker as entrega. Por isso toda resposta é
// "limpa" (reconstruída sem a marca de redirecionamento) antes de ser guardada
// ou entregue, e as navegações tentam a rede primeiro.

const CACHE = "semitom-v2";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./js/music.js",
  "./vendor/soundtouch/constants.js",
  "./vendor/soundtouch/SoundTouchNode.js",
  "./vendor/soundtouch/processOffline.js",
  "./vendor/soundtouch/soundtouch-processor.js",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./manifest.webmanifest",
];

async function cleanResponse(response) {
  if (!response || !response.redirected) return response;
  const body = await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        ASSETS.map(async (asset) => {
          const response = await fetch(asset, { cache: "reload" });
          if (response.ok) await cache.put(asset, await cleanResponse(response));
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;

  // Navegações (abrir o site ou o app instalado): rede primeiro, cache como reserva.
  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await cleanResponse(await fetch(event.request));
        } catch {
          const cache = await caches.open(CACHE);
          const cached =
            (await cache.match("./", { ignoreSearch: true })) ||
            (await cache.match("./index.html", { ignoreSearch: true }));
          return cached ? cleanResponse(cached) : Response.error();
        }
      })()
    );
    return;
  }

  // Demais arquivos: cache primeiro, atualizando em segundo plano.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(event.request);
      const network = fetch(event.request)
        .then(async (response) => {
          if (response.ok) await cache.put(event.request, await cleanResponse(response.clone()));
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })()
  );
});
