import { Slot } from "expo-router";

// Browser approvals use same-origin links. Native push handlers stay off the web.
export default function BrowserLayout() {
  return <Slot />;
}
