import React, { useState } from "react";
import { ImageBackground, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useVideoPlayer, VideoView } from "expo-video";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { T } from "./components";

const slides = [
  {
    title: "Trade crypto your way",
    description: "Explore markets and manage your trades in one calm place, any hour.",
    image: require("../assets/onboarding-1.jpg"),
    video: require("../assets/onboarding-1.mp4"),
  },
  {
    title: "Every coin",
    description: "Discover perpetual markets and track your positions.",
    image: require("../assets/onboarding-2.jpg"),
    video: require("../assets/onboarding-2.mp4"),
  },
];

const panelPath = "M64 40H146Q158 40 166 30L179 14Q185 7 197 7H229Q241 7 247 14L260 30Q268 40 280 40H362Q380 40 393 53L411 71Q422 82 422 99V322Q422 338 410 350L388 372Q376 384 360 384H66Q50 384 38 372L16 350Q4 338 4 322V99Q4 82 15 71L33 53Q46 40 64 40Z";
const buttonPath = "M11 2H317Q325 2 331 8L344 21Q350 27 350 36V67Q350 76 341 76H35Q26 76 20 70L8 58Q2 52 2 43V13Q2 2 11 2Z";

function SlideMotion({ source, size }: { source: number; size: number }) {
  const [ready, setReady] = useState(false);
  const player = useVideoPlayer(source, (video) => {
    video.muted = true;
    if (Platform.OS !== "web") video.play();
  });

  return (
    <VideoView
      player={player}
      nativeControls={false}
      contentFit="contain"
      surfaceType="textureView"
      onFirstFrameRender={() => {
        if (Platform.OS === "web") player.play();
        setReady(true);
      }}
      style={{ position: "absolute", top: 0, left: 0, width: size, height: size, opacity: ready ? 1 : 0 }}
    />
  );
}

export function Onboarding({ onComplete }: { onComplete: () => void }) {
  const [step, setStep] = useState(0);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scale = Math.max(0.1, Math.min((width - insets.left - insets.right) / 454, (height - insets.top - insets.bottom) / 984));
  const slide = slides[step];
  const last = step === slides.length - 1;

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
          {slides.map(({ title }, index) => (
            <View key={title} style={[styles.track, { height: 4 * scale }, index === step && styles.active]} />
          ))}
        </View>
        <ImageBackground source={slide.image} style={[styles.motion, { top: 77 * scale, width: 430 * scale, height: 430 * scale }]} resizeMode="contain">
          <SlideMotion key={step} source={slide.video} size={430 * scale} />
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
          <T family="heading" size={33 * scale} weight={600} color="#fff" style={{ marginTop: 40 * scale, textAlign: "center" }}>{slide.title}</T>
          <T size={18 * scale} weight={600} color="#fae9d0" style={{ marginTop: 17 * scale, lineHeight: 28 * scale, width: 320 * scale, textAlign: "center" }}>{slide.description}</T>
          <Pressable
            accessibilityRole="button"
            onPress={last ? onComplete : () => setStep(1)}
            style={[styles.button, { bottom: 46 * scale, width: 352 * scale, height: 78 * scale }]}
          >
            <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" viewBox="0 0 352 78">
              <Path d={buttonPath} fill="#fff2d7" fillOpacity={0.055} stroke="#ffe6ba" strokeOpacity={0.55} />
            </Svg>
            <T size={17 * scale} weight={600} color="#fff">{last ? "Get started" : "Continue"}</T>
            <T size={22 * scale} color="#fff" style={[styles.arrow, { right: 28 * scale }]}>→</T>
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
  track: { flex: 1, backgroundColor: "#303030", borderRadius: 2 },
  active: { backgroundColor: "#f19468" },
  button: { position: "absolute", justifyContent: "center", alignItems: "center" },
  arrow: { position: "absolute" },
});
