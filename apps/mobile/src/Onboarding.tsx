import React, { useEffect, useRef, useState } from "react";
import { Animated, ImageBackground, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useEventListener } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useVideoPlayer, VideoView } from "expo-video";
import Svg, { ClipPath, Defs, LinearGradient, Path, Rect, Stop, Text } from "react-native-svg";
import { T } from "./components";

const slides = [
  {
    title: "Flexible Payment",
    description: "Explore markets and manage your trades in one calm place, any hour.",
    image: require("../assets/onboarding-1.jpg"),
  },
  {
    title: "Multi-Currency",
    description: "Discover perpetual markets and track your positions.",
    image: require("../assets/onboarding-2.jpg"),
  },
];

const panelPath = "M64 40H146Q158 40 166 30L179 14Q185 7 197 7H229Q241 7 247 14L260 30Q268 40 280 40H362Q380 40 393 53L411 71Q422 82 422 99V322Q422 338 410 350L388 372Q376 384 360 384H66Q50 384 38 372L16 350Q4 338 4 322V99Q4 82 15 71L33 53Q46 40 64 40Z";
const buttonPath = "M11 2H317Q325 2 331 8L344 21Q350 27 350 36V67Q350 76 341 76H35Q26 76 20 70L8 58Q2 52 2 43V13Q2 2 11 2Z";

const transition = 4.5;
const end = 10;

function smooth(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function buttonLabel(time: number) {
  if (time < 4.94) return "Continue";
  const label = "Get Started";
  if (time >= 5.32) return label;
  return [...label].map((letter, index) => letter === " " || index / label.length < (time - 4.94) / 0.38
    ? letter : "abcdefghijklmnopqrstuvwxyz"[(Math.floor(time * 36) + index * 7) % 26]).join("");
}

export function Onboarding({ onComplete }: { onComplete: () => void }) {
  const [ready, setReady] = useState(false);
  const [time, setTime] = useState(0);
  const player = useVideoPlayer(require("../assets/onboarding.mp4"), (video) => {
    video.muted = true;
    video.loop = true;
    video.timeUpdateEventInterval = 1 / 30;
    if (Platform.OS !== "web") video.play();
  });
  useEventListener(player, "timeUpdate", ({ currentTime }) => setTime(currentTime));
  const step = time >= transition ? 1 : 0;
  const panel = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    panel.setValue(0);
    const animation = Animated.timing(panel, { toValue: 1, duration: 400, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [step, panel]);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scale = Math.max(0.1, Math.min((width - insets.left - insets.right) / 454, (height - insets.top - insets.bottom) / 984));
  const slide = slides[step];
  const last = step === slides.length - 1;
  const wipe = time < 4.55 ? smooth((time - 4.03) / 0.5) : 1 - smooth((time - 5.02) / 0.48);
  const label = buttonLabel(time);
  const fills = [Math.min(1, time / transition), Math.max(0, Math.min(1, (time - transition) / (end - transition)))];

  function advance() {
    if (last) onComplete();
    else {
      player.currentTime = transition;
      player.play();
      setTime(transition);
    }
  }

  return (
    <View style={styles.screen}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <LinearGradient id="background" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="55%" stopColor="#000000" />
            <Stop offset="68%" stopColor="#361100" />
            <Stop offset="83%" stopColor="#b34b09" />
            <Stop offset="100%" stopColor="#ef967b" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#background)" />
      </Svg>
      <View style={[styles.frame, { width: 454 * scale, height: 984 * scale }]}>
        <View style={[styles.progress, { top: 24 * scale, width: 430 * scale }]} accessibilityLabel={`Step ${step + 1} of ${slides.length}`}>
          {fills.map((fill, index) => (
            <View key={index} style={[styles.track, { height: 4 * scale }]}>
              <View style={[styles.active, { width: `${fill * 100}%` }]} />
            </View>
          ))}
        </View>
        <ImageBackground source={slide.image} style={[styles.motion, { top: 77 * scale, width: 430 * scale, height: 430 * scale }]} resizeMode="contain">
          <VideoView player={player} nativeControls={false} contentFit="contain" surfaceType="textureView"
            onFirstFrameRender={() => {
              if (Platform.OS === "web") player.play();
              setReady(true);
            }}
            style={[StyleSheet.absoluteFill, { opacity: ready ? 1 : 0 }]} />
        </ImageBackground>
        <View style={[styles.panel, { bottom: 36 * scale, width: 426 * scale, height: 390 * scale }]}>
          <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" viewBox="0 0 426 390">
            <Defs>
              <LinearGradient id="glass" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#bd6829" stopOpacity={0.04} />
                <Stop offset="50%" stopColor="#e8a653" stopOpacity={0.17} />
                <Stop offset="100%" stopColor="#fff3bc" stopOpacity={0.31} />
              </LinearGradient>
            </Defs>
            <Path d={panelPath} fill="url(#glass)" stroke="#fbd9a3" strokeOpacity={0.24} />
          </Svg>
          <T family="mono" size={12 * scale} weight={600} color="#fae9d0" style={{ marginTop: 24 * scale }}>STEP 0{step + 1}</T>
          <Animated.View style={{ alignItems: "center", opacity: panel, transform: [{ translateY: panel.interpolate({ inputRange: [0, 1], outputRange: [12 * scale, 0] }) }] }}>
            <T family="heading" size={33 * scale} weight={600} color="#fff" style={{ marginTop: 40 * scale, textAlign: "center" }}>{slide.title}</T>
          <T size={18 * scale} weight={600} color="#fae9d0" style={{ marginTop: 17 * scale, lineHeight: 28 * scale, width: 320 * scale, textAlign: "center" }}>{slide.description}</T>
          </Animated.View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={last ? "Get started" : "Continue"}
            onPress={advance}
            style={[styles.button, { bottom: 46 * scale, width: 352 * scale, height: 78 * scale }]}
          >
            <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" viewBox="0 0 352 78">
              <Defs>
                <ClipPath id="button-wipe"><Rect width={352 * wipe} height={78} /></ClipPath>
              </Defs>
              <Path d={buttonPath} fill="#fff2d7" fillOpacity={0.055} stroke="#ffe6ba" strokeOpacity={0.55} />
              <Path d={buttonPath} fill="none" stroke="#fff7dd" strokeWidth={1.3}
                strokeDasharray="24 275 16 180 24 260" strokeDashoffset={-time * 40} />
              <Path d={buttonPath} fill="#fff" clipPath="url(#button-wipe)" />
              <Text x={176} y={45} textAnchor="middle" fontSize={17} fontWeight="600" fill="#fff">{label}</Text>
              <Path d="M295 39h15m-6-6 6 6-6 6" stroke="#fff" strokeWidth={1.7} fill="none" />
              <Text x={176} y={45} textAnchor="middle" fontSize={17} fontWeight="600"
                fill="#080808" clipPath="url(#button-wipe)">{label}</Text>
              <Path d="M295 39h15m-6-6 6 6-6 6" stroke="#080808" strokeWidth={1.7}
                fill="none" clipPath="url(#button-wipe)" />
            </Svg>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#000" },
  frame: { alignItems: "center" },
  motion: { position: "absolute", backgroundColor: "#000", overflow: "hidden" },
  panel: { position: "absolute", alignItems: "center" },
  progress: { position: "absolute", flexDirection: "row", gap: 6 },
  track: { flex: 1, backgroundColor: "#303030", borderRadius: 2, overflow: "hidden" },
  active: { height: "100%", backgroundColor: "#f19468" },
  button: { position: "absolute", justifyContent: "center", alignItems: "center" },
});
