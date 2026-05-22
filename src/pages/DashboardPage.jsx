import { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from 'recharts';
import { useAuth } from '../context/useAuth';
import {
  computeProfileSummary,
  deleteLogEntry,
  subscribeToActivityFeed,
  subscribeToUserLogs,
  subscribeToGlobalTopSeries,
} from '../firebase/services';
import ComicCard from '../components/ComicCard';
import ActivityFeedCard from '../components/ActivityFeedCard';
import './DashboardPage.css';
import PostDetailModal from '../components/PostDetailModal';
import { exportUserReadingSummaryPdf } from '../utils/pdfSummary';

// ── Custom tooltip for the bar chart 
function CustomTooltip({ active, payload, label }) {
  if (active && payload && payload.length) {
    return (
      <div className="chart-tooltip">
        <p className="chart-tooltip__label">{label}</p>
        <p className="chart-tooltip__value">{payload[0].value} issues</p>
      </div>
    );
  }
  return null;
}

// ── Stat Card 
function StatCard({ icon, label, value, sub, accent }) {
  return (
    <div className="stat-card card" style={accent ? { borderColor: accent } : {}}>
      <div className="stat-card__icon" style={accent ? { color: accent } : {}}>{icon}</div>
      <div className="stat-card__body">
        <div className="stat-card__value">{value ?? '—'}</div>
        <div className="stat-card__label">{label}</div>
        {sub && <div className="stat-card__sub">{sub}</div>}
      </div>
    </div>
  );
}

export default function DashboardPage({ onQuickLog, onEditLog }) {
  const { currentUser }         = useAuth();
  const [logs,    setLogs]      = useState([]);
  const [summary, setSummary]   = useState(null);
  const [feed,    setFeed]      = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [selectedPost, setSelectedPost] = useState(null);
  const [selectedLogPost, setSelectedLogPost] = useState(null);
  const [selectedMonthKey, setSelectedMonthKey] = useState('');
  const [platformTopSeries, setPlatformTopSeries] = useState([]);
  const [trendWindow, setTrendWindow] = useState('weekly');
  const [trendMetric, setTrendMetric] = useState('logs');
  const [deleteError, setDeleteError] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfMessage, setPdfMessage] = useState('');

  useEffect(() => {
    if (!currentUser?.uid) return () => {};
    setLoadingLogs(true);

    const unsub = subscribeToUserLogs(currentUser.uid, (data) => {
      setLogs(data);
      setSummary(computeProfileSummary(data));
      setLoadingLogs(false);
    }, { limitCount: 200 });

    return unsub;
  }, [currentUser?.uid]);

  // Subscribe to real-time community feed
  useEffect(() => {
    const unsub = subscribeToActivityFeed((items) => setFeed(items));
    return unsub;
  }, []);

  useEffect(() => {
    const unsub = subscribeToGlobalTopSeries((rows) => setPlatformTopSeries(rows), {
      topN: 5,
      window: trendWindow,
      metric: trendMetric,
    });
    return unsub;
  }, [trendWindow, trendMetric]);

  useEffect(() => {
    if (!summary?.availableMonths?.length) {
      setSelectedMonthKey('');
      return;
    }
    if (!selectedMonthKey || !summary.availableMonths.some((m) => m.key === selectedMonthKey)) {
      setSelectedMonthKey(summary.defaultMonthKey || summary.availableMonths[0].key);
    }
  }, [summary, selectedMonthKey]);

  const recentLogs = logs.slice(0, 4);
  const communityFeed = feed.filter((item) => item.uid !== currentUser?.uid);
  const ACCENT_COLORS = ['#f5c518', '#e63946', '#457b9d', '#4caf50', '#ff9800'];
  const selectedMonth = useMemo(() => {
    if (!summary?.availableMonths?.length) return null;
    return summary.availableMonths.find((m) => m.key === selectedMonthKey) || summary.availableMonths[0];
  }, [summary, selectedMonthKey]);
  const dailyData = selectedMonth && summary?.dailyActivityByMonth
    ? (summary.dailyActivityByMonth[selectedMonth.key] || [])
    : [];
  const monthTotal = dailyData.reduce((sum, row) => sum + Number(row.count || 0), 0);

  const removeLogEntry = async (logId) => {
    if (!currentUser?.uid || !logId) return;
    await deleteLogEntry(currentUser.uid, logId);
    setLogs((prev) => prev.filter((entry) => entry.id !== logId));
    setSelectedLogPost((prev) => (prev?.id === logId ? null : prev));
  };

  const handleDeleteFromCard = async (logId) => {
    const confirmed = window.confirm('Delete this comic log from your diary?');
    if (!confirmed) return;

    setDeleteError('');
    try {
      await removeLogEntry(logId);
    } catch {
      setDeleteError('Could not delete that comic right now. Please try again.');
    }
  };

  const handleDeleteFromModal = async (entry) => {
    setDeleteError('');
    try {
      await removeLogEntry(entry?.id);
    } catch {
      setDeleteError('Could not delete that comic right now. Please try again.');
      throw new Error('delete-failed');
    }
  };

  const handleExportSummaryPdf = async () => {
    if (exportingPdf) return;

    setPdfMessage('');
    setExportingPdf(true);
    try {
      const fileName = exportUserReadingSummaryPdf({
        displayName: currentUser?.displayName || 'Reader',
        email: currentUser?.email || '',
        logs,
        summary,
        selectedMonthKey: selectedMonth?.key || '',
      });
      setPdfMessage(`Report downloaded as ${fileName}. Check your browser downloads.`);
    } catch {
      setPdfMessage('Could not generate your report right now. Please try again.');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="dashboard-page container">
      {/* ── Welcome banner ── */}
      <header className="dashboard-header fade-up">
        <div>
          <h1 className="section-title">
            Hey, {currentUser?.displayName?.split(' ')[0] || 'Reader'} 👋
          </h1>
          <p className="section-subtitle">
            Here's your reading universe at a glance.
          </p>
        </div>
        <div className="dashboard-header__actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportSummaryPdf}
            disabled={exportingPdf}
          >
            {exportingPdf ? 'Generating Report...' : 'Download Report PDF'}
          </button>
        </div>
      </header>

      {deleteError && <div className="alert alert-error">{deleteError}</div>}
      {pdfMessage && (
        <div className={`alert ${pdfMessage.startsWith('Report downloaded') ? 'alert-success' : 'alert-error'}`}>
          {pdfMessage}
        </div>
      )}

      {/* ── New user onboarding ── */}
      {!loadingLogs && logs.length === 0 && (
        <section className="card fade-up" style={{ textAlign: 'center', padding: '2.5rem 1.5rem', marginBottom: '2rem' }}>
          <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }}>📖</div>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.6rem', color: 'var(--clr-accent)', letterSpacing: '1px', marginBottom: '0.5rem' }}>
            Welcome to PanelLog!
          </h2>
          <p style={{ color: 'var(--clr-muted)', maxWidth: '380px', margin: '0 auto 1.5rem' }}>
            Start tracking your comic reading journey. Log your first issue to unlock your stats, charts, and reading history.
          </p>
          <button type="button" className="btn btn-primary" onClick={onQuickLog}>
            + Log Your First Comic
          </button>
        </section>
      )}

      {/* ── Stat cards ── */}
      {summary && (
        <section className="grid-4 fade-up" style={{ marginBottom: '2rem' }}>
          <StatCard
            icon="📚"
            label="Total Issues Read"
            value={summary.totalRead}
            accent="var(--clr-accent)"
          />
          <StatCard
            icon="⭐"
            label="Avg. Rating Given"
            value={summary.avgRating ? `${summary.avgRating} / 5` : null}
            sub={summary.avgRating ? `Based on ${logs.filter(l => l.rating).length} reviews` : 'No ratings yet'}
            accent="#f5c518"
          />
          <StatCard
            icon="🔥"
            label="Most Active Month"
            value={summary.mostActiveMonth}
            sub={summary.mostActiveDay
              ? `Peak day: ${summary.mostActiveDay.label} (${summary.mostActiveDay.count} logs)`
              : 'Peak reading period'}
            accent="var(--clr-accent2)"
          />
          <StatCard
            icon="📈"
            label="Reading Pace"
            value={summary.readingPace ? `${summary.readingPace}/mo` : null}
            sub="Avg over last 6 months"
            accent="var(--clr-accent3)"
          />
        </section>
      )}

      {/* ── Charts row ── */}
      {summary && summary.totalRead > 0 && (
        <section className="dashboard-charts fade-up">
          {/* Monthly Activity Bar Chart */}
          <div className="card chart-card">
            <h3 className="chart-title">Monthly Reading Activity</h3>
            <p className="chart-sub">Daily logs for a selected month</p>

            <div className="chart-month-controls">
              <select
                className="form-control chart-month-select"
                value={selectedMonth?.key || ''}
                onChange={(e) => setSelectedMonthKey(e.target.value)}
                disabled={!summary?.availableMonths?.length}
              >
                {(summary.availableMonths || []).map((month) => (
                  <option key={month.key} value={month.key}>{month.label}</option>
                ))}
              </select>
            </div>

            <p className="chart-sub" style={{ marginBottom: '0.6rem' }}>
              {selectedMonth ? `${monthTotal} issue${monthTotal === 1 ? '' : 's'} logged in ${selectedMonth.label}` : 'No month selected'}
            </p>

            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={dailyData} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
                <XAxis
                  dataKey="dayLabel"
                  tick={{ fill: 'var(--clr-muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: 'var(--clr-muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.05)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {dailyData.map((entry, i) => (
                    <Cell
                      key={i}
                      fill={entry.count > 0 ? 'var(--clr-accent)' : 'var(--clr-border)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>

            <div className="daily-scroll" aria-label="Daily reading activity">
              {dailyData.map((entry) => (
                <div key={`${selectedMonth?.key}-${entry.day}`} className={`daily-pill ${entry.count > 0 ? 'daily-pill--active' : ''}`}>
                  <strong>{entry.day}</strong>
                  <span>{entry.count}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Top Series chart */}
          <div className="card chart-card">
            <h3 className="chart-title">Top Series</h3>
            <div className="trend-window-controls" role="tablist" aria-label="Top series trend window">
              <button
                type="button"
                className={`btn btn-sm ${trendWindow === 'weekly' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setTrendWindow('weekly')}
              >
                Weekly
              </button>
              <button
                type="button"
                className={`btn btn-sm ${trendWindow === 'monthly' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setTrendWindow('monthly')}
              >
                Monthly
              </button>
            </div>
            <div className="trend-window-controls" role="tablist" aria-label="Top series ranking mode">
              <button
                type="button"
                className={`btn btn-sm ${trendMetric === 'logs' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setTrendMetric('logs')}
              >
                Highest Logs
              </button>
              <button
                type="button"
                className={`btn btn-sm ${trendMetric === 'rating' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setTrendMetric('rating')}
              >
                Highest Rating
              </button>
            </div>
            <p className="chart-sub">
              {trendMetric === 'logs'
                ? (trendWindow === 'weekly'
                  ? 'Most-logged comic series in the last 7 days'
                  : 'Most-logged comic series in the last 30 days')
                : (trendWindow === 'weekly'
                  ? 'Highest-rated comic series in the last 7 days'
                  : 'Highest-rated comic series in the last 30 days')}
            </p>

            {platformTopSeries.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart
                  data={platformTopSeries}
                  layout="vertical"
                  margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
                >
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: 'var(--clr-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="title"
                    width={110}
                    tick={{ fill: 'var(--clr-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v, _name, payload) => {
                      if (trendMetric === 'rating') {
                        const votes = payload?.payload?.ratingVotes || 0;
                        return [`${Number(v).toFixed(2)} / 5`, `Average rating (${votes} vote${votes === 1 ? '' : 's'})`];
                      }
                      return [`${v} issues`, 'Logged'];
                    }}
                    contentStyle={{ background: 'var(--clr-surface2)', border: '1px solid var(--clr-border)' }}
                    labelStyle={{ color: 'var(--clr-text)' }}
                    itemStyle={{ color: 'var(--clr-accent)' }}
                  />
                  <Bar dataKey={trendMetric === 'rating' ? 'metricValue' : 'count'} radius={[0, 4, 4, 0]}>
                    {platformTopSeries.map((_, i) => (
                      <Cell key={i} fill={ACCENT_COLORS[i % ACCENT_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="empty-state" style={{ marginTop: '0.4rem' }}>
                <p>No trend data in this window yet.</p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ── Main content row ── */}
      <section className="dashboard-main">
        {/* Recent reads */}
        <div>
          <div className="flex-between" style={{ marginBottom: '1rem' }}>
            <h2 className="section-title" style={{ fontSize: '1.4rem' }}>Recent Reads</h2>
            <Link to="/diary" className="btn btn-ghost btn-sm">View All →</Link>
          </div>

          {loadingLogs ? (
            <div className="spinner" />
          ) : recentLogs.length === 0 ? (
            <div className="empty-state card">
              <div className="empty-icon">📖</div>
              <h3>Your diary is empty</h3>
              <p>Log your first comic to start building your visual reading journal.</p>
            </div>
          ) : (
            <div className="grid-auto">
              {recentLogs.map((entry) => (
                <ComicCard
                  key={entry.id}
                  entry={entry}
                  onDelete={handleDeleteFromCard}
                  onEdit={onEditLog}
                  onOpen={setSelectedLogPost}
                />
              ))}
            </div>
          )}
        </div>

        {/* Live activity feed */}
        <aside className="dashboard-feed">
          <div className="flex-between" style={{ marginBottom: '1rem' }}>
            <h2 className="section-title" style={{ fontSize: '1.4rem' }}>
              Community Feed
              <span className="live-dot" title="Real-time" />
            </h2>
            <Link to="/discover" className="btn btn-ghost btn-sm">See More →</Link>
          </div>

          <div className="feed-list">
            {communityFeed.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🌍</div>
                <p>No other community posts yet. Invite friends to start sharing reads.</p>
              </div>
            ) : (
              communityFeed.slice(0, 8).map((item) => (
                <ActivityFeedCard key={item.id} item={item} onClick={() => setSelectedPost(item)} />
              ))
            )}
          </div>
        </aside>
      </section>

      {selectedPost && (
        <PostDetailModal item={selectedPost} onClose={() => setSelectedPost(null)} />
      )}

      {selectedLogPost && (
        <PostDetailModal
          item={selectedLogPost}
          onClose={() => setSelectedLogPost(null)}
          onDelete={handleDeleteFromModal}
        />
      )}
    </div>
  );
}
