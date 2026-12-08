import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js';

let registered = false;

export function ensureChartsRegistered(): void {
  if (registered) return;
  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Title,
    Tooltip,
    Legend,
    Filler
  );
  registered = true;
}

export function chartThemeColors(theme: 'light' | 'dark') {
  const isDark = theme === 'dark';
  return {
    text: isDark ? '#CBD5E1' : '#334155',
    grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(15, 23, 42, 0.08)',
    violet: '#7C3AED',
    violetSoft: isDark ? 'rgba(139, 92, 246, 0.25)' : 'rgba(124, 58, 237, 0.16)',
    emerald: '#10B981',
    amber: '#F59E0B',
    sky: '#38BDF8',
  };
}
