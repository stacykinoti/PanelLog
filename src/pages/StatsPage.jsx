import { useEffect, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
  PieChart, Pie, Legend,
} from 'recharts';
import { useAuth } from '../context/useAuth';
import { subscribeToLogUpdates, computeProfileSummary } from '../firebase/services';
import './StatsPage.css';

const ACCENT  = 'var(--clr-accent)';
const MUTED   = 'var(--clr-muted)';
const PALETTE = ['#C4352A','#D4453A','#A05030','#B07820','#3D8A65','#32b6ff','#e07040','#7a5c9a'];

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="stats-tooltip">
      <p className="stats-tooltip__label">{label}</p>
      <p className="stats-tooltip__value">{payload[0].value}</p>
    </div>
  );
};

export default function StatsPage() {
  const { currentUser } = useAuth();
  const [logs, setLogs]     = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser?.uid) return;
    setLoading(true);
    const unsub = subscribeToLogUpdates(currentUser.uid, (entries) => {
      setLogs(entries);
      setLoading(false);
    });
    return unsub;
  }, [currentUser?.uid]);

  if (loading) {
    return (
      <div className="container stats-page">
        <div className="spinner" style={{ marginTop: '4rem' }} />
      </div>
    );
  }

  if (logs.length === 0) {
    return (
      <div className="container stats-page fade-up">
        <header className="stats-header">
          <h1 className="section-title">Your Stats</h1>
          <p className="section-subtitle">Start logging comics to see your reading stats here.</p>
        </header>
        <div className="empty-state">
          <div className="empty-icon">📊</div>
          <p>No data yet. Log your first comic to get started!</p>
        </div>
      </div>
    );
  }

  const summary = computeProfileSummary(logs);

  // Ratings distribution (1–5 in 0.5 increments)
  const ratingBuckets = {};
  logs.forEach((l) => {
    if (!l.rating) return;
    const key = parseFloat(Number(l.rating).toFixed(1));
    ratingBuckets[key] = (ratingBuckets[key] || 0) + 1;
  });
  const ratingsData = Object.entries(ratingBuckets)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([r, count]) => ({ rating: `${r}★`, count }));

  // Monthly reading (last 12 months)
  const monthlyData = (summary.monthlyActivity || [])
    .slice(-12)
    .map((m) => ({ month: m.label, count: m.count }));

  // Genre breakdown
  const genreData = (summary.topGenres || []).map(({ genre, count }) => ({ name: genre, value: count }));

  // Top series
  const seriesData = (summary.topSeries || []).map(({ title, count }) => ({ title, count }));

  // Logs this year
  const thisYear = new Date().getFullYear();
  const logsThisYear = logs.filter((l) => {
    const d = l.createdAt?.toDate ? l.createdAt.toDate() : new Date(l.createdAt);
    return d instanceof Date && !Number.isNaN(d.getTime()) && d.getFullYear() === thisYear;
  }).length;

  return (
    <div className="container stats-page fade-up">
      <header className="stats-header">
        <h1 className="section-title">Your Stats</h1>
        <p className="section-subtitle">A breakdown of your reading habits.</p>
      </header>

      {/* ── Summary cards ── */}
      <section className="stats-summary">
        <div className="card stats-summary-card">
          <strong>{summary.totalRead}</strong>
          <span>Total Logged</span>
        </div>
        <div className="card stats-summary-card">
          <strong>{logsThisYear}</strong>
          <span>Logged This Year</span>
        </div>
        <div className="card stats-summary-card">
          <strong>{summary.avgRating ?? '—'}</strong>
          <span>Avg Rating</span>
        </div>
        <div className="card stats-summary-card">
          <strong>{summary.currentStreak ?? 0}d</strong>
          <span>Current Streak</span>
        </div>
        <div className="card stats-summary-card">
          <strong>{summary.longestStreak ?? 0}d</strong>
          <span>Longest Streak</span>
        </div>
        {summary.mostActiveMonth && (
          <div className="card stats-summary-card">
            <strong>{summary.mostActiveMonth}</strong>
            <span>Most Active Month</span>
          </div>
        )}
      </section>

      <div className="stats-grid">
        {/* ── Monthly activity ── */}
        {monthlyData.length > 0 && (
          <section className="card stats-chart-card stats-chart-card--wide">
            <h2 className="stats-chart-title">Monthly Reading Activity</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={monthlyData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} />
                <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(196,53,42,0.07)' }} />
                <Bar dataKey="count" fill={ACCENT} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </section>
        )}

        {/* ── Ratings distribution ── */}
        {ratingsData.length > 0 && (
          <section className="card stats-chart-card">
            <h2 className="stats-chart-title">Ratings Distribution</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={ratingsData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                <XAxis dataKey="rating" tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} />
                <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(196,53,42,0.07)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={40}>
                  {ratingsData.map((_, i) => (
                    <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </section>
        )}

        {/* ── Genre breakdown ── */}
        {genreData.length > 0 && (
          <section className="card stats-chart-card">
            <h2 className="stats-chart-title">Genre Breakdown</h2>
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie
                  data={genreData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                  labelLine={false}
                >
                  {genreData.map((_, i) => (
                    <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => [`${value} logs`, '']} />
                <Legend iconSize={10} iconType="circle" />
              </PieChart>
            </ResponsiveContainer>
          </section>
        )}

        {/* ── Most-read series ── */}
        {seriesData.length > 0 && (
          <section className="card stats-chart-card">
            <h2 className="stats-chart-title">Most-Read Series</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart
                data={seriesData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
              >
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} />
                <YAxis
                  type="category"
                  dataKey="title"
                  width={110}
                  tick={{ fontSize: 11, fill: MUTED }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(t) => t.length > 14 ? `${t.slice(0, 14)}…` : t}
                />
                <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(196,53,42,0.07)' }} />
                <Bar dataKey="count" fill={ACCENT} radius={[0, 4, 4, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </section>
        )}
      </div>
    </div>
  );
}
