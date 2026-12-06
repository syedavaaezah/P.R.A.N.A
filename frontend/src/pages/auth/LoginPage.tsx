import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HeartPulse, Lock, AlertCircle, UserCheck, ArrowLeft } from 'lucide-react';
import { Button, Card, Input } from '../../components/ui';
import { useAuth } from '../../lib/authContext';
import { ApiError, USE_MOCKS } from '../../api/client';
import { ThemeToggleButton } from '../../lib/themeContext';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not connect to the PRANA backend. Ensure FastAPI is running on port 8000.');
      }
    } finally {
      setLoading(false);
    }
  };

  const quickDemo = async (demoEmail: string) => {
    setError('');
    setLoading(true);
    try {
      await login(demoEmail, 'Demo@Prana2026!');
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-[400px] flex items-center justify-between mb-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-text"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Welcome
        </Link>
        <ThemeToggleButton />
      </div>

      <div className="w-full max-w-[400px] space-y-5">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-primary text-white shadow-sm">
            <HeartPulse className="w-6 h-6" />
          </div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">PRANA</h1>
          <p className="text-[14px] text-muted">
            Making medical records accessible when every second counts.
          </p>
        </div>

        <Card className="p-6 space-y-5">
          <h2 className="text-[20px] font-semibold text-text">Sign in</h2>

          {error && (
            <div className="rounded-lg bg-danger-soft border border-red-200 p-3 flex items-start gap-2.5 text-[13px] text-danger">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="demo.rohan@example.com"
            />
            <Input
              label="Password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <p className="text-[13px] text-center text-muted">
            New to PRANA?{' '}
            <Link to="/register" className="text-primary font-medium hover:underline">
              Create an account
            </Link>
          </p>
        </Card>

        {USE_MOCKS && (
          <Card className="p-4 space-y-2.5 bg-primary-soft/50 border-cyan-200">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-primary">
              <UserCheck className="w-4 h-4" />
              <span>Demo Accounts</span>
            </div>
            <div className="grid grid-cols-1 gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={loading}
                onClick={() => quickDemo('demo.rohan@example.com')}
                className="justify-between"
              >
                <span>Rohan Verma</span>
                <span className="text-[11px] text-muted">Diabetes, Labs &amp; Rx</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={loading}
                onClick={() => quickDemo('demo.neha@example.com')}
                className="justify-between"
              >
                <span>Neha Kulkarni</span>
                <span className="text-[11px] text-muted">Epilepsy, Labs &amp; Rx</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={loading}
                onClick={() => quickDemo('demo.ananya@example.com')}
                className="justify-between"
              >
                <span>Ananya Rao</span>
                <span className="text-[11px] text-muted">Asthma, Thyroid &amp; Rx</span>
              </Button>
            </div>
          </Card>
        )}

        <p className="text-center text-[12px] text-muted flex items-center justify-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> Encrypted personal health records &amp; emergency readiness
        </p>
      </div>
    </div>
  );
}
