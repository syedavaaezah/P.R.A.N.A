import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HeartPulse, AlertCircle, CheckCircle2, ShieldCheck, ArrowLeft } from 'lucide-react';
import { Badge, Button, Card, Input } from '../../components/ui';
import { api, ApiError } from '../../api/client';
import { getPasswordStrength } from '../../lib/format';
import { useAuth } from '../../lib/authContext';
import { useToast } from '../../components/ui/ToastContext';
import { ThemeToggleButton } from '../../lib/themeContext';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_RE = /^(?:\+91[\s-]?)?[6-9]\d{9}$|^\+[1-9]\d{7,14}$/;

export function RegisterPage() {
  const { login } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [dob, setDob] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Email or Mobile OTP verification state (delivered via backend SMTP / SMS API; never shown in UI)
  const [verifyChannel, setVerifyChannel] = useState<'email' | 'phone'>('email');
  const [codeSent, setCodeSent] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [confirmingCode, setConfirmingCode] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState(false);
  const [verifiedPhone, setVerifiedPhone] = useState(false);
  const [verificationToken, setVerificationToken] = useState<string | undefined>();
  const [verifyMessage, setVerifyMessage] = useState('');

  const strength = getPasswordStrength(password);
  const emailValid = EMAIL_RE.test(email.trim());
  const phoneValid = phone.trim().length > 0 && MOBILE_RE.test(phone.trim());
  const hasVerifiedContact = verifiedEmail || verifiedPhone;

  const handleSendCode = async () => {
    setError('');
    setVerifyMessage('');
    const target = verifyChannel === 'email' ? email.trim() : phone.trim();

    if (verifyChannel === 'email' && !emailValid) {
      setError('Please enter a valid email address before verifying.');
      return;
    }
    if (verifyChannel === 'phone' && !phoneValid) {
      setError('Please enter a valid 10-digit Indian mobile number (e.g. +91 98765 43210) before verifying.');
      return;
    }

    setSendingCode(true);
    try {
      await api.sendVerificationCode(verifyChannel, target);
      setCodeSent(true);
      setOtpInput('');
      setVerifyMessage(
        `A 6-digit verification code has been sent to ${target}. Check your ${
          verifyChannel === 'email' ? 'inbox (or spam folder)' : 'SMS messages'
        }.`
      );
    } catch (err) {
      setCodeSent(false);
      if (err instanceof ApiError && err.status === 404) {
        setError(
          'Backend endpoint POST /api/auth/verify-contact/send is not implemented yet. Ask your backend teammate to add SMTP/SMS OTP verification.'
        );
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(
          'Could not reach the backend verification service at /api/auth/verify-contact/send. Start FastAPI on port 8000 with SMTP/SMS configured.'
        );
      }
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError('');
    const target = verifyChannel === 'email' ? email.trim() : phone.trim();
    if (!otpInput.trim()) {
      setError('Enter the 6-digit code sent to your email or mobile.');
      return;
    }

    setConfirmingCode(true);
    try {
      const res = await api.confirmVerificationCode(verifyChannel, target, otpInput.trim());
      if (!res.verified) {
        setError('Invalid or expired verification code.');
        return;
      }
      if (verifyChannel === 'email') {
        setVerifiedEmail(true);
        showToast('Email verified.');
      } else {
        setVerifiedPhone(true);
        showToast('Mobile number verified.');
      }
      setVerificationToken(res.verification_token);
      setCodeSent(false);
      setOtpInput('');
      setVerifyMessage('');
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not verify code with backend service.'
      );
    } finally {
      setConfirmingCode(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!emailValid) {
      setError('Please enter a valid email address.');
      return;
    }
    if (phone.trim() && !phoneValid) {
      setError('Please enter a valid mobile number (e.g. +91 98765 43210) or leave it blank.');
      return;
    }
    if (!hasVerifiedContact) {
      setError('Please verify your email address or mobile number before creating an account.');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    if (!accepted) {
      setError('Please accept the terms of use and privacy policy before creating an account.');
      return;
    }

    setLoading(true);
    try {
      await api.register({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
        date_of_birth: dob,
        phone: phone.trim() || undefined,
        accepted_prototype_notice: true,
        verification_token: verificationToken,
      });
      await login(email.trim(), password);
      showToast('Account created.');
      navigate('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col items-center justify-center p-4 py-8 relative">
      <div className="w-full max-w-[460px] flex items-center justify-between mb-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-text"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Welcome
        </Link>
        <ThemeToggleButton />
      </div>

      <div className="w-full max-w-[460px] space-y-5">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-primary text-white shadow-sm">
            <HeartPulse className="w-6 h-6" />
          </div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Create PRANA account</h1>
          <p className="text-[14px] text-muted">
            PRANA - Making medical records accessible when every second counts.
          </p>
        </div>

        <Card className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg bg-danger-soft border border-red-200 p-3 flex items-start gap-2.5 text-[13px] text-danger">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <Input
              label="Full name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Rohan Verma"
            />

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-text">Email</span>
                {verifiedEmail && (
                  <Badge tone="success">
                    <CheckCircle2 className="w-3 h-3" /> Verified
                  </Badge>
                )}
              </div>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setVerifiedEmail(false);
                  setCodeSent(false);
                  setVerificationToken(undefined);
                }}
                placeholder="name@example.com"
                className="w-full rounded-lg border border-border px-3 py-2 text-[14px] min-h-[44px] bg-surface text-text"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Date of birth"
                type="date"
                required
                value={dob}
                onChange={(e) => setDob(e.target.value)}
              />
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-text">Mobile number (optional)</span>
                  {verifiedPhone && (
                    <Badge tone="success">
                      <CheckCircle2 className="w-3 h-3" /> Verified
                    </Badge>
                  )}
                </div>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setVerifiedPhone(false);
                    setCodeSent(false);
                    setVerificationToken(undefined);
                  }}
                  placeholder="+91 98765 43210"
                  className="w-full rounded-lg border border-border px-3 py-2 text-[14px] min-h-[44px] bg-surface text-text"
                />
              </div>
            </div>

            {/* Email / Mobile verification block */}
            <div className="rounded-xl border border-border bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-text flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-primary" /> Verify Email or Mobile
                </span>
                <div className="flex items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setVerifyChannel('email');
                      setCodeSent(false);
                      setVerifyMessage('');
                    }}
                    className={`px-2.5 py-1 rounded-full font-medium cursor-pointer ${
                      verifyChannel === 'email'
                        ? 'bg-primary text-white'
                        : 'bg-surface border border-border text-muted'
                    }`}
                  >
                    Email
                  </button>
                  <button
                    type="button"
                    disabled={!phone.trim()}
                    onClick={() => {
                      setVerifyChannel('phone');
                      setCodeSent(false);
                      setVerifyMessage('');
                    }}
                    className={`px-2.5 py-1 rounded-full font-medium cursor-pointer disabled:opacity-45 ${
                      verifyChannel === 'phone'
                        ? 'bg-primary text-white'
                        : 'bg-surface border border-border text-muted'
                    }`}
                  >
                    Mobile
                  </button>
                </div>
              </div>

              {(verifyChannel === 'email' && verifiedEmail) ||
              (verifyChannel === 'phone' && verifiedPhone) ? (
                <p className="text-[12px] text-success font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {verifyChannel === 'email' ? 'Email address verified.' : 'Mobile number verified.'}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={sendingCode}
                      onClick={handleSendCode}
                    >
                      {sendingCode
                        ? 'Sending…'
                        : codeSent
                        ? 'Resend code'
                        : `Send code to ${verifyChannel === 'email' ? 'email' : 'mobile'}`}
                    </Button>
                    {codeSent && (
                      <>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={otpInput}
                          onChange={(e) => setOtpInput(e.target.value)}
                          placeholder="6-digit code"
                          className="w-32 rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] min-h-[36px]"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={confirmingCode}
                          onClick={handleVerifyOtp}
                        >
                          {confirmingCode ? 'Checking…' : 'Confirm code'}
                        </Button>
                      </>
                    )}
                  </div>
                  {verifyMessage && (
                    <p className="text-[12px] text-primary font-medium">{verifyMessage}</p>
                  )}
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <Input
                label="Password"
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 10 characters"
              />
              <div className="flex items-center gap-2">
                <div className="flex-1 grid grid-cols-4 gap-1 h-1.5">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`rounded-full ${
                        strength.score >= step
                          ? strength.score >= 3
                            ? 'bg-success'
                            : strength.score === 2
                            ? 'bg-warning'
                            : 'bg-danger'
                          : 'bg-slate-200'
                      }`}
                    />
                  ))}
                </div>
                <span className="text-[11px] text-muted">{strength.label}</span>
              </div>
            </div>

            <Input
              label="Confirm password"
              type="password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter password"
            />

            <label className="flex items-start gap-2.5 pt-1 text-[13px] text-text cursor-pointer">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
              <span>I agree to PRANA’s terms of use and privacy policy.</span>
            </label>

            <Button type="submit" className="w-full" disabled={loading || !hasVerifiedContact}>
              {loading ? 'Creating account…' : 'Create account'}
            </Button>
          </form>

          <p className="text-[13px] text-center text-muted pt-1">
            Already have an account?{' '}
            <Link to="/login" className="text-primary font-medium hover:underline">
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
