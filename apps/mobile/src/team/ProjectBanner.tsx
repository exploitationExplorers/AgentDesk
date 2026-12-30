import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { colors, teamLayout } from "./team-layout";
import wave from "./assets/wave.png";
import companion from "./assets/companion.png";

export function ProjectBanner({ title, subtitle }: { title: string; subtitle: string }) {
  const [motion] = useState(() => new Animated.Value(0));
  const [reduced, setReduced] = useState(true);
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    const foreground = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    return () => {
      listener.remove();
      foreground.remove();
    };
  }, []);
  useEffect(() => {
    if (!active || reduced) return;
    const drift = (toValue: number) =>
      Animated.timing(motion, {
        toValue,
        duration: 2800,
        useNativeDriver: Platform.OS !== "web",
        isInteraction: false,
      });
    const loop = Animated.loop(Animated.sequence([drift(1), drift(0)]));
    loop.start();
    return () => loop.stop();
  }, [motion, reduced, active]);
  const shift = (from: number, to: number) =>
    motion.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
  return (
    <View style={styles.banner}>
      <Animated.Image
        accessible={false}
        source={wave}
        style={[
          styles.wave,
          { transform: [{ translateX: shift(0, -22) }, { scaleY: shift(1, 0.68) }] },
        ]}
        resizeMode="stretch"
      />
      <Animated.Image
        accessible={false}
        source={companion}
        resizeMode="contain"
        style={[
          styles.robot,
          {
            transform: [
              { translateY: shift(-4, 7) },
              {
                rotate: motion.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-6deg"] }),
              },
            ],
          },
        ]}
      />
      <View style={styles.copy}>
        <View style={teamLayout.actions}>
          <View style={styles.dot} />
          <Text style={teamLayout.link}>{subtitle}</Text>
        </View>
        <Text
          accessibilityRole="header"
          adjustsFontSizeToFit
          numberOfLines={2}
          minimumFontScale={0.65}
          style={styles.name}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  banner: {
    marginHorizontal: -22,
    minHeight: 154,
    overflow: "hidden",
    justifyContent: "flex-start",
  },
  copy: { paddingLeft: 22, width: "70%", paddingTop: 12, gap: 7, paddingBottom: 70 },
  dot: {
    width: 7,
    height: 7,
    backgroundColor: colors.mint,
    borderRadius: 4,
    shadowColor: colors.mint,
    shadowOpacity: 1,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 0 },
  },
  name: { ...teamLayout.title, fontSize: 31 },
  wave: {
    position: "absolute",
    width: "114%",
    height: 151,
    left: "-3%",
    bottom: -42,
    opacity: 0.8,
  },
  robot: { position: "absolute", width: "29%", height: 124, right: "6%", bottom: 10 },
});
