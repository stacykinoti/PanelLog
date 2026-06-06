import { useEffect, useRef, useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from 'recharts';
import { useAuth } from '../context/useAuth';
import {
  computeProfileSummary,
  deleteLogEntry,
  getUserProfile,
  saveReadingGoal,
  subscribeToActivityFeed,
  subscribeToFollowingFeed,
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
function StatCard({ icon, label, value, sub }) {
  return (
    <div className="stat-card card">
      <div className="stat-card__icon">{icon}</div>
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
  const [feedMode, setFeedMode] = useState('everyone');
  const [followingFeed, setFollowingFeed] = useState([]);
  const [readingGoal, setReadingGoal] = useState(0);
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [savingGoal, setSavingGoal] = useState(false);
  const [sharingStats, setSharingStats] = useState(false);
  const statsCardRef = useRef(null);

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

  // Load reading goal from user profile
  useEffect(() => {
    if (!currentUser?.uid) return;
    getUserProfile(currentUser.uid)
      .then((p) => { if (p?.readingGoal) setReadingGoal(Number(p.readingGoal)); })
      .catch(() => {});
  }, [currentUser?.uid]);

  // Subscribe to following feed when that tab is active
  useEffect(() => {
    if (feedMode !== 'following' || !currentUser?.uid) return () => {};
    return subscribeToFollowingFeed(currentUser.uid, (items) => setFollowingFeed(items));
  }, [feedMode, currentUser?.uid]);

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

  const handleSaveGoal = async () => {
    const n = Math.max(1, parseInt(goalDraft, 10) || 0);
    if (!n || !currentUser?.uid) return;
    setSavingGoal(true);
    try {
      await saveReadingGoal(currentUser.uid, n);
      setReadingGoal(n);
      setGoalModalOpen(false);
    } catch { /* silent */ }
    finally { setSavingGoal(false); }
  };

  const handleShareStats = async () => {
    if (!statsCardRef.current || sharingStats) return;
    setSharingStats(true);
    try {
      const html2canvas = (await import('html2canvas')).default;
      const canvas = await html2canvas(statsCardRef.current, {
        backgroundColor: '#0d1117',
        scale: 2,
        useCORS: true,
        logging: false,
      });
      const link = document.createElement('a');
      link.download = `panellog-stats-${currentUser?.displayName || 'reader'}-${new Date().getFullYear()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch { /* silent */ }
    finally { setSharingStats(false); }
  };

  const activeFeed = feedMode === 'following' ? followingFeed : communityFeed;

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
            className="btn btn-ghost btn-sm"
            onClick={handleShareStats}
            disabled={sharingStats || !summary}
            title="Download your stats as a shareable image"
          >
            {sharingStats ? 'Saving…' : '📸 Share Stats'}
          </button>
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
        <section className="grid-4 fade-up" style={{ marginBottom: '2rem', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
          <StatCard
            icon="📚"
            label="Total Issues Read"
            value={summary.totalRead}
          />
          <StatCard
            icon="⭐"
            label="Avg. Rating Given"
            value={summary.avgRating ? `${summary.avgRating} / 5` : null}
            sub={summary.avgRating ? `Based on ${logs.filter(l => l.rating).length} reviews` : 'No ratings yet'}
          />
          <StatCard
            icon="🔥"
            label="Most Active Month"
            value={summary.mostActiveMonth}
            sub={summary.mostActiveDay
              ? `Peak day: ${summary.mostActiveDay.label} (${summary.mostActiveDay.count} logs)`
              : 'Peak reading period'}
          />
          <StatCard
            icon="📈"
            label="Reading Pace"
            value={summary.readingPace ? `${summary.readingPace}/mo` : null}
            sub="Avg over last 6 months"
          />
          <StatCard
            icon="🔥"
            label="Current Streak"
            value={summary.currentStreak ? `${summary.currentStreak}d` : null}
            sub={summary.longestStreak ? `Best: ${summary.longestStreak} days` : 'Keep reading daily!'}
          />
        </section>
      )}

      {/* ── Reading goal ── */}
      {!loadingLogs && (
        <section className="card reading-goal-card fade-up">
          <div className="reading-goal-head">
            <div>
              <p className="reading-goal-label">{new Date().getFullYear()} Reading Goal</p>
              {readingGoal > 0
                ? <p className="reading-goal-count"><strong>{Math.min(logs.length, readingGoal)}</strong> / {readingGoal} comics</p>
                : <p className="reading-goal-count" style={{ color: 'var(--clr-muted)' }}>No goal set yet</p>
              }
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => { setGoalDraft(readingGoal > 0 ? String(readingGoal) : ''); setGoalModalOpen(true); }}
            >
              {readingGoal > 0 ? 'Change' : 'Set Goal'}
            </button>
          </div>
          {readingGoal > 0 && (
            <>
              <div className="reading-goal-bar">
                <div
                  className="reading-goal-fill"
                  style={{ width: `${Math.min(100, Math.round((logs.length / readingGoal) * 100))}%` }}
                />
              </div>
              <p className="reading-goal-pct">
                {Math.min(100, Math.round((logs.length / readingGoal) * 100))}% complete
                {logs.length >= readingGoal && ' 🎉'}
              </p>
            </>
          )}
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
            <h2 className="section-title section-title--sm">Recent Reads</h2>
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
            <div className="recent-reads-list">
              {recentLogs.map((entry) => (
                <ComicCard
                  key={entry.id}
                  entry={entry}
                  variant="row"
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
          <div className="feed-header">
            <h2 className="section-title section-title--sm">
              {feedMode === 'following' ? 'Following' : 'Community Feed'}
              <span className="live-dot" title="Real-time" />
            </h2>
            <div className="feed-tabs">
              <button
                type="button"
                className={`feed-tab ${feedMode === 'everyone' ? 'feed-tab--active' : ''}`}
                onClick={() => setFeedMode('everyone')}
              >Everyone</button>
              <button
                type="button"
                className={`feed-tab ${feedMode === 'following' ? 'feed-tab--active' : ''}`}
                onClick={() => setFeedMode('following')}
              >Following</button>
            </div>
          </div>

          <div className="feed-list">
            {activeFeed.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">{feedMode === 'following' ? '👥' : '🌍'}</div>
                <p>
                  {feedMode === 'following'
                    ? 'Follow some readers to see their activity here.'
                    : 'No community posts yet. Invite friends to start sharing reads.'}
                </p>
              </div>
            ) : (
              activeFeed.slice(0, 8).map((item) => (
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

      {/* ── Reading goal modal ── */}
      {goalModalOpen && (
        <div className="confirm-overlay" role="dialog" aria-modal="true">
          <div className="confirm-modal">
            <h3 style={{ margin: 0 }}>{new Date().getFullYear()} Reading Goal</h3>
            <p style={{ color: 'var(--clr-muted)', fontSize: '0.9rem', margin: 0 }}>
              How many comics do you want to read this year?
            </p>
            <input
              className="form-control"
              type="number"
              min="1"
              max="9999"
              placeholder="e.g. 50"
              value={goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              autoFocus
            />
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-ghost" onClick={() => setGoalModalOpen(false)}>Cancel</button>
              <button
                className="btn btn-primary"
                disabled={!goalDraft || parseInt(goalDraft, 10) < 1 || savingGoal}
                onClick={handleSaveGoal}
              >
                {savingGoal ? 'Saving…' : 'Set Goal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Hidden stats card (captured by html2canvas) ── */}
      <div
        ref={statsCardRef}
        style={{
          position: 'fixed', left: '-9999px', top: 0,
          width: '560px', padding: '2.5rem',
          background: '#0d1117',
          fontFamily: "'Inter', 'Segoe UI', sans-serif",
          color: '#e8edf0',
          borderRadius: '16px',
          pointerEvents: 'none',
        }}
      >
        <p style={{ margin: '0 0 0.25rem', fontSize: '0.75rem', fontWeight: 800, letterSpacing: '2px', textTransform: 'uppercase', color: '#1d9bf0' }}>PanelLog</p>
        <h2 style={{ margin: '0 0 1.5rem', fontSize: '1.5rem', fontWeight: 800, color: '#fff' }}>
          {currentUser?.displayName || 'Reader'}'s Reading Stats
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
          {[
            { icon: '📚', label: 'Total Comics Read', value: summary?.totalRead ?? 0 },
            { icon: '⭐', label: 'Avg. Rating', value: summary?.avgRating ? `${summary.avgRating}/5` : '—' },
            { icon: '🔥', label: 'Most Active Month', value: summary?.mostActiveMonth || '—' },
            { icon: '📈', label: 'Reading Pace', value: summary?.readingPace ? `${summary.readingPace}/mo` : '—' },
          ].map(({ icon, label, value }) => (
            <div key={label} style={{ background: '#161b22', borderRadius: '10px', padding: '1rem', borderTop: '2px solid #1d9bf0' }}>
              <div style={{ fontSize: '1.5rem', marginBottom: '0.35rem' }}>{icon}</div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#fff' }}>{value}</div>
              <div style={{ fontSize: '0.75rem', color: '#8b98a5', marginTop: '0.1rem' }}>{label}</div>
            </div>
          ))}
        </div>
        {readingGoal > 0 && (
          <div style={{ marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#8b98a5', marginBottom: '0.4rem' }}>
              <span>{new Date().getFullYear()} Goal</span>
              <span>{Math.min(logs.length, readingGoal)}/{readingGoal} comics</span>
            </div>
            <div style={{ height: '8px', background: '#161b22', borderRadius: '99px', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.min(100, Math.round((logs.length / readingGoal) * 100))}%`, background: '#1d9bf0', borderRadius: '99px' }} />
            </div>
          </div>
        )}
        <p style={{ margin: 0, fontSize: '0.7rem', color: '#5c6f7a' }}>Generated with PanelLog · {new Date().getFullYear()}</p>
      </div>
    </div>
  );
}
