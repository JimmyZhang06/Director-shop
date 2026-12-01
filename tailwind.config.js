export default {
  content: ['./index.html', './src/**/*.{html,js}'],
  theme: {
    extend: {
      colors: {
        ink: {
          primary: '#1E2227',
          secondary: '#5D646E',
          muted: '#8D939C'
        },
        warm: {
          accent: '#C4845C',
          soft: '#E8C5A8',
          sage: '#6B7E68'
        }
      },
      fontFamily: {
        serif: ['Georgia', '"Noto Serif SC"', '"Songti SC"', '"STSong"', 'serif'],
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Hiragino Sans GB"', 'sans-serif'],
        mono: ['"SF Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']
      }
    }
  }
};
