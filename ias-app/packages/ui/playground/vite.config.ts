import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/* Run from ias-app/: npx vite packages/ui/playground --port 5199 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
});
