import { StyleSheet } from "react-native";

export const teamLayout = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#f8f9fb" },
  content: { padding: 20, gap: 16 },
  section: { gap: 10 },
  title: { fontSize: 26, fontWeight: "700", color: "#18202a" },
  heading: { fontSize: 18, fontWeight: "600", color: "#18202a" },
  text: { fontSize: 16, color: "#18202a" },
  muted: { fontSize: 14, color: "#4e5c6c" },
  error: { fontSize: 14, color: "#9a2927" },
  input: {
    minHeight: 48,
    padding: 12,
    borderWidth: 1,
    borderColor: "#a8b1bd",
    borderRadius: 8,
    color: "#18202a",
    backgroundColor: "#ffffff",
  },
  row: {
    paddingVertical: 12,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#a8b1bd",
  },
  actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12 },
  log: { fontFamily: "monospace", fontSize: 13, color: "#18202a" },
});
