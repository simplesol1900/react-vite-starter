import { FormEvent, useEffect, useState } from "react";

type Mode = "login" | "otp" | "reset-request" | "reset-password" | "dashboard";
type AdminResponse = {
  authenticated?: boolean;
  requiresTwoFactor?: boolean;
  resetAuthorized?: boolean;
  csrfToken?: string;
  codes?: string[];
  error?: string;
};

async function adminRequest(action: string, body: Record<string, unknown> = {}) {
  const response = await fetch("/api/admin.php", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
  });
  const data = (await response.json().catch(() => null)) as AdminResponse | null;
  if (!response.ok) {
    throw new Error(
      data?.error ||
        `The admin server returned HTTP ${response.status}. Check the database migrations and PHP error log.`,
    );
  }
  if (!data) {
    throw new Error("The admin server returned an invalid response. Check the PHP error log.");
  }
  return data ?? {};
}

function PasswordFields({
  password,
  confirmation,
  onPassword,
  onConfirmation,
}: {
  password: string;
  confirmation: string;
  onPassword: (value: string) => void;
  onConfirmation: (value: string) => void;
}) {
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="text-sm font-bold">New password</span>
        <input
          className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
          type="password"
          autoComplete="new-password"
          minLength={14}
          value={password}
          onChange={(event) => onPassword(event.target.value)}
          required
        />
      </label>
      <label className="block">
        <span className="text-sm font-bold">Confirm new password</span>
        <input
          className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
          type="password"
          autoComplete="new-password"
          minLength={14}
          value={confirmation}
          onChange={(event) => onConfirmation(event.target.value)}
          required
        />
      </label>
      <p className="text-xs text-[#18302b]/50">Use at least 14 characters.</p>
    </div>
  );
}

export default function AdminSecure() {
  const [mode, setMode] = useState<Mode>("login");
  const [loading, setLoading] = useState(true);
  const [csrfToken, setCsrfToken] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpPurpose, setOtpPurpose] = useState<"login" | "reset">("login");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [count, setCount] = useState(10);
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    void adminRequest("status")
      .then((data) => {
        if (data.authenticated) {
          setMode("dashboard");
          setCsrfToken(data.csrfToken ?? "");
        }
      })
      .catch((requestError) => {
        setError(requestError instanceof Error ? requestError.message : "Admin is unavailable.");
      })
      .finally(() => setLoading(false));
  }, []);

  function validateNewPassword() {
    if (newPassword.length < 14) {
      setError("Use a password with at least 14 characters.");
      return false;
    }
    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return false;
    }
    return true;
  }

  async function login(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await adminRequest("login", { username, password });
      setPassword("");
      setOtpCode("");
      setOtpPurpose("login");
      setMode("otp");
      setMessage("A six-digit code was sent to websitetoappinnovations@gmail.com.");
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  }

  async function requestReset(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await adminRequest("request_reset", { username });
      setOtpCode("");
      setOtpPurpose("reset");
      setMode("otp");
      setMessage("If the username is valid, a reset code was sent to the administrator email.");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Reset could not be started.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const data = await adminRequest("verify_2fa", { code: otpCode });
      setOtpCode("");
      setMessage("");
      if (data.resetAuthorized) {
        setNewPassword("");
        setConfirmation("");
        setMode("reset-password");
      } else {
        setCsrfToken(data.csrfToken ?? "");
        setMode("dashboard");
      }
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : "Code verification failed.");
    } finally {
      setLoading(false);
    }
  }

  async function resetPassword(event: FormEvent) {
    event.preventDefault();
    if (!validateNewPassword()) return;
    setLoading(true);
    setError("");
    try {
      const data = await adminRequest("reset_password", { newPassword });
      setCsrfToken(data.csrfToken ?? "");
      setNewPassword("");
      setConfirmation("");
      setMode("dashboard");
      setMessage("Your administrator password has been reset.");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Password reset failed.");
    } finally {
      setLoading(false);
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (!validateNewPassword()) return;
    setLoading(true);
    setError("");
    try {
      const data = await adminRequest("change_password", {
        currentPassword,
        newPassword,
        csrfToken,
      });
      setCsrfToken(data.csrfToken ?? "");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setShowChangePassword(false);
      setMessage("Your administrator password has been changed.");
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Password change failed.");
    } finally {
      setLoading(false);
    }
  }

  async function generateCodes() {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const data = await adminRequest("generate", { count, csrfToken });
      setCodes(data.codes ?? []);
      setCsrfToken(data.csrfToken ?? "");
      setMessage("Codes generated. Save them now; they are shown only in this session.");
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : "Code generation failed.");
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    setLoading(true);
    try {
      await adminRequest("logout", { csrfToken });
    } finally {
      setMode("login");
      setCsrfToken("");
      setCodes([]);
      setLoading(false);
    }
  }

  async function copyCodes() {
    await navigator.clipboard.writeText(codes.join("\n"));
    setMessage("Codes copied to your clipboard.");
  }

  function downloadCodes() {
    const url = URL.createObjectURL(new Blob([codes.join("\n")], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `paperwork-codes-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="min-h-screen bg-[#f3f1ec] px-4 py-8 text-[#18302b]">
      <div className="mx-auto max-w-xl overflow-hidden rounded-[28px] border border-black/5 bg-[#fbfaf7] shadow-[0_24px_80px_rgba(28,45,39,0.12)]">
        <header className="flex items-center justify-between border-b border-[#18302b]/10 px-6 py-5">
          <a className="flex items-center gap-3" href="/" aria-label="Return to Paperwork">
            <span className="grid size-9 place-items-center rounded-xl bg-[#d8ff5f] font-bold">
              P
            </span>
            <span className="text-sm font-bold">Paperwork Admin</span>
          </a>
          {mode === "dashboard" && (
            <button className="text-sm font-bold" type="button" onClick={logout}>
              Sign out
            </button>
          )}
        </header>

        <section className="p-6 sm:p-8">
          {loading && mode === "login" ? (
            <p className="text-sm text-[#18302b]/60">Checking secure session…</p>
          ) : mode === "login" ? (
            <form onSubmit={login}>
              <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#18302b]/45">
                Restricted access
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-[-0.03em]">Administrator login</h1>
              <div className="mt-6 space-y-4">
                <label className="block">
                  <span className="text-sm font-bold">Username</span>
                  <input
                    className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    autoComplete="username"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-bold">Password</span>
                  <input
                    className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
              </div>
              <button
                className="mt-6 w-full rounded-2xl bg-[#18302b] px-5 py-4 font-bold text-white disabled:opacity-60"
                disabled={loading}
              >
                {loading ? "Sending email code…" : "Continue"}
              </button>
              <button
                className="mt-4 w-full text-sm font-bold underline decoration-[#b3d93d] decoration-2 underline-offset-4"
                type="button"
                onClick={() => {
                  setError("");
                  setMode("reset-request");
                }}
              >
                Forgot or reset password
              </button>
            </form>
          ) : mode === "reset-request" ? (
            <form onSubmit={requestReset}>
              <h1 className="text-2xl font-bold tracking-[-0.03em]">Reset password</h1>
              <p className="mt-2 text-sm text-[#18302b]/60">
                Enter the administrator username. A verification code will be sent by email.
              </p>
              <label className="mt-6 block">
                <span className="text-sm font-bold">Username</span>
                <input
                  className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                />
              </label>
              <button
                className="mt-6 w-full rounded-2xl bg-[#18302b] px-5 py-4 font-bold text-white"
                disabled={loading}
              >
                Send reset code
              </button>
              <button
                className="mt-4 w-full text-sm font-bold"
                type="button"
                onClick={() => setMode("login")}
              >
                Return to login
              </button>
            </form>
          ) : mode === "otp" ? (
            <form onSubmit={verifyOtp}>
              <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#18302b]/45">
                Email verification
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-[-0.03em]">
                Enter your six-digit code
              </h1>
              <p className="mt-2 text-sm text-[#18302b]/60">
                Check websitetoappinnovations@gmail.com. The code expires in 10 minutes.
              </p>
              <input
                className="mt-6 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-4 text-center text-2xl font-bold tracking-[0.35em] outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                value={otpCode}
                onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                required
              />
              <button
                className="mt-6 w-full rounded-2xl bg-[#18302b] px-5 py-4 font-bold text-white"
                disabled={loading || otpCode.length !== 6}
              >
                {loading
                  ? "Verifying…"
                  : otpPurpose === "reset"
                    ? "Verify reset code"
                    : "Verify and sign in"}
              </button>
              <button
                className="mt-4 w-full text-sm font-bold"
                type="button"
                onClick={() => setMode(otpPurpose === "reset" ? "reset-request" : "login")}
              >
                Cancel
              </button>
            </form>
          ) : mode === "reset-password" ? (
            <form onSubmit={resetPassword}>
              <h1 className="text-2xl font-bold tracking-[-0.03em]">Choose a new password</h1>
              <div className="mt-6">
                <PasswordFields
                  password={newPassword}
                  confirmation={confirmation}
                  onPassword={setNewPassword}
                  onConfirmation={setConfirmation}
                />
              </div>
              <button
                className="mt-6 w-full rounded-2xl bg-[#18302b] px-5 py-4 font-bold text-white"
                disabled={loading}
              >
                Save new password
              </button>
            </form>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.15em] text-[#18302b]/45">
                    Invite management
                  </p>
                  <h1 className="mt-2 text-2xl font-bold tracking-[-0.03em]">Generate codes</h1>
                </div>
                <button
                  className="text-xs font-bold underline decoration-[#b3d93d] decoration-2 underline-offset-4"
                  type="button"
                  onClick={() => {
                    setShowChangePassword((current) => !current);
                    setError("");
                  }}
                >
                  Change password
                </button>
              </div>

              {showChangePassword && (
                <form
                  className="mt-6 rounded-2xl border border-[#18302b]/10 bg-white p-4"
                  onSubmit={changePassword}
                >
                  <label className="block">
                    <span className="text-sm font-bold">Current password</span>
                    <input
                      className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-[#fbfaf7] px-4 py-3.5 outline-none focus:border-[#18302b]"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      required
                    />
                  </label>
                  <div className="mt-4">
                    <PasswordFields
                      password={newPassword}
                      confirmation={confirmation}
                      onPassword={setNewPassword}
                      onConfirmation={setConfirmation}
                    />
                  </div>
                  <button
                    className="mt-5 w-full rounded-xl bg-[#18302b] px-4 py-3 font-bold text-white"
                    disabled={loading}
                  >
                    Update password
                  </button>
                </form>
              )}

              <label className="mt-6 block">
                <span className="text-sm font-bold">Number of codes</span>
                <input
                  className="mt-2 w-full rounded-2xl border border-[#18302b]/15 bg-white px-4 py-3.5 outline-none focus:border-[#18302b] focus:ring-4 focus:ring-[#d8ff5f]/45"
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(event) => setCount(Number(event.target.value))}
                />
              </label>
              <button
                className="mt-4 w-full rounded-2xl bg-[#18302b] px-5 py-4 font-bold text-white"
                type="button"
                disabled={loading}
                onClick={generateCodes}
              >
                {loading ? "Generating…" : "Generate secure codes"}
              </button>

              {codes.length > 0 && (
                <div className="mt-6 rounded-2xl border border-[#18302b]/10 bg-white p-4">
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-sm">
                    {codes.join("\n")}
                  </pre>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <button
                      className="rounded-xl border border-[#18302b]/15 px-3 py-3 text-sm font-bold"
                      type="button"
                      onClick={copyCodes}
                    >
                      Copy codes
                    </button>
                    <button
                      className="rounded-xl bg-[#d8ff5f] px-3 py-3 text-sm font-bold"
                      type="button"
                      onClick={downloadCodes}
                    >
                      Download
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="mt-4 text-sm font-semibold text-[#b6402c]" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="mt-4 text-sm font-semibold" role="status">
              {message}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
