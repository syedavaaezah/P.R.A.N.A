import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Printer, AlertTriangle, Clock } from 'lucide-react';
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
import type { PublicSharePayload } from '../../api/types';
import { api } from '../../api/client';
import { formatDate, formatDateTime } from '../../lib/format';
import { PublicLayout } from '../../layout/PublicLayout';
import { Badge, Button, Card, Skeleton } from '../../components/ui';

export function PublicSharePage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicSharePayload | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    api
      .getPublicShare(token)
      .then((res) => {
        setData(res);
        setLoading(false);
      })
      .catch(() => {
        setNotFound(true);
        setLoading(false);
      });
  }, [token]);

  if (loading) {
    return (
      <PublicLayout maxWidth="max-w-[880px]">
        <Skeleton className="h-96 mt-4" />
      </PublicLayout>
    );
  }

  if (notFound || !data) {
    return (
      <PublicLayout maxWidth="max-w-[880px]">
        <Card className="p-8 text-center space-y-3 mt-6">
          <AlertTriangle className="w-8 h-8 text-warning mx-auto" />
          <h1 className="text-[20px] font-bold text-text">This link is no longer valid</h1>
          <p className="text-[14px] text-muted">
            The shared medical link has expired, was revoked by the patient, or does not exist.
          </p>
        </Card>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout maxWidth="max-w-[880px]">
      <div className="space-y-6 py-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-bold text-text">
              Shared medical records for {data.first_name}, {data.age}
            </h1>
            <p className="text-[13px] text-muted flex items-center gap-1.5 mt-1">
              <Clock className="w-4 h-4" /> Access expires {formatDateTime(data.expires_at)}
            </p>
          </div>
          <Button variant="secondary" onClick={() => window.print()} className="no-print">
            <Printer className="w-4 h-4" /> Print / Save as PDF
          </Button>
        </div>

        <div className="rounded-xl bg-slate-100 border border-border px-4 py-2.5 text-[12px] text-muted">
          Read-only patient-shared view. Original uploaded files remain protected.
        </div>

        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold text-text">Selected records ({data.records.length})</h2>
          {data.records.map((rec) => (
            <Card key={rec.id} className="p-4 space-y-2 print-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[15px] font-semibold text-text">
                  {rec.record_type === 'prescription_item'
                    ? `${rec.fields.drug_name} ${rec.fields.strength}`
                    : rec.fields.report_name}
                </p>
                <div className="flex items-center gap-2 text-[12px] text-muted">
                  <span>{formatDate(rec.record_date)}</span>
                  <Badge tone={rec.record_type === 'lab_report' ? 'primary' : 'success'}>
                    {rec.record_type === 'lab_report' ? 'Lab report' : 'Prescription'}
                  </Badge>
                </div>
              </div>
              {rec.record_type === 'prescription_item' ? (
                <p className="text-[13px] text-muted">
                  {rec.fields.frequency_code} · {rec.fields.duration_text} · {rec.fields.timing}{' '}
                  {rec.doctor_name ? `· ${rec.doctor_name}` : ''}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {(rec.lab_values || []).map((lv) => (
                    <div
                      key={lv.test_name}
                      className="flex items-center justify-between rounded-lg bg-slate-50 border border-border px-3 py-2 text-[13px]"
                    >
                      <span className="font-medium">{lv.test_name}</span>
                      <span className={lv.flag === 'normal' ? 'text-text font-semibold' : 'text-warning font-bold'}>
                        {lv.value_text} {lv.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </section>

        {data.lab_series.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-[18px] font-semibold text-text">Lab trends</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {data.lab_series.map((series) => (
                <Card key={series.test_key} className="p-4 space-y-2 print-card">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[15px] font-semibold text-text">{series.display_name}</h3>
                    <span className="text-[12px] text-muted">{series.unit}</span>
                  </div>
                  <div className="h-48">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={series.points}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--prana-border)" />
                        <XAxis dataKey="date" tickFormatter={(d) => formatDate(d)} tick={{ fontSize: 11, fill: 'var(--prana-muted)' }} />
                        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: 'var(--prana-muted)' }} width={38} />
                        {series.ref_low !== null && series.ref_high !== null && (
                          <ReferenceArea y1={series.ref_low} y2={series.ref_high} fill="#16A34A" fillOpacity={0.08} />
                        )}
                        <Tooltip
                          labelFormatter={(d) => formatDate(String(d))}
                          contentStyle={{
                            backgroundColor: 'var(--prana-surface)',
                            borderColor: 'var(--prana-border)',
                            color: 'var(--prana-text)',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                          labelStyle={{ color: 'var(--prana-text)', fontWeight: 600 }}
                        />
                        <Line type="monotone" dataKey="value" stroke="var(--prana-primary)" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              ))}
            </div>
          </section>
        )}
      </div>
    </PublicLayout>
  );
}
