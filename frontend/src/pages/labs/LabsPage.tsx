import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
} from 'recharts';
import {
  FlaskConical,
  CheckCircle2,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Lock,
  ExternalLink,
} from 'lucide-react';
import type {
  LabReportSummary,
  LabTestSeries,
  LabTestSummary,
} from '../../api/types';
import { api } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { formatDate } from '../../lib/format';
import { Badge, Button, Card, EmptyState, Select, Skeleton } from '../../components/ui';

type RangeFilter = '3m' | '6m' | '1y' | 'all';

export function LabsPage() {
  const { settings } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tests, setTests] = useState<LabTestSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>(searchParams.get('test') || '');
  const [range, setRange] = useState<RangeFilter>('all');
  const [series, setSeries] = useState<LabTestSeries | null>(null);
  const [reports, setReports] = useState<LabReportSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingSeries, setLoadingSeries] = useState(false);

  useEffect(() => {
    setLoading(true);
    Promise.all([api.listLabTests(), api.listLabReports()])
      .then(([testList, reportList]) => {
        setTests(testList);
        setReports(reportList);
        const paramKey = searchParams.get('test');
        if (paramKey && testList.some((t) => t.test_key === paramKey)) {
          setSelectedKey(paramKey);
        } else if (testList.length > 0) {
          setSelectedKey(testList[0].test_key);
        }
      })
      .finally(() => setLoading(false));
  }, [searchParams]);

  useEffect(() => {
    if (!selectedKey) return;
    setLoadingSeries(true);
    api
      .getLabSeries(selectedKey)
      .then(setSeries)
      .finally(() => setLoadingSeries(false));
  }, [selectedKey]);

  const filteredPoints = useMemo(() => {
    if (!series) return [];
    if (range === 'all') return series.points;
    const months = range === '3m' ? 3 : range === '6m' ? 6 : 12;
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    return series.points.filter((p) => new Date(p.date) >= cutoff);
  }, [series, range]);

  const changeText = useMemo(() => {
    if (!series || series.previous == null || series.delta == null) return null;
    if (series.delta === 0) return 'Same as previous report';
    const abs = Math.abs(series.delta).toFixed(1).replace(/\.0$/, '');
    return `${abs} ${series.delta > 0 ? 'higher' : 'lower'} than previous`;
  }, [series]);

  const latestPoint = series?.latest ?? series?.points[series.points.length - 1];

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-32" />
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (tests.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Lab Trends</h1>
          <p className="text-[14px] text-muted">Track your lab values over time and spot any changes.</p>
        </div>
        <EmptyState
          icon={<FlaskConical className="w-6 h-6" />}
          title="No Lab Reports Yet"
          description="Upload and confirm a lab report to track trends like Haemoglobin or HbA1c across visits."
          action={
            <Button onClick={() => navigate('/records')}>Go to Upload Records</Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Lab Trends</h1>
          <p className="text-[14px] text-muted">
            Track your lab values over time and compare them against the report’s reference range.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft text-success border border-green-200 px-3 py-1.5 text-[12px] font-medium">
          <Lock className="w-3.5 h-3.5" /> Your data is secure and encrypted
        </span>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-64">
          <Select
            aria-label="Select lab test"
            value={selectedKey}
            onChange={(e) => {
              setSelectedKey(e.target.value);
              setSearchParams({ test: e.target.value });
            }}
          >
            {tests.map((t) => (
              <option key={t.test_key} value={t.test_key}>
                {t.display_name} ({t.count})
              </option>
            ))}
          </Select>
        </div>
        <div className="w-44">
          <Select
            aria-label="Select date range"
            value={range}
            onChange={(e) => setRange(e.target.value as RangeFilter)}
          >
            <option value="all">All time</option>
            <option value="1y">Last 1 year</option>
            <option value="6m">Last 6 months</option>
            <option value="3m">Last 3 months</option>
          </Select>
        </div>
      </div>

      {loadingSeries || !series ? (
        <Skeleton className="h-96" />
      ) : (
        <>
          {/* Summary card above chart */}
          <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[13px] font-medium text-muted">
                Latest {series.display_name} · {formatDate(latestPoint?.date, settings.timezone)}
              </p>
              <div className="flex items-baseline gap-2">
                <span className="text-[32px] font-bold text-text">{latestPoint?.value ?? '—'}</span>
                <span className="text-[15px] font-medium text-muted">{series.unit}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {changeText && series.delta != null && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-border px-3 py-1.5 text-[13px] font-medium text-text">
                  {series.delta > 0 ? (
                    <ArrowUp className="w-3.5 h-3.5 text-muted" />
                  ) : series.delta < 0 ? (
                    <ArrowDown className="w-3.5 h-3.5 text-muted" />
                  ) : null}
                  <span>{changeText}</span>
                </div>
              )}

              {latestPoint?.flag === 'normal' ? (
                <Badge tone="success">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Within range
                </Badge>
              ) : (
                <Badge tone="warning">
                  <AlertCircle className="w-3.5 h-3.5" />{' '}
                  {latestPoint?.flag === 'high' ? 'Above range' : 'Below range'}
                </Badge>
              )}

              {series.ref_low !== null && series.ref_high !== null && (
                <span className="text-[12px] text-muted">
                  Ref: {series.ref_low}–{series.ref_high} {series.unit}
                </span>
              )}
            </div>
          </Card>

          {/* Chart + Lab Insights (moved from Home page) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-7 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[17px] font-semibold text-text">
                  {series.display_name} Trend
                </h2>
                <div className="flex items-center gap-4 text-[12px] text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-success" /> Normal
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-warning" /> Outside range (H/L)
                  </span>
                </div>
              </div>

              {filteredPoints.length < 2 && (
                <div className="rounded-lg bg-slate-50 border border-border px-3 py-2 text-[13px] text-muted">
                  Only one result recorded in this date range. Upload another report to see a trend line.
                </div>
              )}

              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={filteredPoints} margin={{ top: 18, right: 20, left: 4, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--prana-border)" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(d) => formatDate(d, settings.timezone)}
                      tick={{ fontSize: 12, fill: 'var(--prana-muted)' }}
                      stroke="var(--prana-border)"
                    />
                    <YAxis
                      domain={['auto', 'auto']}
                      tick={{ fontSize: 12, fill: 'var(--prana-muted)' }}
                      stroke="var(--prana-border)"
                      width={44}
                    />
                    {series.ref_low !== null && series.ref_high !== null && (
                      <ReferenceArea
                        y1={series.ref_low}
                        y2={series.ref_high}
                        fill="#16A34A"
                        fillOpacity={0.08}
                      />
                    )}
                    <Tooltip
                      formatter={(val: number) => [`${val} ${series.unit}`, series.display_name]}
                      labelFormatter={(lbl) => formatDate(String(lbl), settings.timezone)}
                      contentStyle={{
                        backgroundColor: 'var(--prana-surface)',
                        borderColor: 'var(--prana-border)',
                        color: 'var(--prana-text)',
                        borderRadius: '10px',
                        fontSize: '13px',
                        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
                      }}
                      labelStyle={{
                        color: 'var(--prana-text)',
                        fontWeight: 600,
                        marginBottom: '2px',
                      }}
                      itemStyle={{
                        color: 'var(--prana-primary)',
                        fontWeight: 600,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="value"
                      stroke="var(--prana-primary)"
                      strokeWidth={2.5}
                      dot={(props) => {
                        const { cx, cy, payload } = props;
                        if (cx === undefined || cy === undefined) return <g key={String(payload.date)} />;
                        const isNormal = payload.flag === 'normal';
                        const badge = payload.flag === 'high' ? 'H' : payload.flag === 'low' ? 'L' : '';
                        return (
                          <g key={String(payload.date)}>
                            <circle
                              cx={cx}
                              cy={cy}
                              r={5.5}
                              fill={isNormal ? 'var(--prana-success)' : 'var(--prana-warning)'}
                              stroke="var(--prana-surface)"
                              strokeWidth={2}
                            />
                            {badge && (
                              <text
                                x={cx}
                                y={cy - 10}
                                textAnchor="middle"
                                fontSize={10}
                                fontWeight={700}
                                fill="var(--prana-warning)"
                              >
                                {badge}
                              </text>
                            )}
                          </g>
                        );
                      }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[12px] text-muted">
                Values come from your confirmed lab reports and are compared against each report’s printed reference range.
              </p>
            </Card>

            {/* Lab Insights (moved from Home page) */}
            <Card className="lg:col-span-5 p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FlaskConical className="w-5 h-5 text-primary" />
                    <h2 className="text-[17px] font-semibold text-text">Lab Insights</h2>
                  </div>
                  <span className="text-[12px] text-muted">Click a test to view</span>
                </div>

                <div className="divide-y divide-border">
                  {tests.map((t) => {
                    const isSelected = t.test_key === selectedKey;
                    return (
                      <button
                        key={t.test_key}
                        type="button"
                        onClick={() => {
                          setSelectedKey(t.test_key);
                          setSearchParams({ test: t.test_key });
                        }}
                        className={`w-full text-left py-3 flex items-center justify-between gap-2 -mx-2 px-2 rounded-lg transition-colors cursor-pointer ${
                          isSelected ? 'bg-primary-soft/60' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <span className="text-[14px] font-medium text-text">{t.display_name}</span>
                        <div className="flex items-center gap-2.5">
                          <span className="text-[14px] font-semibold text-text">
                            {t.latest_value} {t.latest_unit}
                          </span>
                          <Badge tone={t.latest_flag === 'normal' ? 'success' : 'warning'}>
                            {t.latest_flag === 'normal' ? 'Within range' : t.latest_flag === 'high' ? 'High' : 'Low'}
                          </Badge>
                          {t.ref_low !== null && t.ref_high !== null && t.ref_low !== undefined && t.ref_high !== undefined && (
                            <span className="hidden xl:inline text-[12px] text-muted">
                              ({t.ref_low}–{t.ref_high})
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {latestPoint && (
                <div className="rounded-lg bg-primary-soft/60 border border-cyan-100 px-3 py-2 text-[13px] text-text">
                  Latest {series.display_name}: <strong>{latestPoint.value} {series.unit}</strong>.
                </div>
              )}
            </Card>
          </div>

          {/* Recent Lab Reports Table */}
          <Card className="p-5 space-y-4">
            <h2 className="text-[16px] font-semibold text-text">Recent lab reports</h2>
            {reports.length === 0 ? (
              <p className="text-[13px] text-muted">No lab reports listed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-border text-muted">
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Report</th>
                      <th className="py-2.5 pr-4">Key tests</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">View</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {reports.map((rep) => (
                      <tr key={rep.document_id} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-4 whitespace-nowrap font-medium text-text">
                          {formatDate(rep.date, settings.timezone)}
                        </td>
                        <td className="py-3 pr-4 font-medium text-text">{rep.report_name}</td>
                        <td className="py-3 pr-4">
                          <div className="flex flex-wrap gap-1.5">
                            {rep.key_tests.map((kt) => (
                              <span
                                key={kt.name}
                                className="rounded bg-slate-100 px-2 py-0.5 text-[12px] text-text"
                              >
                                {kt.name}: {kt.value} {kt.unit}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <Badge tone={rep.status.toLowerCase().includes('out') ? 'warning' : 'success'}>
                            {rep.status}
                          </Badge>
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => navigate(`/records/${rep.document_id}/review`)}
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Open
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
