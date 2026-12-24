import React, { useState } from "react";
import { TextInput } from "react-native";
import { Button, Col, Screen, T, fonts } from "./components";
import { request } from "./api";
import { useTheme } from "./theme";

export function SignIn(p: { register: boolean; signedIn: (token: string) => void; openAuth: (create: boolean) => void; back: () => void }) {
  const { colors: c } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function enter() {
    if (busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 8) {
      setError("Enter a valid email and a password of at least 8 characters.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const { token } = await request<{ token: string }>(
        p.register ? "/signup" : "/login",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: email.trim(), password, ...(p.register ? { name: email.trim().split("@")[0] } : {}) }),
        },
      );
      if (!token) throw new Error("The server did not return a session.");
      p.signedIn(token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to connect to Nova.");
    } finally {
      setBusy(false);
    }
  }
  const inputStyle = {
    height: 54,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.ln,
    backgroundColor: c.sf,
    color: c.tx,
    paddingHorizontal: 16,
    fontFamily: fonts.inter[0],
    fontSize: 16,
  };
  return (
    <Screen gap={28} bottom={32}>
      <Button kind="ghost" onPress={p.back}>‹ {p.register ? "Create account" : "Log in"}</Button>
      <Col gap={10}>
        <T
          family="heading"
          size={36}
          weight={500}
          style={{ lineHeight: 37.8, letterSpacing: -1.08 }}
        >
          {p.register ? "Start in minutes" : "Welcome back"}
        </T>
        <T size={16} color={c.mu} style={{ lineHeight: 24 }}>
          {p.register ? "Set up your Nova account." : "Sign in to see your account and the markets."}
        </T>
      </Col>
      <Col gap={18}>
        <Col gap={8}>
          <T size={13} color={c.mu}>
            Email
          </T>
          <TextInput
            accessibilityLabel="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            placeholder="you@example.com"
            placeholderTextColor={c.mu}
            style={inputStyle}
          />
        </Col>
        <Col gap={8}>
          <T size={13} color={c.mu}>
            Password
          </T>
          <TextInput
            accessibilityLabel="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoComplete={p.register ? "new-password" : "current-password"}
            placeholder="Enter your password"
            placeholderTextColor={c.mu}
            style={inputStyle}
            onSubmitEditing={enter}
          />
          <Button kind="ghost" onPress={() => setShowPassword(!showPassword)}>{showPassword ? "Hide password" : "Show password"}</Button>
        </Col>
        {!!error && (
          <T size={12} color={c.dn}>
            {error}
          </T>
        )}
      </Col>
      <Button onPress={enter} disabled={busy}>
        {busy ? "Connecting…" : p.register ? "Continue" : "Sign in"}
      </Button>
      <Button kind="ghost" onPress={() => {
        if (busy) return;
        setError("");
        p.openAuth(!p.register);
      }}>
        {p.register ? "Already have an account? Sign in" : "New to Nova? Create account"}
      </Button>
    </Screen>
  );
}
