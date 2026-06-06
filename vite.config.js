import { defineConfig } from 'vite';

export default defineConfig({
  // './' にしておくとアプリ内(Capacitor)でもファイルを正しく読み込める
  base: './',
  build: {
    outDir: 'dist',
  },
});
