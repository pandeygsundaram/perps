import React, { useEffect, useState } from "react";
import { BackHandler, Pressable, View } from "react-native";
import { Check, ChevronLeft, ChevronRight, Delete, Mail, ScanFace } from "lucide-react-native";
import { Button, Col, Row, Screen, T } from "./components";
import { tint, useTheme } from "./theme";

const code = "482916";
const checks = [
  { title: "Personal details", detail: "Name, birth date, address" },
  { title: "ID document", detail: "Passport or national ID" },
  { title: "Selfie check", detail: "A quick photo to match your ID" },
];

function Keypad({ onDigit, onErase }: { onDigit: (digit: string) => void; onErase: () => void }) {
  const { colors } = useTheme();
  return (
    <Col gap={2} style={{ width: "100%", maxWidth: 420, alignSelf: "center", paddingBottom: 12 }}>
      {["123", "456", "789", " 0⌫"].map((row) => (
        <Row key={row}>
          {[...row].map((digit) => digit === " " ? <View key={digit} style={{ flex: 1 }} /> : (
            <Pressable key={digit} accessibilityRole="button" accessibilityLabel={digit === "⌫" ? "Delete digit" : digit}
              onPress={digit === "⌫" ? onErase : () => onDigit(digit)}
              style={{ flex: 1, minHeight: 45, alignItems: "center", justifyContent: "center" }}>
              {digit === "⌫" ? <Delete size={21} color={colors.tx} /> : <T size={23}>{digit}</T>}
            </Pressable>
          ))}
        </Row>
      ))}
    </Col>
  );
}

export function SignupSetup({ email, back, finish }: { email: string; back: () => void; finish: () => void }) {
  const { colors } = useTheme();
  const [step, setStep] = useState<"email" | "passcode" | "identity">("email");
  const [digits, setDigits] = useState("");
  const [completed, setCompleted] = useState(0);
  const [message, setMessage] = useState("");
  const [showFace, setShowFace] = useState(false);

  function go(next: typeof step) {
    setDigits("");
    setMessage("");
    setShowFace(false);
    setStep(next);
  }

  function previous() {
    if (step === "identity") go("passcode");
    else if (step === "passcode") go("email");
    else back();
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      previous();
      return true;
    });
    return () => subscription.remove();
  }, [step, back]);

  function addDigit(digit: string) {
    if (digits.length === 6) return;
    const value = digits + digit;
    setMessage("");
    setDigits(value);
    if (value.length < 6) return;
    if (step === "passcode") go("identity");
    else if (value === code) go("passcode");
    else {
      setMessage("Enter the demo code shown below.");
      setDigits("");
    }
  }

  const identity = step === "identity";
  return (
    <Screen padding={20} top={13} gap={19} bottom={12}
      footer={identity ? (
        <Col style={{ padding: 18 }}>
          <Button onPress={() => completed === checks.length ? finish() : setCompleted(completed + 1)}>
            Continue
          </Button>
        </Col>
      ) : <Keypad onDigit={addDigit} onErase={() => setDigits((value) => value.slice(0, -1))} />}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={previous} hitSlop={8}>
        <Row gap={5}><ChevronLeft size={19} color={colors.tx} />{identity && <T weight={600}>Verify identity</T>}</Row>
      </Pressable>
      {step === "email" ? (
        <Col gap={10}>
          <View style={{ width: 43, height: 43, borderRadius: 14, backgroundColor: tint(colors.pr), alignItems: "center", justifyContent: "center" }}>
            <Mail color={colors.pr} size={20} />
          </View>
          <T size={28} weight={500}>Check your email</T>
          <T size={12} color={colors.mu}>Demo verification for {email}</T>
          <Row gap={6} style={{ marginVertical: 8 }}>
            {Array.from({ length: 6 }, (_, index) => (
              <View key={index} style={{
                flex: 1, height: 47, borderRadius: 13, borderWidth: 1,
                backgroundColor: colors.sf, borderColor: index === digits.length ? colors.pr : colors.ln,
                alignItems: "center", justifyContent: "center",
              }}><T weight={600} size={21}>{digits[index]}</T></View>
            ))}
          </Row>
          <T size={12} color={colors.pr}>Demo code {code}</T>
          {!!message && <T size={12} color={colors.dn}>{message}</T>}
        </Col>
      ) : step === "passcode" ? (
        <Col gap={13} style={{ alignItems: "center", paddingTop: 16 }}>
          <T size={27} weight={500} style={{ textAlign: "center" }}>Create a passcode</T>
          <T size={12} color={colors.mu} style={{ textAlign: "center" }}>Try a six-digit demo passcode. It is cleared when you continue.</T>
          <Row gap={10} style={{ marginVertical: 8 }}>
            {Array.from({ length: 6 }, (_, index) => (
              <View key={index} style={{
                width: 12, height: 12, borderRadius: 6, borderWidth: 1,
                borderColor: index < digits.length ? colors.pr : colors.mu,
                backgroundColor: index < digits.length ? colors.pr : "transparent",
              }} />
            ))}
          </Row>
          <Pressable accessibilityRole="button" onPress={() => setShowFace(true)}>
            <Row gap={7} style={{ paddingHorizontal: 13, paddingVertical: 9, borderRadius: 20, backgroundColor: colors.sf2 }}>
              <ScanFace size={16} color={colors.pr} /><T weight={600} size={12}>Use Face ID instead</T>
            </Row>
          </Pressable>
          {showFace && <Col gap={6} style={{ alignItems: "center" }}>
            <T size={12} color={colors.mu}>Face ID preview. This demo uses no biometrics.</T>
            <Button kind="ghost" style={{ minHeight: 38, paddingHorizontal: 13 }} onPress={() => go("identity")}>Continue demo</Button>
          </Col>}
        </Col>
      ) : (
        <Col gap={13}>
          <T size={29} weight={500}>Let us know you</T>
          <T size={12} color={colors.mu}>Preview the verification steps with sample data.</T>
          <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.sf2 }}>
            <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.pr, width: `${completed / checks.length * 100}%` }} />
          </View>
          {checks.map(({ title, detail }, index) => (
            <Pressable key={title} accessibilityRole="button" accessibilityLabel={title}
              onPress={() => {
                if (index <= completed) {
                  setCompleted(Math.max(completed, index + 1));
                  setMessage(`${title} preview complete.`);
                } else setMessage(`Finish ${checks[completed].title.toLowerCase()} first.`);
              }}>
              <Row gap={10} style={{
                padding: 12, minHeight: 63, borderRadius: 17, borderWidth: 1,
                borderColor: completed === index ? colors.pr : colors.ln, backgroundColor: colors.sf,
              }}>
                <Row style={{
                  width: 32, height: 32, borderRadius: 16, justifyContent: "center",
                  backgroundColor: tint(index < completed ? colors.up : colors.pr),
                }}>
                  {index < completed ? <Check size={16} color={colors.up} /> : <T color={colors.pr} weight={600}>{index + 1}</T>}
                </Row>
                <Col gap={2} style={{ flex: 1 }}><T weight={600} size={14}>{title}</T><T size={11} color={colors.mu}>{detail}</T></Col>
                <ChevronRight size={15} color={colors.mu} />
              </Row>
            </Pressable>
          ))}
          <T size={11} color={colors.mu}>{message || "No documents or selfies are collected."}</T>
        </Col>
      )}
    </Screen>
  );
}
