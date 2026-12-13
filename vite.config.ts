import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the same build works at a domain root and under /<repo>/.
export default defineConfig({
    base: './',
    plugins: [react()],
});
