import React, { useState } from 'react';
import {
  Lock,
  User,
  Mail,
  ShieldCheck,
  Eye,
  EyeOff,
  ArrowRight,
  UserPlus,
  LogIn,
  CheckCircle2,
  AlertCircle,
  Database,
} from 'lucide-react';
import { login, register } from '../utils/auth';

export default function AuthView({ onLoginSuccess }) {
  const [mode, setMode] = useState('login'); // 'login' or 'register'
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);

  // Login form state - clean, zero prefilled personal data
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form state with distinct, protected fields
  const [regName, setRegName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    setLoading(true);

    try {
      const res = await login(loginIdentifier, loginPassword);
      if (!res.success) {
        setErrorMsg(res.error || 'Invalid username/email or password.');
        return;
      }

      setSuccessMsg(`Welcome back, ${res.user.name || res.user.username}!`);
      setTimeout(() => {
        onLoginSuccess(res.user);
      }, 400);
    } catch (err) {
      setErrorMsg('An unexpected error occurred during login. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const cleanUser = regUsername.trim().toLowerCase();
    const cleanEmail = regEmail.trim().toLowerCase();

    if (!cleanUser || cleanUser.length < 3) {
      setErrorMsg('Trader Username must be at least 3 characters long.');
      return;
    }

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setErrorMsg('Passwords do not match. Please verify.');
      return;
    }

    if (regPassword.length < 10) {
      setErrorMsg('Password must be at least 10 characters long.');
      return;
    }
    if (regPassword.length > 128) {
      setErrorMsg('Password must not exceed 128 characters.');
      return;
    }

    setLoading(true);

    try {
      const res = await register({
        username: cleanUser,
        email: cleanEmail,
        name: regName,
        password: regPassword,
      });

      if (!res.success) {
        setErrorMsg(res.error || 'Registration failed.');
        return;
      }

      setSuccessMsg('Account registered successfully! Loading your journal...');
      setTimeout(() => {
        onLoginSuccess(res.user);
      }, 500);
    } catch (err) {
      setErrorMsg('An unexpected error occurred during registration. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-black text-white flex flex-col justify-center items-center p-3 sm:p-6 selection:bg-emerald-500 selection:text-black">
      {/* Background ambient radial glow */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden flex items-center justify-center">
        <div className="w-[500px] h-[500px] bg-emerald-500/5 blur-[120px] rounded-full" />
      </div>

      <div className="w-full max-w-md relative z-10 space-y-6">
        {/* Brand Header with Seamless Fintech Logo */}
        <div className="text-center space-y-2">
          <div className="max-w-[280px] sm:max-w-[320px] mx-auto relative group">
            <div className="absolute inset-0 bg-emerald-500/15 blur-2xl rounded-full transform scale-75 pointer-events-none" />
            <img
              src="/logo-banner.png"
              alt="Delta Journal • Track / Analyze / Grow"
              className="w-full h-auto object-contain block relative z-10 drop-shadow-[0_4px_24px_rgba(0,230,118,0.25)]"
            />
          </div>
          <p className="text-xs sm:text-sm text-neutral-400 font-medium">
            High-Precision Indian Stock Market & F&O Trading Journal
          </p>
          <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-neutral-900/90 border border-neutral-800 text-[11px] text-neutral-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Row-Level Security (RLS) & Private Tenancy</span>
          </div>
        </div>

        {/* Main Auth Card */}
        <div className="rounded-2xl bg-[#090909] border border-neutral-800 shadow-2xl p-5 sm:p-7 space-y-5">
          {/* Mode Switcher Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-black border border-neutral-850 gap-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`py-2 rounded-lg flex items-center justify-center space-x-2 transition ${
                mode === 'login'
                  ? 'bg-neutral-900 text-white border border-neutral-700/80 shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <LogIn className="w-4 h-4 text-emerald-400" />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`py-2 rounded-lg flex items-center justify-center space-x-2 transition ${
                mode === 'register'
                  ? 'bg-neutral-900 text-white border border-neutral-700/80 shadow'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <UserPlus className="w-4 h-4 text-cyan-400" />
              <span>Create Account</span>
            </button>
          </div>

          {/* Feedback Alerts */}
          {errorMsg && (
            <div className="space-y-2 animate-fadeIn">
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-400 text-xs flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              {errorMsg.toLowerCase().includes('already') && mode === 'register' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setLoginIdentifier(regEmail || regUsername);
                    setErrorMsg('');
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-xs text-cyan-400 font-bold flex items-center justify-center space-x-2 transition"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Go to Sign In with this Account</span>
                </button>
              )}
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-400 text-xs flex items-center space-x-2 animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* LOGIN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                  Username or Email
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type="text"
                    required
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    placeholder="Enter your username or email"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-3 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-emerald-400 transition"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                    Password
                  </label>
                  <span className="text-[10px] text-neutral-500">Case-sensitive</span>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    maxLength={128}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-10 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-emerald-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="p-1.5 text-neutral-500 hover:text-white absolute right-2.5 top-2.5"
                    title={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm tracking-wide flex items-center justify-center space-x-2 shadow-[0_0_20px_rgba(0,230,118,0.3)] transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <span>Authenticating...</span>
                ) : (
                  <>
                    <span>Enter Trading Journal</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {/* REGISTER FORM */}
          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                  Full Name / Trader Alias
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-3 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-cyan-400 transition"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                    Trader Username
                  </label>
                  <span className="text-[10px] text-cyan-400/90 font-medium">Strictly Unique</span>
                </div>
                <div className="relative">
                  <User className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    placeholder="Choose a unique username"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-3 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-cyan-400 transition"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                    Email Address
                  </label>
                  <span className="text-[10px] text-cyan-400/90 font-medium">Cannot Be Reused</span>
                </div>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="your-email@gmail.com"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-3 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-cyan-400 transition"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                  Password (10–128 characters)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    maxLength={128}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-10 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-cyan-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="p-1.5 text-neutral-500 hover:text-white absolute right-2.5 top-2.5"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-neutral-300 uppercase tracking-wider block">
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-500 absolute left-3 top-3.5" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    maxLength={128}
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-black border border-neutral-800 rounded-xl pl-9 pr-3 py-2.5 text-xs sm:text-sm text-white placeholder-neutral-600 focus:outline-none focus:border-cyan-400 transition"
                  />
                </div>
              </div>

              {/* RLS Identity & Anti-Collision Guarantee */}
              <div className="p-3 rounded-xl bg-neutral-900/80 border border-neutral-800 text-[11px] text-neutral-300 space-y-1">
                <div className="flex items-center space-x-1.5 text-cyan-400 font-semibold">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Strict Identity Protection & Anti-Collision</span>
                </div>
                <div className="text-neutral-400 text-[10.5px] leading-relaxed">
                  • Usernames and emails are strictly unique. Re-registration or impersonating an existing user is blocked.
                  <br />
                  • Existing trade history and diary entries are automatically preserved and linked.
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-black font-black text-sm tracking-wide flex items-center justify-center space-x-2 shadow-[0_0_20px_rgba(34,211,238,0.3)] transition active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <span>Registering Account...</span>
                ) : (
                  <>
                    <span>Create My Trading Account</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Security & Version Footnote */}
        <div className="text-center text-[11px] text-neutral-500 space-y-1">
          <div>Unified Standard Version • All Features Included for All Traders</div>
          <div>NSE / BSE Equities & Derivatives • High-Speed Execution</div>
        </div>
      </div>
    </div>
  );
}
