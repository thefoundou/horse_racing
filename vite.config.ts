import { defineConfig } from 'vite';

export default defineConfig({
  // The dev server listens on localhost only. `npm run dev:lan` (vite --host) opens it to your
  // Wi-Fi so phones can join; stop it when you're done, since anyone on that network can reach it
  // (and, through the proxy, your local Worker).
  // The lobbies live in the Worker: run `npm run dev:worker` alongside
  // `npm run dev`, and /api (including the WebSockets) is proxied to it.
  server: {
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  build: { target: 'es2020' },
});
