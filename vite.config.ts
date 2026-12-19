import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Chemins depuis la racine : les pages ont leur propre adresse (voir ui/pageHistory.ts).
  base: '/',
});
