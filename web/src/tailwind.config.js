/** LAPICIDA — Tailwind config (design tokens from the Stitch "Stonemason Workshop" design system).
 *  Rebuild the CSS after changing classes:   cd web/src && npm install && npm run build
 */
module.exports = {
  content: ['../index.html', '../splash.html', '../js/**/*.js'],
  // class names built at runtime in app.js (log levels, row kinds)
  safelist: [{ pattern: /^(tag|msg)-(INFO|OK|WARN|ERROR|STEP)$/ }, { pattern: /^row-(default|manual|rule|error)$/ }],
  theme: {
    extend: {
      colors: {
        'bronze': '#A8702A',
        'bronze-hover': '#8C5B1F',
        'limestone': '#E9E2D4',
        'parchment': '#F5F0E6',
        'slate': '#2F2C29',
        'on-slate': '#F5F0E6',
        'granite': '#6E675E',
        'ink': '#1F1C1A',
        'verdigris': '#5E7F5A',
        'ochre': '#C48A1A',
        'ochre-tint': '#F4EAD2',
        'ochre-ink': '#6E4A08',
        'rule-tint': '#E3E7EA',
        'rule-ink': '#394B59',
        'terracotta': '#A4442F',
        'stone-canvas': '#5A5650',
        'cream-logo': '#F2EBDD',
        'selected': '#E6D5B3',
        'light-primary': '#8C5B1F',
        'light-on-primary': '#FFFFFF',
        'light-on-surface-variant': '#6B645C',
        'light-outline': '#6E675E',
        'light-outline-variant': '#CFC7B6',
      },
      borderRadius: { 'sm': '4px', 'DEFAULT': '6px', 'md': '6px', 'lg': '8px', 'full': '9999px' },
      spacing: {
        'gutter-xs': '4px', 'gutter-sm': '8px', 'gutter-md': '12px',
        'gutter-lg': '16px', 'gutter-xl': '24px', 'panel-pad': '14px',
      },
      fontFamily: {
        'display': ['Cinzel', 'Georgia', 'serif'],
        'headline': ['Cinzel', 'Georgia', 'serif'],
        'body': ['Inter', 'Segoe UI', 'sans-serif'],
        'label': ['Inter', 'Segoe UI', 'sans-serif'],
        'mono': ['"JetBrains Mono"', 'Consolas', 'monospace'],
      },
      fontSize: {
        'display-md': ['28px', { lineHeight: '34px', letterSpacing: '2px', fontWeight: '700' }],
        'headline-md': ['18px', { lineHeight: '24px', letterSpacing: '1px', fontWeight: '700' }],
        'title-md': ['14px', { lineHeight: '20px', letterSpacing: '0.8px', fontWeight: '600' }],
        'title-sm': ['11px', { lineHeight: '16px', letterSpacing: '1.2px', fontWeight: '700' }],
        'body-md': ['13px', { lineHeight: '18px' }],
        'body-sm': ['12px', { lineHeight: '16px' }],
        'label-md': ['13px', { lineHeight: '18px', fontWeight: '500' }],
        'label-sm': ['11px', { lineHeight: '14px', letterSpacing: '0.2px', fontWeight: '600' }],
        'mono-sm': ['12px', { lineHeight: '17px' }],
        'mono-xs': ['11px', { lineHeight: '15px' }],
      },
      transitionDuration: { 'state-change': '100ms', 'surface-enter': '150ms' },
      boxShadow: {
        'carved': 'inset 0 1px 0 rgba(255,255,255,0.65), inset 0 -1px 2px rgba(47,44,41,0.08)',
      },
    },
  },
  plugins: [require('@tailwindcss/forms')],
};
