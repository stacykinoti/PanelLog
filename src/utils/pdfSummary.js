import { jsPDF } from 'jspdf';

const PAGE_MARGIN = 16;

const asDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === 'function') {
    const d = value.toDate();
    return Number.isNaN(d?.getTime?.()) ? null : d;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const formatShortDate = (value) => {
  const d = asDate(value);
  if (!d) return 'N/A';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const clean = (value = '') => String(value).replace(/\s+/g, ' ').trim();

const getNiceAxisMax = (maxValue) => {
  const safeMax = Math.max(1, Number(maxValue) || 1);
  const padded = safeMax * 1.18; // Add headroom so bars do not touch full plot height/width.
  const magnitude = 10 ** Math.floor(Math.log10(padded));
  const normalized = padded / magnitude;

  let niceNormalized;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 2.5) niceNormalized = 2.5;
  else if (normalized <= 5) niceNormalized = 5;
  else niceNormalized = 10;

  return niceNormalized * magnitude;
};

export const exportUserReadingSummaryPdf = ({
  displayName = 'Reader',
  email = '',
  logs = [],
  summary = null,
  selectedMonthKey = '',
}) => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageHeight = doc.internal.pageSize.getHeight();
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - (PAGE_MARGIN * 2);
  let y = PAGE_MARGIN;

  const ensureSpace = (needed = 8) => {
    if (y + needed <= pageHeight - PAGE_MARGIN) return;
    doc.addPage();
    y = PAGE_MARGIN;
  };

  const addLine = (text, opts = {}) => {
    const {
      size = 11,
      weight = 'normal',
      color = [28, 33, 40],
      gap = 5,
      indent = 0,
    } = opts;

    doc.setFont('helvetica', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);

    const wrapped = doc.splitTextToSize(String(text), contentWidth - indent);
    const estimated = wrapped.length * (size * 0.38) + gap;
    ensureSpace(estimated + 1);

    doc.text(wrapped, PAGE_MARGIN + indent, y);
    y += estimated;
  };

  const section = (title) => {
    ensureSpace(10);
    doc.setDrawColor(205, 214, 225);
    doc.line(PAGE_MARGIN, y, pageWidth - PAGE_MARGIN, y);
    y += 4;
    addLine(title, {
      size: 12,
      weight: 'bold',
      color: [13, 24, 38],
      gap: 4,
    });
  };

  const drawMonthlyActivityChart = ({ title, points = [] }) => {
    const frameHeight = 78;
    addLine(title, { size: 10, weight: 'bold', color: [35, 47, 62], gap: 3 });
    ensureSpace(frameHeight + 4);

    const chartX = PAGE_MARGIN;
    const chartY = y;
    const chartW = contentWidth;
    const chartH = frameHeight;

    doc.setDrawColor(215, 224, 232);
    doc.roundedRect(chartX, chartY, chartW, chartH, 2, 2, 'S');

    const pad = { left: 12, right: 5, top: 8, bottom: 14 };
    const plotX = chartX + pad.left;
    const plotY = chartY + pad.top;
    const plotW = chartW - pad.left - pad.right;
    const plotH = chartH - pad.top - pad.bottom;

    doc.setDrawColor(188, 198, 209);
    doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);
    doc.line(plotX, plotY, plotX, plotY + plotH);

    if (!points.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(118, 128, 140);
      doc.text('No daily activity for this month.', plotX + 2, plotY + (plotH / 2));
      y += chartH + 6;
      return;
    }

    const dataMax = Math.max(1, ...points.map((p) => Number(p?.count || 0)));
    const axisMax = getNiceAxisMax(dataMax);
    const slotW = plotW / points.length;
    const barW = Math.max(1.4, Math.min(4.2, slotW * 0.72));

    // Horizontal guide lines + y-axis labels.
    [0, 0.25, 0.5, 0.75, 1].forEach((ratio) => {
      const gy = plotY + (plotH * (1 - ratio));
      doc.setDrawColor(230, 236, 242);
      doc.line(plotX, gy, plotX + plotW, gy);

      const tickValue = Math.round(axisMax * ratio);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(130, 140, 151);
      doc.text(String(tickValue), plotX - 3.5, gy + 1, { align: 'right' });
    });

    points.forEach((point, index) => {
      const count = Number(point?.count || 0);
      const h = (count / axisMax) * plotH;
      const bx = plotX + (slotW * index) + ((slotW - barW) / 2);
      const by = plotY + plotH - h;

      doc.setFillColor(count > 0 ? 29 : 196, count > 0 ? 155 : 205, count > 0 ? 240 : 214);
      doc.rect(bx, by, barW, h, 'F');

      const shouldLabel = points.length <= 10 || index % Math.ceil(points.length / 10) === 0;
      if (shouldLabel) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.6);
        doc.setTextColor(116, 126, 138);
        const dayLabel = String(point?.day || point?.dayLabel || index + 1);
        doc.text(dayLabel, bx + (barW / 2), plotY + plotH + 3.8, { align: 'center' });
      }
    });

    y += chartH + 6;
  };

  const drawTopSeriesChart = ({ title, rows = [] }) => {
    const frameHeight = 70;
    addLine(title, { size: 10, weight: 'bold', color: [35, 47, 62], gap: 3 });
    ensureSpace(frameHeight + 4);

    const chartX = PAGE_MARGIN;
    const chartY = y;
    const chartW = contentWidth;
    const chartH = frameHeight;

    doc.setDrawColor(215, 224, 232);
    doc.roundedRect(chartX, chartY, chartW, chartH, 2, 2, 'S');

    const pad = { left: 44, right: 8, top: 8, bottom: 8 };
    const plotX = chartX + pad.left;
    const plotY = chartY + pad.top;
    const plotW = chartW - pad.left - pad.right;
    const plotH = chartH - pad.top - pad.bottom;

    if (!rows.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(118, 128, 140);
      doc.text('No top-series data available yet.', plotX, plotY + (plotH / 2));
      y += chartH + 6;
      return;
    }

    const dataMax = Math.max(1, ...rows.map((r) => Number(r?.count || 0)));
    const axisMax = getNiceAxisMax(dataMax);
    const rowH = plotH / rows.length;
    const palette = [
      [29, 155, 240],
      [249, 24, 128],
      [0, 186, 124],
      [245, 197, 24],
      [255, 138, 0],
    ];

    // X-axis guide lines and scale labels for realistic horizontal-bar interpretation.
    [0, 0.25, 0.5, 0.75, 1].forEach((ratio) => {
      const xPos = plotX + (plotW * ratio);
      doc.setDrawColor(230, 236, 242);
      doc.line(xPos, plotY, xPos, plotY + plotH);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(130, 140, 151);
      doc.text(String(Math.round(axisMax * ratio)), xPos, plotY + plotH + 3.3, { align: 'center' });
    });

    rows.forEach((row, index) => {
      const yPos = plotY + (rowH * index);
      const count = Number(row?.count || 0);
      const barW = (count / axisMax) * plotW;
      const label = clean(row?.title || 'Untitled');
      const safeLabel = label.length > 26 ? `${label.slice(0, 26)}...` : label;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(95, 106, 118);
      doc.text(safeLabel, plotX - 1.8, yPos + (rowH * 0.64), { align: 'right' });

      const [r, g, b] = palette[index % palette.length];
      doc.setFillColor(r, g, b);
      doc.rect(plotX, yPos + 1.3, Math.max(0.8, barW), Math.max(2.6, rowH - 2.6), 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(58, 68, 80);
      doc.text(String(count), plotX + barW + 2, yPos + (rowH * 0.64));
    });

    y += chartH + 6;
  };

  const safeSummary = summary || {
    totalRead: logs.length,
    avgRating: null,
    topSeries: [],
    mostActiveMonth: 'N/A',
    readingPace: null,
  };

  const ratedLogs = logs.filter((entry) => Number(entry?.rating) > 0);
  const highestRated = [...ratedLogs]
    .sort((a, b) => {
      const byRating = Number(b?.rating || 0) - Number(a?.rating || 0);
      if (byRating !== 0) return byRating;
      return (asDate(b?.createdAt)?.getTime() || 0) - (asDate(a?.createdAt)?.getTime() || 0);
    })
    .slice(0, 5);

  const recentLogs = [...logs]
    .sort((a, b) => (asDate(b?.createdAt)?.getTime() || 0) - (asDate(a?.createdAt)?.getTime() || 0))
    .slice(0, 10);

  const generatedAt = new Date();
  const generatedLabel = generatedAt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  addLine('PanelLog Reading Summary Report', {
    size: 18,
    weight: 'bold',
    color: [12, 34, 56],
    gap: 7,
  });

  addLine(`Reader: ${clean(displayName) || 'Reader'}`, { size: 11, color: [70, 80, 93], gap: 4 });
  if (email) {
    addLine(`Email: ${clean(email)}`, { size: 10, color: [90, 100, 112], gap: 4 });
  }
  addLine(`Generated: ${generatedLabel}`, { size: 10, color: [90, 100, 112], gap: 6 });

  section('Overview');
  addLine(`Total comics logged: ${safeSummary.totalRead || 0}`);
  addLine(`Average rating: ${safeSummary.avgRating ? `${safeSummary.avgRating}/5` : 'No ratings yet'}`);
  addLine(`Reading pace: ${safeSummary.readingPace ? `${safeSummary.readingPace} per month` : 'Insufficient data'}`);
  addLine(`Most active month: ${safeSummary.mostActiveMonth || 'N/A'}`);

  section('Top Series');
  if ((safeSummary.topSeries || []).length === 0) {
    addLine('No top series data yet.');
  } else {
    safeSummary.topSeries.slice(0, 5).forEach((row, idx) => {
      addLine(`${idx + 1}. ${clean(row?.title) || 'Untitled'} - ${Number(row?.count || 0)} log(s)`, { indent: 2 });
    });
  }

  const availableMonths = Array.isArray(safeSummary?.availableMonths) ? safeSummary.availableMonths : [];
  const monthKey = selectedMonthKey
    || safeSummary?.defaultMonthKey
    || (availableMonths.length ? availableMonths[0].key : '');
  const monthLabel = availableMonths.find((m) => m.key === monthKey)?.label || 'Selected Month';
  const monthlyPoints = safeSummary?.dailyActivityByMonth?.[monthKey] || [];

  section('Charts');
  drawMonthlyActivityChart({
    title: `Monthly Reading Activity (${monthLabel})`,
    points: monthlyPoints,
  });
  drawTopSeriesChart({
    title: 'Top Series by Log Count',
    rows: (safeSummary.topSeries || []).slice(0, 5),
  });

  section('Highest Rated Comics');
  if (highestRated.length === 0) {
    addLine('No rated comics available yet.');
  } else {
    highestRated.forEach((entry, idx) => {
      const title = clean(entry?.comicTitle) || 'Untitled';
      const issue = clean(entry?.issueNumber) ? ` #${clean(entry.issueNumber)}` : '';
      addLine(
        `${idx + 1}. ${title}${issue} - ${Number(entry?.rating || 0)}/5 (${formatShortDate(entry?.createdAt)})`,
        { indent: 2 }
      );
    });
  }

  section('Recent Activity');
  if (recentLogs.length === 0) {
    addLine('No recent logs found.');
  } else {
    recentLogs.forEach((entry, idx) => {
      const title = clean(entry?.comicTitle) || 'Untitled';
      const issue = clean(entry?.issueNumber) ? ` #${clean(entry.issueNumber)}` : '';
      const synopsis = clean(entry?.synopsis || '');
      const reflection = clean(entry?.reflection || '');
      const notes = synopsis || reflection;

      addLine(
        `${idx + 1}. ${title}${issue} - ${Number(entry?.rating || 0) || 'Unrated'} (${formatShortDate(entry?.createdAt)})`,
        { indent: 2, weight: 'bold', size: 10, gap: 4 }
      );

      if (notes) {
        const snippet = notes.length > 170 ? `${notes.slice(0, 170)}...` : notes;
        addLine(`Notes: ${snippet}`, { indent: 6, size: 9, color: [78, 89, 102], gap: 4 });
      }
    });
  }

  const filenameDate = generatedAt.toISOString().slice(0, 10);
  const safeName = clean(displayName || 'reader').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const fileName = `panellog-summary-${safeName || 'reader'}-${filenameDate}.pdf`;

  doc.save(fileName);
  return fileName;
};
