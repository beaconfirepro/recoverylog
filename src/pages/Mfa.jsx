import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Lock, Mail } from "lucide-react";
import GoogleIcon from "@/components/GoogleIcon";
import MfaFlow from "@/components/MfaFlow";
import MfaManage from "@/components/MfaManage";
import { MfaHeader, MfaNotice, MfaScreen, useAppInfo } from "@/components/MfaParts";
import { appParams } from "@/lib/app-params";
import { MfaError, finishSignIn, resumeMfa, signInToManageMfa, signInWithProvider } from "@/lib/authMfaFlow";
import { safeReturnTo } from "@/lib/authReturnTo";

const PROVIDERS = [
  { id: "google", flag: "enable_google_login", name: "Google" },
  { id: "microsoft", flag: "enable_microsoft_login", name: "Microsoft" },
  { id: "facebook", flag: "enable_facebook_login", name: "Facebook" },
  { id: "apple", flag: "enable_apple_login", name: "Apple" },
];

// Sign-in with a one-time email code that opens factor management: no SDK or seeded helper covers it.
async function post(path, body) {
  if (!/^[a-f0-9]{24}$/i.test(appParams.appId)) throw new Error("Invalid app ID");
  const response = await fetch(`/api/apps/${appParams.appId}/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-App-Mfa-Action": "manage" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new MfaError(result.error?.message || result.detail || "Something went wrong. Try again.", response.status);
  return result;
}
const emailCode = (step, body) => post(step === "verify" ? "auth/email-codes/verifications" : "auth/email-codes", body);

// /mfa: finishes a Google, Microsoft, Facebook, Apple or SSO sign-in that needs a second step
// (?mfa_code=…), and opened directly it is the two-factor authentication settings page.
export default function Mfa() {
  const returnTo = safeReturnTo();
  const [challenge, setChallenge] = useState(null);
  const [managing, setManaging] = useState(null);
  const [resuming, setResuming] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    resumeMfa()
      .then((result) => {
        // A remembered device signs in straight away; otherwise continue the second step here.
        if (result?.access_token) return finishSignIn(result.access_token, returnTo);
        if (result) setChallenge(result);
        setResuming(false);
      })
      .catch((err) => { setError(err); setResuming(false); });
  }, []);

  if (resuming) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    <MfaScreen>
      {managing ? <MfaManage session={managing} returnTo={returnTo} />
        : challenge ? <MfaFlow challenge={challenge} returnTo={returnTo} onManage={setManaging} />
        : <ConfirmIdentity returnTo={returnTo} onChallenge={setChallenge} initialError={error} />}
    </MfaScreen>
  );
}

// Changing two-factor settings starts with a fresh sign-in, then a code from an enrolled method.
function ConfirmIdentity({ returnTo, onChallenge, initialError }) {
  const info = useAppInfo();
  const options = info ? info.auth_config || {} : null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [requested, setRequested] = useState(false);
  const withPassword = options?.enable_username_password;
  const withCode = options?.enable_email_code_login;

  const sendCode = async () => {
    if (!email) return setError(new Error("Enter your email to get a sign-in code"));
    setError(null);
    setBusy(true);
    try {
      await emailCode("request", { email });
      setCode("");
      setCodeSent(true);
    } catch (err) {
      setError(err);
    }
    setBusy(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!codeSent && !withPassword) return sendCode();
    setError(null);
    setBusy(true);
    try {
      const result = await (codeSent ? emailCode("verify", { email, code }) : signInToManageMfa(email, password));
      if (result.mfa_required) return onChallenge(result);
      // An address with no approved account gets a private app's access request, not a challenge.
      if (!result.pending_approval) throw new Error("Something went wrong. Try again.");
      await post("access-requests", { confirmation_token: result.confirmation_token });
      setRequested(true);
      setBusy(false);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const withProvider = (provider) => signInWithProvider(provider, returnTo, { manage: true }).catch(setError);
  const providers = options ? PROVIDERS.filter((provider) => options[provider.flag] ?? provider.id === "google") : [];

  return (
    <>
      <MfaHeader title={info && `Welcome to ${info.name || "the app"}`} description="Sign in to continue" />
      <MfaNotice error={error} />
      {requested && <p role="status" className="mb-4 text-sm text-center text-muted-foreground">Your access request was sent. Once it's approved, sign in here to set up two-step verification.</p>}
      {!options && !error && <Loader2 className="mx-auto w-6 h-6 animate-spin text-muted-foreground" />}
      {options && (
        <div className="space-y-4">
          {providers.map((provider) => (
            <Button key={provider.id} variant="outline" className="w-full h-12 text-sm font-medium" onClick={() => withProvider(provider.id)}>
              {provider.id === "google" && <GoogleIcon className="w-5 h-5 mr-2" />}
              Continue with {provider.name}
            </Button>
          ))}
          {(options.enable_sso_login || options.use_workspace_sso) && (
            <Button variant="outline" className="w-full h-12 text-sm font-medium" onClick={() => withProvider("sso")}>
              Continue with SSO
            </Button>
          )}
          {(withPassword || withCode) && (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="mfa-email">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  <Input id="mfa-email" type="email" autoComplete="email" placeholder="you@example.com" value={email}
                    onChange={(e) => setEmail(e.target.value)} className="pl-10 h-12" required />
                </div>
              </div>
              {codeSent ? (
                <div className="space-y-2 session-record-block">
                  <Label htmlFor="mfa-email-code">Code from your email</Label>
                  <Input id="mfa-email-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="h-12" required />
                </div>
              ) : withPassword && (
                <div className="space-y-2">
                  <Label htmlFor="mfa-password">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    <Input id="mfa-password" type="password" autoComplete="current-password" placeholder="••••••••" value={password}
                      onChange={(e) => setPassword(e.target.value)} className="pl-10 h-12" required />
                  </div>
                </div>
              )}
              <Button type="submit" className="w-full h-12 font-medium" disabled={busy}>
                {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {codeSent || withPassword ? "Continue" : "Email me a sign-in code"}
              </Button>
              {withCode && (codeSent || withPassword) && (
                <Button type="button" variant="outline" className="w-full h-12 font-medium" disabled={busy} onClick={sendCode}>
                  {codeSent ? "Send a new code" : "Email me a sign-in code"}
                </Button>
              )}
            </form>
          )}
        </div>
      )}
    </>
  );
}
