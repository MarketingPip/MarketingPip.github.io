/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    '*.html',
    './src/**/*.html',
    './src/**/*.js',
    './src/**/*.mjs',
    './scripts/build.mjs',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['JVV Site Sans', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Arial', 'sans-serif'],
        serif: ['JVV Editorial Serif', 'Georgia', 'Times New Roman', 'serif'],
      },
      colors: {
        stone: {
          50: '#fafaf9',
          100: '#f5f5f4',
          200: '#e7e5e4',
          300: '#d6d3d1',
          400: '#a8a29e',
          500: '#78716c',
          600: '#57534e',
          900: '#1c1917',
        },
        amber: {
          900: '#78350f',
        },
      }
    }
  },
  plugins: [],
}
